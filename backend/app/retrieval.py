import hashlib
import re
from dataclasses import dataclass
from functools import lru_cache
from itertools import pairwise
from uuid import UUID, uuid5

from fastembed import SparseTextEmbedding, TextEmbedding
from fastembed.rerank.cross_encoder import TextCrossEncoder
from qdrant_client import QdrantClient
from qdrant_client import models as m

from .config import settings
from .database import Document

HEADING = re.compile(
    r"(?im)^[ \t]*(?:section |article |clause )?(\d+(?:\.\d+)*(?:\([a-z0-9]+\))*)[.)]?[ \t]+(?=\S)"
)


@dataclass(frozen=True)
class Passage:
    id: str
    doc_id: str
    section: str
    text: str
    start: int
    end: int


def passages(doc: Document):
    headings = list(HEADING.finditer(doc.text))
    boundaries = [(0, "")] + [(h.start(), h[1]) for h in headings] + [(len(doc.text), "")]
    for (start, section), (stop, _) in pairwise(boundaries):
        while start < stop:
            end = min(start + 1600, stop)
            if end < stop:
                split = max(doc.text.rfind(mark, start + 800, end) for mark in ("\n", ". ", " "))
                if split > start:
                    end = split + 1
            chunk = doc.text[start:end]
            if chunk.strip():
                key = str(uuid5(UUID(doc.id), f"{doc.version}:{start}:{end}"))
                yield Passage(key, doc.id, section, chunk, start, end)
            if end == stop:
                break
            start = end - 180


def index_key():
    return hashlib.sha256(f"v1:{settings().embedding_model}".encode()).hexdigest()


def collection():
    return "contracts_" + index_key()[:16]


@lru_cache
def vectors():
    cfg = settings()
    return QdrantClient(
        url=cfg.qdrant_url,
        timeout=10,
        api_key=cfg.qdrant_api_key.get_secret_value() if cfg.qdrant_api_key else None,
    )


@lru_cache
def dense():
    return TextEmbedding(settings().embedding_model, cache_dir=settings().model_cache_dir, threads=2)


@lru_cache
def sparse():
    return SparseTextEmbedding("Qdrant/bm25", cache_dir=settings().model_cache_dir)


@lru_cache
def reranker():
    return TextCrossEncoder(settings().reranker_model, cache_dir=settings().model_cache_dir, threads=2)


def initialize():
    db = vectors()
    if db.collection_exists(collection()):
        return
    size = next(dense().embed(["contract"])).size
    db.create_collection(
        collection(),
        vectors_config={"dense": m.VectorParams(size=size, distance=m.Distance.COSINE)},
        sparse_vectors_config={"sparse": m.SparseVectorParams(modifier=m.Modifier.IDF)},
    )
    for field in ("owner", "document", "version"):
        db.create_payload_index(collection(), field, m.PayloadSchemaType.KEYWORD)


def scope(doc):
    return m.Filter(
        must=[
            m.FieldCondition(key=key, match=m.MatchValue(value=value))
            for key, value in (("owner", doc.owner), ("document", doc.id), ("version", doc.version))
        ]
    )


def index(doc):
    initialize()
    db = vectors()
    chunks = list(passages(doc))
    for offset in range(0, len(chunks), 32):
        batch = chunks[offset : offset + 32]
        texts = [p.text for p in batch]
        points = []
        for p, vector, terms in zip(batch, dense().embed(texts), sparse().embed(texts), strict=True):
            points.append(
                m.PointStruct(
                    id=p.id,
                    vector={"dense": vector.tolist(), "sparse": m.SparseVector(**terms.as_object())},
                    payload={"owner": doc.owner, "document": doc.id, "version": doc.version},
                )
            )
        db.upsert(collection(), points, wait=True)
    if db.count(collection(), count_filter=scope(doc), exact=True).count != len(chunks):
        raise RuntimeError("Incomplete index")


def remove(doc):
    db = vectors()
    for item in db.get_collections().collections:
        if item.name.startswith("contracts_"):
            db.delete(item.name, m.FilterSelector(filter=scope(doc)), wait=True)


def keyword(chunks, query):
    terms = set(re.findall(r"\w+", query.lower())) - {
        "the",
        "and",
        "for",
        "what",
        "does",
        "this",
        "are",
        "of",
        "is",
    }

    def rank(p):
        words = set(re.findall(r"\w+", p.text.lower()))
        return len(terms & words) + int(query.casefold() in p.text.casefold()) * 2

    return [p for p in sorted(chunks, key=rank, reverse=True) if rank(p)]


def retrieve(doc, query, limit, emit=lambda *args: None):
    chunks = list(passages(doc))
    by_id = {p.id: p for p in chunks}
    exact = [p for p in chunks if p.section and p.section == query.strip()]
    candidates = keyword(chunks, query)[:24]
    if settings().enable_hybrid_retrieval and doc.status == "ready" and doc.index_key == index_key():
        try:
            vector = next(dense().query_embed(query)).tolist()
            terms = m.SparseVector(**next(sparse().query_embed(query)).as_object())
            filtered = scope(doc)
            hits = (
                vectors()
                .query_points(
                    collection(),
                    prefetch=[
                        m.Prefetch(query=vector, using="dense", filter=filtered, limit=24),
                        m.Prefetch(query=terms, using="sparse", filter=filtered, limit=24),
                    ],
                    query=m.FusionQuery(fusion=m.Fusion.RRF),
                    query_filter=filtered,
                    limit=24,
                    with_payload=False,
                )
                .points
            )
            candidates = [by_id[str(hit.id)] for hit in hits if str(hit.id) in by_id]
            emit("Hybrid retrieval", f"{len(candidates)} candidates from dense and BM25 search.")
        except Exception:  # noqa: BLE001 - third-party endpoint and inference failures degrade to keyword search
            emit("Keyword search", "Vector search unavailable. Using the selected contract text.")
    else:
        emit("Keyword search", "Using the selected contract text.")
    if candidates and settings().enable_reranking and doc.status == "ready":
        try:
            scores = reranker().rerank(query, [p.text for p in candidates])
            ranked = sorted(zip(scores, candidates, strict=True), key=lambda x: -x[0])
            cross_rank = {p.id: i for i, (_, p) in enumerate(ranked, 1)}
            original = {p.id: i for i, p in enumerate(candidates, 1)}
            candidates.sort(key=lambda p: -(1 / (4 + original[p.id]) + 1 / (4 + cross_rank[p.id])))
            emit("Reranking", f"Ranked {len(candidates)} passages.")
        except Exception:  # noqa: BLE001 - preserve fused results if inference fails
            emit("Reranking unavailable", "Using the original ranking.")
    return list(dict.fromkeys(exact + candidates))[:limit]
