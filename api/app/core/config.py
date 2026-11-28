import os
from functools import lru_cache
from pathlib import Path

from langchain.embeddings import init_embeddings
from langchain_core.embeddings import Embeddings
from pydantic_settings import BaseSettings, SettingsConfigDict
from qdrant_client import QdrantClient

# api/.env
ENV_FILE = Path(__file__).resolve().parents[2] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="RAG_", env_file=ENV_FILE, extra="ignore"
    )

    # App
    app_name: str = "Clause"
    data_path: str = "data/shop_handbook.pdf"

    # Chat model
    chat_provider: str = "ollama"
    chat_model: str = "gemma3:1b"
    chat_temperature: float = 0.1
    chat_api_key: str = ""
    api_key: str = ""

    # Embeddings
    embed_provider: str = "ollama"
    embed_model: str = "nomic-embed-text:latest"
    embed_dim: int = 768
    embed_api_key: str = ""

    # Indexing
    chunk_size: int = 600
    chunk_overlap: int = 100

    # Retrieval
    top_k: int = 3
    score_threshold: float = 0.5

    # Agent limits (per question)
    max_model_calls: int = 5
    max_tool_calls: int = 4

    # Memory: summarize old messages when the conversation gets long
    summary_trigger_tokens: int = 3000
    summary_keep_messages: int = 10

    # Qdrant
    collection_name: str = "shop_handbook"
    qdrant_path: str = "./vector_stores"
    qdrant_url: str | None = None
    qdrant_api_key: str = ""

    # Memory
    memory_path: str = "memory.db"
    checkpoint_database_url: str | None = None
    fastembed_cache_dir: str | None = None

    # Prompts
    system_prompt_version: str = "v1"


@lru_cache
def get_settings() -> Settings:
    return Settings()

def get_embeddings(settings: Settings) -> Embeddings:
    options: dict[str, str | int] = {}
    if settings.embed_api_key:
        options["api_key"] = settings.embed_api_key
    if settings.embed_provider == "google_genai":
        options["output_dimensionality"] = settings.embed_dim

    return init_embeddings(
        model=settings.embed_model,
        provider=settings.embed_provider,
        **options,
    )


def get_fastembed_cache_dir(settings: Settings) -> str | None:
    if settings.fastembed_cache_dir:
        return settings.fastembed_cache_dir
    if os.getenv("VERCEL") == "1":
        return "/tmp/fastembed_cache"
    return None


def get_qdrant_client(settings: Settings) -> QdrantClient:
    if settings.qdrant_url:
        return QdrantClient(
            url=settings.qdrant_url,
            api_key=settings.qdrant_api_key or None,
        )
    if os.getenv("VERCEL") == "1":
        raise RuntimeError(
            "RAG_QDRANT_URL must point to a hosted Qdrant instance on Vercel."
        )
    return QdrantClient(path=settings.qdrant_path)
