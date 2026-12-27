import hashlib
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .auth import Owner
from .database import Document, engine, owned
from .memory import clear_history

router = APIRouter(prefix="/v1/documents")


class Upload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: UUID
    name: str = Field(min_length=1, max_length=512)
    text: str = Field(min_length=1, max_length=10_000_000)


@router.post("/index")
def register(body: Upload, scope: Owner):
    if not body.text.strip() or "\x00" in body.text:
        raise HTTPException(422, "Invalid document text")
    version = hashlib.sha256(body.text.encode()).hexdigest()
    with Session(engine()) as db:
        existing = db.scalar(select(Document).where(Document.id == str(body.id)).with_for_update())
        if existing:
            if existing.owner != scope or existing.status == "deleted":
                raise HTTPException(404, "Document unavailable")
            if existing.version != version:
                raise HTTPException(409, "Document version conflict")
            return {"status": existing.status, "version": version}
        db.add(
            Document(
                id=str(body.id),
                name=body.name,
                owner=scope,
                text=body.text,
                version=version,
                status="pending",
            )
        )
        try:
            db.commit()
        except IntegrityError:
            raise HTTPException(409, "Retry concurrent registration") from None
    return {"status": "pending", "version": version}


@router.get("/{doc_id}/status")
def status(doc_id: UUID, scope: Owner):
    with Session(engine()) as db:
        doc = owned(db, scope, str(doc_id))
        if not doc:
            raise HTTPException(404, "Document unavailable")
        return {"status": doc.status, "version": doc.version}


@router.delete("/{doc_id}/index")
def revoke(doc_id: UUID, scope: Owner):
    with Session(engine()) as db, db.begin():
        doc = owned(db, scope, str(doc_id), lock=True)
        if doc:
            clear_history(db, doc)
            doc.text = doc.name = ""
            doc.status = "deleted"
            doc.lease = 0
            doc.attempts = 0
    return {"success": True}
