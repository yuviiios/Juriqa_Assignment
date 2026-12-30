import json
from pathlib import Path
from uuid import uuid4

import httpx
import pytest

from app import chat
from app.config import settings
from app.database import Document
from app.references import ClauseLinks
from app.retrieval import passages

from .test_agent import tool

CONTRACT = (Path(__file__).resolve().parents[2] / "tests/fixtures/linked-contract.txt").read_text()


def test_reference_bounds_and_ambiguous_headings():
    doc = Document(id=str(uuid4()), text=CONTRACT, version="v")
    seeds = {p.section: p for p in passages(doc)}
    links = ClauseLinks(doc)
    assert list(links.follow([seeds["2"], seeds["13"]], {})) == []
    linked = list(links.follow([seeds["1"]], {}))
    assert [(p.section, q.section) for p, q in linked] == [("1", "7.2(b)"), ("7.2(b)", "11")]
    assert list(links.follow([seeds["1"]], {})) == []
    assert [q.section for _, q in links.follow([seeds["11"]], {seeds["1"].id})] == ["12"]
    assert list(links.follow([seeds["7.2(b)"]], {})) == []


def test_multi_recovers_missing_source_and_verifies_linked_exceptions(client, monkeypatch):
    docs = []
    for days in (45, 60):
        doc = {"id": str(uuid4()), "name": f"terms-{days}.pdf", "text": CONTRACT.replace("45", str(days))}
        assert client.post("/v1/documents/index", json=doc).status_code == 200
        docs.append(doc["id"])

    async def model(messages, tools, emit):
        if messages[0]["content"].startswith("You are an independent"):
            return {"content": "SUPPORTED"}
        observations = [json.loads(m["content"]) for m in messages if m["role"] == "tool"]
        if tools:
            if not observations:
                return tool("get_section", '{"document":1,"section":"1"}')
            return {"role": "assistant", "content": "Ready"}
        assert [[p["document"] for p in batch] for batch in observations] == [[1] * 3, [2] * 3]
        claims = []
        for number, rows in enumerate(observations, 1):
            assert rows[2]["referenced_by"] == rows[1]["passage"]
            line = rows[2]["text"].splitlines()[1]
            claims.append(f"{line} [QUOTE_DOC_{number}]{line}[/QUOTE_DOC_{number}]")
        return {"content": "\n".join(claims)}

    monkeypatch.setattr(chat, "get_model", lambda: model)
    reply = client.post("/v1/research/stream", json={
        "documents": docs, "mode": "multi", "question": "Renewal", "topK": 1,
    })
    final = json.loads(reply.text.split("data: ")[-1])
    assert [q["documentId"] for q in final["quotes"]] == docs
    assert "45 days" in final["quotes"][0]["text"]
    assert "60 days" in final["quotes"][1]["text"]
    headings = [step["heading"] for step in final["workflow"]]
    assert headings.count("Followed clause reference") == 4
    assert headings.count("Checking document coverage") == 1


@pytest.mark.parametrize(("options", "supported", "lookups"), [
    ({"webSearchMode": "auto"}, True, 0),
    ({"webSearchMode": "auto"}, False, 1),
    ({"webSearchMode": "off", "useWebSearch": True}, False, 0),
    ({"useWebSearch": True}, True, 1),
])
def test_public_background_routing(client, document, monkeypatch, options, supported, lookups):
    queries = []

    async def tavily(self, url, *, headers, json):
        queries.append(json["query"])
        return httpx.Response(200, request=httpx.Request("POST", url), json={
            "results": [{"url": "https://example.org/background", "title": "Public background",
                         "content": "External-only snippet."}],
        })

    async def model(messages, tools, emit):
        assert "External-only snippet" not in str(messages)
        if messages[0]["content"].startswith("You are an independent"):
            return {"content": "SUPPORTED"}
        if tools:
            if not any(m["role"] == "tool" for m in messages):
                return tool("get_section", '{"section":"2"}')
            return {"role": "assistant", "content": "Ready"}
        quote = "Either party may terminate with 60 days' notice."
        return {"content": f"Notice [QUOTE_DOC_1]{quote}[/QUOTE_DOC_1]" if supported else ""}

    monkeypatch.setenv("ENABLE_WEB_SEARCH", "true")
    monkeypatch.setenv("TAVILY_API_KEY", "test")
    settings.cache_clear()
    monkeypatch.setattr(httpx.AsyncClient, "post", tavily)
    monkeypatch.setattr(chat, "get_model", lambda: model)
    reply = client.post("/v1/research/stream", json={
        "documents": [document["id"]], "question": "UK termination for Acme Ltd?", **options,
    })
    final = json.loads(reply.text.split("data: ")[-1])
    assert queries == ["United Kingdom contract termination legislation"] * lookups
    assert bool(final["quotes"]) == supported
    assert bool(final["webResults"]) == bool(lookups)
    if options.get("webSearchMode") == "auto":
        headings = [s["heading"] for s in final["workflow"]]
        assert headings.index("Checking evidence") < headings.index("Background routing")

def test_guardrail_and_thread_isolation(client, monkeypatch):
    doc = {
        "id": str(uuid4()),
        "name": "notice.pdf",
        "text": "1. Notice\nSend notices to legal@example.org.",
    }
    assert client.post("/v1/documents/index", json=doc).status_code == 200
    thread = str(uuid4())

    async def model(messages, tools, emit):
        assert "@example.org" not in str(messages)
        if messages[0]["content"].startswith("You are an independent"):
            return {"content": "SUPPORTED"}
        if tools:
            if len(messages) == 2:
                return tool("get_section", '{"section":"1"}')
            return {"role": "assistant", "content": "Ready"}
        excerpt = json.loads(messages[-2]["content"])[0]["text"].splitlines()[1]
        assert "[EMAIL_2]" in excerpt
        return {"content": f"Send notices by email. [QUOTE_DOC_1]{excerpt}[/QUOTE_DOC_1]"}

    monkeypatch.setattr(chat, "get_model", lambda: model)
    response = client.post("/v1/research/stream", json={
        "documents": [doc["id"]], "question": "Where do I send notice? me@example.org", "threadId": thread,
    })
    assert "me@example.org" not in response.text
    result = json.loads(response.text.split("data: ")[-1])
    assert "PII detected" in result["workflow"][0]["text"]
    assert result["quotes"][0]["text"] == "Send notices to legal@example.org."
    path = "/v1/conversations/" + doc["id"]
    assert client.get(path).json()["messages"] == []
    messages = client.get(path, params={"threadId": thread}).json()["messages"]
    assert len(messages) == 2
    assert "me@example.org" not in messages[0]["content"]
    assert client.get(path, params={"threadId": str(uuid4())}).json()["messages"] == []
    assert client.get(path, params={"threadId": thread}, headers={"x-juriqa-owner": "b" * 64}).status_code == 404
