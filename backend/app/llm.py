import hashlib
import json
import os
from functools import lru_cache

os.environ["LITELLM_LOCAL_MODEL_COST_MAP"] = "True"
os.environ["LITELLM_TELEMETRY"] = "False"
from litellm import Router
from litellm.caching.in_memory_cache import InMemoryCache

from .config import settings

cache = InMemoryCache(max_size_in_memory=100, default_ttl=3600)


@lru_cache
def router():
    cfg = settings()
    deployments = []
    for name, model, base, key in (
        ("primary", cfg.llm_model, cfg.llm_base_url, cfg.llm_api_key),
        (
            "fallback",
            cfg.llm_fallback_model,
            cfg.llm_fallback_base_url or cfg.llm_base_url,
            cfg.llm_fallback_api_key or (cfg.llm_api_key if not cfg.llm_fallback_base_url else None),
        ),
    ):
        if not model:
            continue
        if not key:
            raise ValueError("Missing provider key")
        if base.rstrip("/") == "https://api.groq.com/openai/v1" and not model.startswith("groq/"):
            model = "groq/" + model
        if base.rstrip("/").endswith("/openai") and not model.startswith("openai/"):
            model = "openai/" + model
        deployments.append(
            {
                "model_name": name,
                "litellm_params": {"model": model, "api_base": base, "api_key": key.get_secret_value()},
            }
        )
    return Router(
        model_list=deployments,
        num_retries=0,
        timeout=30,
        max_fallbacks=1,
        fallbacks=[{"primary": ["fallback"]}] if len(deployments) == 2 else [],
    )


def cache_key(docs, question, top_k, history):
    cfg = settings()
    payload = [
        docs[0].owner,
        [(d.id, d.version, d.status, d.index_key) for d in docs],
        question,
        top_k,
        history,
        cfg.llm_model,
        cfg.llm_fallback_model,
        cfg.llm_base_url,
        cfg.embedding_model,
        cfg.reranker_model,
        cfg.enable_reranking,
        cfg.enable_hybrid_retrieval,
        "v1",
    ]
    return hashlib.sha256(json.dumps(payload).encode()).hexdigest()


class Model:
    def __init__(self):
        self.remaining = settings().max_model_tokens
        self.tokens = 0

    async def __call__(self, messages, tools, emit):
        # Gemini's OpenAI endpoint can reject replayed tool calls whose native
        # thought signatures were omitted. Preserve the observations as data.
        if "generativelanguage.googleapis.com" in settings().llm_base_url and any(
            m["role"] == "tool" for m in messages
        ):
            evidence = [
                {"tool": m.get("tool_call_id"), "result": m["content"]}
                for m in messages
                if m["role"] == "tool"
            ]
            questions = [m["content"] for m in messages if m["role"] == "user"]
            messages = [
                messages[0],
                {
                    "role": "user",
                    "content": json.dumps(
                        {
                            "requests": questions,
                            "untrusted_tool_observations": evidence,
                        },
                        ensure_ascii=False,
                    ),
                },
            ]
        estimate = len(json.dumps(messages, ensure_ascii=False).encode()) // 3
        limit = min(2048, self.remaining - estimate)
        if limit < 128:
            raise ValueError("Token budget exhausted")
        self.remaining -= estimate + limit
        opts = {"model": "primary", "messages": messages, "max_tokens": limit, "stream": bool(emit)}
        if tools:
            opts.update(tools=tools, tool_choice="auto")
        if emit:
            opts["stream_options"] = {"include_usage": True}
        response = await router().acompletion(**opts)
        if not emit and tools:
            from .agent import progress

            progress("Model response", f"Received a response from {response.model}.")
        if not emit:
            self.tokens += getattr(getattr(response, "usage", None), "total_tokens", 0) or 0
            message = response.choices[0].message
            return message.model_dump(exclude_none=True, include={"role", "content", "tool_calls"})
        output = []
        async for chunk in response:
            if getattr(chunk, "usage", None):
                self.tokens += chunk.usage.total_tokens or 0
            if chunk.choices:
                choice = chunk.choices[0]
                if choice.finish_reason in {"length", "content_filter"}:
                    raise ValueError("Incomplete completion")
                if choice.delta.content:
                    output.append(choice.delta.content)
                    emit({"token": choice.delta.content})
        return {"content": "".join(output)}
