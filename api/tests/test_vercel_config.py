from unittest.mock import Mock

import pytest

from app.core.config import Settings, get_embeddings, get_qdrant_client


def test_vercel_requires_hosted_qdrant(monkeypatch):
    monkeypatch.setenv("VERCEL", "1")

    with pytest.raises(RuntimeError, match="RAG_QDRANT_URL"):
        get_qdrant_client(Settings(_env_file=None))


def test_qdrant_cloud_api_key_is_used(monkeypatch):
    client_factory = Mock()
    monkeypatch.setattr("app.core.config.QdrantClient", client_factory)
    settings = Settings(
        _env_file=None,
        qdrant_url="https://cluster.example",
        qdrant_api_key="test-key",
    )

    get_qdrant_client(settings)

    client_factory.assert_called_once_with(
        url="https://cluster.example",
        api_key="test-key",
    )


def test_google_embedding_uses_configured_key_and_dimension(monkeypatch):
    embedding_factory = Mock(return_value=object())
    monkeypatch.setattr("app.core.config.init_embeddings", embedding_factory)
    settings = Settings(
        _env_file=None,
        embed_provider="google_genai",
        embed_model="gemini-embedding-001",
        embed_dim=768,
        embed_api_key="test-key",
    )

    get_embeddings(settings)

    embedding_factory.assert_called_once_with(
        model="gemini-embedding-001",
        provider="google_genai",
        api_key="test-key",
        output_dimensionality=768,
    )
