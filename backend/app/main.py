from fastapi import Depends, FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from .auth import authorize
from .chat import router as chat_router
from .database import engine
from .documents import router

app = FastAPI(title="Juriqa Intelligence", docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(router)
app.include_router(chat_router)


@app.get("/metrics", dependencies=[Depends(authorize)])
def metrics():
    return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)


@app.exception_handler(RequestValidationError)
async def invalid(request: Request, exc: RequestValidationError):
    return JSONResponse({"error": "Invalid request"}, 422)


@app.exception_handler(SQLAlchemyError)
async def database_error(request: Request, exc: SQLAlchemyError):
    return JSONResponse({"error": "Storage unavailable"}, 503)


@app.get("/health/live")
def live():
    return {"status": "ok"}


@app.get("/health/ready")
def ready():
    with engine().connect() as db:
        db.execute(text("SELECT id FROM documents LIMIT 1"))
    return {"status": "ok"}
