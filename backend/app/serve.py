"""Start the API or indexing worker from the same image on Railway."""

import os
import time
from pathlib import Path

import uvicorn
from alembic import command
from alembic.config import Config
from sqlalchemy.exc import OperationalError

from .config import settings


def main():
    role = os.getenv("JURIQA_ROLE", "api")
    if role == "worker":
        from .worker import run_forever

        run_forever()
        return
    if role != "api":
        raise ValueError("Unknown service role")
    if not settings().llm_api_key:
        raise ValueError("Missing model credentials")
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    for attempt in range(12):
        try:
            command.upgrade(config, "head")
            break
        except OperationalError:
            if attempt == 11:
                raise
            time.sleep(3)
    # asyncio creates separate IPv4 and IPv6 listeners for an empty host.
    # Railway's private network and health probes can use either family.
    uvicorn.run(
        "app.main:app",
        host="" if os.getenv("RAILWAY_PROJECT_ID") else "0.0.0.0",
        port=int(os.getenv("PORT", "8000")),
        access_log=False,
    )


if __name__ == "__main__":
    main()
