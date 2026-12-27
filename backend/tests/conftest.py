import os
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

os.environ["SERVICE_KEY"] = "test" * 10
from app.config import settings
from app.database import engine
from app.main import app


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv(
        "DATABASE_URL", os.getenv("TEST_DATABASE_URL", "sqlite:///" + str(tmp_path / "test.sqlite3"))
    )
    settings.cache_clear()
    engine.cache_clear()
    command.upgrade(Config("alembic.ini"), "head")
    with TestClient(app, headers={"x-juriqa-key": "test" * 10, "x-juriqa-owner": "a" * 64}) as api:
        yield api
    if os.getenv("TEST_DATABASE_URL"):
        from sqlalchemy import delete

        from app.database import Document
        from app.memory import Turn

        with engine().begin() as conn:
            conn.execute(delete(Turn).where(Turn.owner == "a" * 64))
            conn.execute(delete(Document).where(Document.owner == "a" * 64))
    engine().dispose()
    engine.cache_clear()
    settings.cache_clear()


@pytest.fixture
def document(client):
    doc = {
        "id": str(uuid4()),
        "name": "terms.pdf",
        "text": "1. Payment\nPayment is due in 30 days.\n2. Termination\nEither party may terminate with 60 days' notice.",
    }
    assert client.post("/v1/documents/index", json=doc).status_code == 200
    return doc
