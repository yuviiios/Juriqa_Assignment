import logging
import time

from sqlalchemy import and_, false, or_, select
from sqlalchemy.orm import Session

from .config import settings
from .database import Document, engine
from .retrieval import index, index_key, remove

logger = logging.getLogger(__name__)


def run_once():
    now = time.time()
    pending = or_(
        Document.status.in_(["pending", "indexing"]),
        and_(Document.status == "ready", Document.index_key != index_key()),
    )
    with Session(engine(), expire_on_commit=False) as db:
        doc = db.scalar(
            select(Document)
            .where(
                Document.lease <= now,
                or_(
                    pending if settings().enable_hybrid_retrieval else false(),
                    and_(Document.status == "deleted", Document.index_key != "purged"),
                ),
            )
            .order_by(Document.lease)
            .with_for_update(skip_locked=True)
            .limit(1)
        )
        if not doc:
            return False
        deleting = doc.status == "deleted"
        doc.status = "deleted" if deleting else "indexing"
        doc.lease = now + 900
        doc.attempts += 1
        db.commit()
        try:
            if deleting:
                remove(doc)
            else:
                index(doc)
            success = True
        except Exception as exc:  # noqa: BLE001 - release the job lease even for model errors
            logger.warning("Index operation failed (%s)", type(exc).__name__)
            success = False
        current = db.get(Document, doc.id, populate_existing=True, with_for_update=True)
        if current.lease != now + 900:
            if current.status == "deleted" and not deleting:
                current.index_key = ""
                current.lease = 0
        elif success:
            current.status = "deleted" if deleting else "ready"
            current.index_key = "purged" if deleting else index_key()
            current.attempts = 0
            current.lease = 0
        else:
            current.lease = time.time() + min(300, 2 ** min(9, current.attempts))
            current.status = "deleted" if deleting else "pending"
        db.commit()
    return True


def run_forever():
    while True:
        try:
            if not run_once():
                time.sleep(2)
        except Exception as exc:  # noqa: BLE001 - keep the worker alive across database restarts
            logger.error("Worker unavailable (%s)", type(exc).__name__)
            time.sleep(5)


if __name__ == "__main__":
    run_forever()
