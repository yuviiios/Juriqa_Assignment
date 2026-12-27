from functools import lru_cache

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    service_key: SecretStr = Field(min_length=32)
    database_url: str = "sqlite:///./juriqa.sqlite3"
    qdrant_url: str = "http://127.0.0.1:6333"
    qdrant_api_key: SecretStr | None = None
    embedding_model: str = "BAAI/bge-small-en-v1.5"
    reranker_model: str = "Xenova/ms-marco-MiniLM-L-6-v2"
    model_cache_dir: str = "./data/models"
    enable_hybrid_retrieval: bool = True
    enable_reranking: bool = True
    enable_langgraph: bool = True
    enable_web_search: bool = False
    tavily_api_key: SecretStr | None = None
    llm_model: str = "openai/gpt-oss-20b"
    llm_base_url: str = "https://api.groq.com/openai/v1"
    llm_api_key: SecretStr | None = None
    llm_fallback_model: str = ""
    llm_fallback_base_url: str = ""
    llm_fallback_api_key: SecretStr | None = None
    research_timeout: int = Field(default=90, ge=5, le=300)
    max_model_tokens: int = Field(default=48000, ge=4096)
    otel_exporter_otlp_endpoint: str = ""


@lru_cache
def settings():
    return Settings()
