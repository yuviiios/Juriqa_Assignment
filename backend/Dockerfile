FROM python:3.12-slim
RUN pip install --no-cache-dir uv==0.10.3
WORKDIR /srv
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-cache --no-python-downloads
ENV PATH="/srv/.venv/bin:$PATH" PYTHONUNBUFFERED=1 TIKTOKEN_CACHE_DIR=/srv/tokenizers MODEL_CACHE_DIR=/srv/models
RUN python -c "import tiktoken; tiktoken.get_encoding('cl100k_base'); tiktoken.get_encoding('o200k_base')"
COPY app ./app
RUN SERVICE_KEY=build-only-placeholder-0000000000000000 python -c "from app.retrieval import dense, sparse, reranker; dense(); sparse(); reranker()"
ENV HF_HUB_OFFLINE=1
COPY alembic.ini ./
COPY migrations ./migrations
RUN mkdir -p /srv/data && chown -R nobody /srv/data /srv/models /srv/tokenizers
USER nobody
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
