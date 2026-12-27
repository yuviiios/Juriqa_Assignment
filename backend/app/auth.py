import secrets
from typing import Annotated

from fastapi import Depends, Header, HTTPException

from .config import settings


def authorize(x_juriqa_key: Annotated[str, Header()] = ""):
    key = settings().service_key.get_secret_value()
    if not secrets.compare_digest(x_juriqa_key.encode(), key.encode()):
        raise HTTPException(401, "Unauthorized service")


def owner(
    x_juriqa_owner: Annotated[str, Header(pattern="^[a-f0-9]{64}$")],
    _: Annotated[None, Depends(authorize)],
):
    return x_juriqa_owner


Owner = Annotated[str, Depends(owner)]
