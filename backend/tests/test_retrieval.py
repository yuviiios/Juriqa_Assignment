import os

import numpy as np
import pytest
from qdrant_client import QdrantClient
from sqlalchemy.orm import Session

from app import retrieval, worker
from app.database import Document, engine


class Encoder:
    def embed(self, texts):
        for text in texts:
            yield np.array([1.0, 0.0] if "Payment" in text else [0.0, 1.0])

    def query_embed(self, query):
        yield np.array([0.0, 1.0])


class Reranker:
    def rerank(self, query, texts):
        return [int("notice" in text) for text in texts]


class Sparse:
    def embed(self, texts):
        from fastembed.sparse.sparse_embedding_base import SparseEmbedding

        for text in texts:
            yield SparseEmbedding(indices=np.array([int("Payment" in text)]), values=np.array([1.0]))

    query_embed = embed


@pytest.fixture
def store(monkeypatch):
    db = (
        QdrantClient(url=os.environ["TEST_QDRANT_URL"])
        if os.getenv("TEST_QDRANT_URL")
        else QdrantClient(":memory:")
    )
    monkeypatch.setattr(retrieval, "vectors", lambda: db)
    monkeypatch.setattr(retrieval, "dense", Encoder)
    monkeypatch.setattr(retrieval, "sparse", Sparse)
    monkeypatch.setattr(retrieval, "reranker", Reranker)
    yield db
    db.close()


def test_hybrid_and_deletion(client, document, store):
    assert worker.run_once()
    with Session(engine()) as db:
        doc = db.get(Document, document["id"])
        assert doc.status == "ready"
        retrieval.index(doc)
        assert store.count(retrieval.collection()).count == 2
        events = []
        hits = retrieval.retrieve(doc, "notice", 1, lambda name, text: events.append(name))
        assert hits[0].section == "2"
        assert events == ["Hybrid retrieval", "Reranking"]
        assert retrieval.retrieve(doc, "1", 1)[0].section == "1"
        doc.owner = "b" * 64
        assert not retrieval.retrieve(doc, "notice", 1)
    client.delete("/v1/documents/" + document["id"] + "/index")
    assert worker.run_once()
    assert store.count(retrieval.collection()).count == 0
    assert not worker.run_once()


def test_fallback_and_offsets(client, document):
    with Session(engine()) as db:
        doc = db.get(Document, document["id"])
        assert retrieval.retrieve(doc, "payment", 1)[0].section == "1"
        doc.text = "📑\n12.3(b) " + "contract " * 500
        passages = list(retrieval.passages(doc))
        assert passages[-1].section == "12.3(b)"
        assert all(p.text == doc.text[p.start : p.end] for p in passages)
        assert passages[-1].end == len(doc.text)


def test_failed_index_is_retryable(client, document, monkeypatch):
    def fail(doc):
        raise OSError()

    monkeypatch.setattr(worker, "index", fail)
    assert worker.run_once()
    with Session(engine()) as db:
        doc = db.get(Document, document["id"])
        assert doc.status == "pending" and doc.attempts == 1
    assert not worker.run_once()
