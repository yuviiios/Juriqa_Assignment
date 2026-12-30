import asyncio
import json
from uuid import uuid4

from app import chat
from app.agent import build_graph, execute, initial
from app.database import Document


def tool(name, arguments, number=1):
    return {
        "role": "assistant",
        "tool_calls": [
            {"id": str(number), "type": "function", "function": {"name": name, "arguments": arguments}}
        ],
    }


def test_autonomous_research(client, document, monkeypatch):
    async def model(messages, tools, emit):
        if messages[0]["content"].startswith("You are an independent"):
            return {"content": "SUPPORTED"}
        if not tools:
            emit({"token": "Notice"})
            return {
                "content": "Notice [QUOTE_DOC_1]Either party may terminate with 60 days' notice.[/QUOTE_DOC_1]"
            }
        count = len([m for m in messages if m["role"] == "tool"])
        if count == 0:
            return tool("search_contract", '{"query":"nonexistent"}')
        if count == 1:
            return tool("get_section", '{"section":"2"}', 2)
        assert "60 days" in messages[-1]["content"]
        return {"role": "assistant", "content": "ready"}

    monkeypatch.setattr(chat, "get_model", lambda: model)
    response = client.post(
        "/v1/research/stream", json={"documents": [document["id"]], "question": "Notice?"}
    )
    events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]
    assert any(item.get("token") == "Notice" for item in events)
    assert events[-1]["done"] and "60 days" in events[-1]["raw"]
    assert (
        client.post(
            "/v1/research/stream",
            headers={"x-juriqa-owner": "b" * 64},
            json={"documents": [document["id"]], "question": "Notice?"},
        ).status_code
        == 404
    )


def test_budget_and_malformed():
    async def model(messages, tools, emit):
        return tool("search_contract", "{")

    async def run():
        doc = Document(id=str(uuid4()), text="1. Terms", version="v")
        async for item in execute(build_graph(model), initial([doc], "terms", 2)):
            if "result" in item:
                assert item["result"]["rounds"] == 5
                assert item["result"]["answer"] == ""
                assert "Invalid tool" in item["result"]["messages"][-1]["content"]

    asyncio.run(run())


def test_cancellation():
    async def run():
        started = asyncio.Event()
        cancelled = asyncio.Event()

        async def model(messages, tools, emit):
            started.set()
            try:
                await asyncio.sleep(60)
            finally:
                cancelled.set()

        async def consume():
            async for _ in execute(build_graph(model), initial([], "terms", 2)):
                pass

        task = asyncio.create_task(consume())
        await asyncio.wait_for(started.wait(), 3)
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        assert cancelled.is_set()

    asyncio.run(run())


def test_unknown_calls_share_the_total_tool_budget():
    async def model(messages, tools, emit):
        return {"role": "assistant", "tool_calls": [
            tool("unavailable", "{}", i)["tool_calls"][0] for i in range(8)
        ]}

    async def run():
        async for item in execute(build_graph(model), initial([], "terms", 2)):
            if "result" in item:
                state = item["result"]
                assert state["rounds"] == 2
                assert state["calls"] == 12
                assert len([m for m in state["messages"] if m["role"] == "tool"]) == 12

    asyncio.run(run())
