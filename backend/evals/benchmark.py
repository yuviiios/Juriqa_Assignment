"""Run with python -m evals.benchmark from backend. All examples are synthetic."""

import argparse
import json
import os
from uuid import uuid4

from qdrant_client import QdrantClient

from app import retrieval as r
from app.config import settings
from app.database import Document

CASES = [
    ("Termination requires sixty days' written notice.", "cancel the agreement", "notice"),
    ("The liability cap is AED 100,000.", "maximum damages", "AED 100,000"),
    (
        "The supplier shall indemnify the buyer against third-party claims.",
        "who covers lawsuits",
        "indemnify",
    ),
    ("Confidential information may only be disclosed to advisers.", "sharing secrets", "confidential"),
    ("Payment is due within thirty days of receipt of an invoice.", "when must we pay", "invoice"),
    ("This agreement is governed by the laws of England.", "applicable legislation", "governed"),
    ("The service renews automatically for another year.", "extension of term", "renews"),
    ("Assignment requires prior written consent.", "transfer rights", "assignment"),
    ("Force majeure includes floods and earthquakes.", "natural disasters", "floods"),
    ("The warranty expires after twelve months.", "guarantee length", "warranty"),
    ("Disputes shall be resolved through arbitration in Dubai.", "resolve disagreements", "arbitration"),
    ("The licensee may use the software for internal operations.", "permitted use", "licensee"),
    ("The vendor must maintain cyber insurance.", "coverage for data breaches", "insurance"),
    ("The buyer may audit financial records annually.", "inspect accounts", "audit"),
    (
        "The contractor shall return personal data on expiry.",
        "what happens to customer information",
        "personal data",
    ),
    ("The supplier will deliver goods by 12 June 2028.", "shipping deadline", "12 June 2028"),
    (
        "The confidentiality obligation survives termination for five years.",
        "secrecy after cancellation",
        "survives",
    ),
    ("The tenant must repair damage to the premises.", "fix broken property", "tenant"),
    ("The interest rate on late payments is 3%.", "overdue balance penalty", "3%"),
    (
        "The client owns all intellectual property in the deliverables.",
        "who owns work product",
        "intellectual property",
    ),
    ("The agent is entitled to a commission of USD 500.", "sales incentive", "commission"),
    ("The employee must give two weeks' notice of resignation.", "leaving the job", "resignation"),
    ("The landlord may inspect the building on weekdays.", "access to premises", "landlord"),
    (
        "The vendor shall notify the buyer of defects within 24 hours.",
        "report faulty products",
        "defects",
    ),
    ("The guarantor must pay if the borrower defaults.", "loan repayment failure", "guarantor"),
]


def run(local_models):
    os.environ.setdefault("SERVICE_KEY", "synthetic-evaluation-only" * 2)
    cfg = settings()
    cfg.enable_hybrid_retrieval = local_models
    text = "\n".join(f"{i}. {row[0]}" for i, row in enumerate(CASES, 1))
    doc = Document(
        id=str(uuid4()),
        text=text,
        owner="a" * 64,
        version="synthetic",
        status="ready",
        index_key=r.index_key(),
    )
    chunks = list(r.passages(doc))
    assert len(chunks) == len(CASES)
    if local_models:
        db = QdrantClient(":memory:")
        r.vectors = lambda: db
        r.index(doc)
    report = {}
    for mode in ["keyword", "dense", "hybrid", "reranked"] if local_models else ["keyword"]:
        cfg.enable_hybrid_retrieval = mode in {"hybrid", "reranked"}
        cfg.enable_reranking = mode == "reranked"
        ranks = []
        for i, row in enumerate(CASES, 1):
            for query in row[1:]:
                if mode == "dense":
                    vector = next(r.dense().query_embed(query)).tolist()
                    matches = db.query_points(
                        r.collection(), query=vector, using="dense", query_filter=r.scope(doc), limit=10
                    ).points
                    ids = [str(hit.id) for hit in matches]
                else:
                    ids = [p.id for p in r.retrieve(doc, query, 10)]
                ranks.append(ids.index(chunks[i - 1].id) + 1 if chunks[i - 1].id in ids else 0)
        report[mode] = {
            "questions": len(ranks),
            "recall_at_5": sum(0 < n <= 5 for n in ranks) / len(ranks),
            "recall_at_10": sum(n > 0 for n in ranks) / len(ranks),
            "mrr": round(sum(1 / n for n in ranks if n) / len(ranks), 3),
        }
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--local-models", action="store_true")
    args = parser.parse_args()
    results = run(args.local_models)
    print(json.dumps(results, indent=2))
    if results["keyword"]["recall_at_5"] < 0.5:
        raise SystemExit("Keyword retrieval regression")
