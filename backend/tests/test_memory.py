import asyncio

from sqlalchemy.orm import Session

from app import llm
from app.database import Document, engine
from app.llm import Model, cache, cache_key
from app.memory import history, persist, rewrite


def test_history_rewrite_and_delete(client, document):
    with Session(engine()) as db:
        doc = db.get(Document, document["id"])
    persist([doc], "What is the notice period?", {"answer": "60 days", "quotes": ["notice"]})
    turns = history([doc])

    async def model(messages, tools, emit):
        assert "60 days" in messages[-1]["content"]
        return {"content": "Does the termination notice period apply to both parties?"}

    assert "termination" in asyncio.run(rewrite(model, "Both parties?", turns))
    key = cache_key([doc], "Both parties?", 4, turns)
    cache.set_cache(key, {"verified": True})
    assert cache.get_cache(key)
    doc.owner = "b" * 64
    assert not history([doc])
    assert cache_key([doc], "Both parties?", 4, turns) != key
    doc.owner = "a" * 64
    client.delete("/v1/documents/" + doc.id + "/index")
    assert not history([doc])


def test_provider_router(monkeypatch):
    monkeypatch.setenv("LLM_API_KEY", "mock")
    monkeypatch.setenv("LLM_FALLBACK_MODEL", "openai/backup")
    monkeypatch.setenv("LLM_MODEL", "openai/primary")
    monkeypatch.setenv("LLM_BASE_URL", "https://example.test/v1")
    router = llm.router()
    assert router.fallbacks == [{"primary": ["fallback"]}]

    async def complete(**kwargs):
        assert kwargs["model"] == "primary"
        return llm_response

    from litellm import ModelResponse

    llm_response = ModelResponse(choices=[{"message": {"role": "assistant", "content": "ok"}}])
    monkeypatch.setattr(router, "acompletion", complete)
    response = asyncio.run(Model()([{"role": "user", "content": "question"}], None, None))
    assert response["content"] == "ok"
    llm.router.cache_clear()
