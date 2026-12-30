import asyncio
import json
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Header, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from .agent import build_graph, execute, initial
from .auth import Owner
from .config import settings
from .database import engine, owned
from .evidence import verifier
from .llm import Model, cache, cache_key
from .memory import history, persist, rewrite
from .observability import observe, results, steps, tokens
from .security import INJECTION, Redactor, web_background

router = APIRouter(prefix="/v1")


class Question(BaseModel):
    model_config = ConfigDict(extra="forbid")
    documents: list[UUID] = Field(min_length=1, max_length=4)
    question: str = Field(min_length=1, max_length=4000)
    topK: int = Field(default=4, ge=1, le=10, strict=True)
    useWebSearch: bool = Field(default=False, strict=True)
    webSearchMode: Literal["off", "auto", "on"] | None = None
    threadId: UUID | None = None
    maxWebResults: int = Field(default=3, ge=1, le=3, strict=True)
    mode: str = Field(default="research", pattern="^(ask|research|multi)$")


def get_model():
    if not settings().llm_api_key:
        raise HTTPException(503, "Model unavailable")
    return Model()


def event(data):
    return "data: " + json.dumps(data, ensure_ascii=False) + "\n\n"


async def background_with_step(question, limit):
    try:
        web = await web_background(question, limit)
    except Exception:  # noqa: BLE001 - a background service failure leaves the contract result usable
        web = None
    if web is None:
        return None, {
            "heading": "Web search unavailable",
            "text": "No permitted public query or web service available.",
        }
    return web, {"heading": "Web background", "text": f"Public results found: {len(web)}."}


def get_docs(ids, scope):
    if not 1 <= len(ids) <= 4 or len(set(ids)) != len(ids):
        raise HTTPException(400, "Invalid document selection")
    with Session(engine()) as db:
        docs = [owned(db, scope, str(doc_id)) for doc_id in ids]
        if not all(docs):
            raise HTTPException(404, "Document unavailable")
    return docs


@router.get("/conversations/{ids}")
def conversation(ids: str, scope: Owner, threadId: UUID | None = None):
    docs = get_docs(ids.split(","), scope)
    messages = []
    for question, result in history(docs, thread=threadId):
        messages.append({"role": "user", "content": question})
        messages.append(
            {
                "role": "assistant",
                "content": result["answer"],
                **{
                    k: v
                    for k, v in result.items()
                    if k in ("quotes", "workflow", "confidence", "coverage", "webResults", "incomplete")
                },
            }
        )
    return {"messages": messages}


class Draft(Question):
    draft: str = Field(max_length=20000)


@router.post("/conversations/draft")
def save_draft(body: Draft, scope: Owner):
    docs = get_docs(body.documents, scope)
    r = Redactor()
    persist(docs, r.mask(body.question), {"answer": r.mask(body.draft), "incomplete": True}, body.threadId)
    return {"success": True}


@router.post("/research/stream")
def research(
    body: Question,
    scope: Owner,
    x_request_id: str = Header(default="", max_length=36, pattern="^[a-zA-Z0-9-]*$"),
):
    if not settings().enable_langgraph or not body.question.strip():
        raise HTTPException(400, "Invalid research request")
    docs = get_docs(body.documents, scope)
    model = get_model()
    graph = build_graph(model, verifier(model))

    async def run():
        try:
            async with asyncio.timeout(settings().research_timeout):
                if INJECTION.search(body.question):
                    yield event({"error": "Please ask a question about the contract."})
                    return
                redactor = Redactor()
                clean = redactor.mask(body.question)
                workflow = [
                    {
                        "heading": "PII guardrail",
                        "text": (
                            "PII detected · Masked matching identifiers in the question."
                            if redactor.tokens else "No matching identifiers found in the question."
                        ),
                    }
                ]
                yield event({"step": workflow[0]})
                web = None
                web_mode = body.webSearchMode or ("on" if body.useWebSearch else "off")
                if web_mode == "on":
                    web, step = await background_with_step(clean, body.maxWebResults)
                    workflow.append(step)
                    yield event({"step": step})
                turns = [(q, r) for q, r in await asyncio.to_thread(history, docs, 4, body.threadId) if r.get("quotes")]
                key = cache_key(docs, body.mode + ":" + body.question, body.topK, turns)
                result = cache.get_cache(key) if web_mode == "off" else None
                if result:
                    step = {"heading": "Reusing verified answer", "text": "Matched this contract and conversation."}
                    workflow.append(step)
                    yield event({"step": step})
                    result = {**result, "workflow": workflow}
                    await asyncio.to_thread(persist, docs, clean, result, body.threadId)
                    yield event(result)
                    return
                masked_turns = [
                    (redactor.mask(q), {"answer": redactor.mask(r["answer"]), "quotes": r.get("quotes")})
                    for q, r in turns
                ]
                question = await rewrite(model, clean, masked_turns)
                if question != clean:
                    step = {"heading": "Resolved follow-up question", "text": "Used recent verified conversation context."}
                    workflow.append(step)
                    yield event({"step": step})
                state = initial(docs, redactor.mask(question), body.topK, redactor, body.mode)
                async for item in execute(graph, state):
                    if "result" in item:
                        verified = item["result"]["verified"]
                        count = len(verified.get("quotes", []))
                        step = {"heading": "Citation verification", "text": (
                            f"Verified {count} contract citation{'s' if count != 1 else ''}." if count else "No citations passed verification."
                        )}
                        workflow.append(step)
                        yield event({"step": step})
                        if web_mode == "auto":
                            step = {
                                "heading": "Background routing",
                                "text": "Verified contract citations. Skipped public search."
                                if verified.get("quotes")
                                else "No contract citations passed verification. Checking for public background.",
                            }
                            workflow.append(step)
                            yield event({"step": step})
                            if not verified.get("quotes"):
                                web, step = await background_with_step(clean, body.maxWebResults)
                                workflow.append(step)
                                yield event({"step": step})
                        result = {
                            "done": True,
                            **verified,
                            "workflow": workflow,
                            "webResults": web,
                        }
                        await asyncio.to_thread(persist, docs, clean, result, body.threadId)
                        if result.get("quotes") and web_mode == "off":
                            cache.set_cache(key, result)
                        yield event(result)
                    else:
                        if "step" in item:
                            workflow.append(item["step"])
                        if item.get("progress") == "Checking again":
                            yield event({"resetDraft": True})
                        yield event(item)
        except Exception:  # noqa: BLE001 - sanitize provider and database errors at the stream boundary
            yield event({"error": "Research could not finish. Please try again."})

    async def stream():
        with observe(body.mode, x_request_id) as span:
            try:
                async for chunk in run():
                    data = json.loads(chunk[6:])
                    if data.get("step"):
                        name = data["step"]["heading"]
                        steps.labels(name).inc()
                        span.add_event(name)
                    if data.get("done"):
                        results.labels("verified" if data["quotes"] else "abstained").inc()
                    elif data.get("error"):
                        results.labels("error").inc()
                    yield chunk
            finally:
                tokens.inc(getattr(model, "tokens", 0))

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )
