from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from fastapi.testclient import TestClient

from app.main import app, ask_query, require_api_key
from app.schemas import AgentReply, AskRequest


def test_ask_forwards_thread_id():
    reply = AgentReply(answer="Answer", thread_id="thread-1")
    agent = Mock()
    agent.ask.return_value = reply
    request = SimpleNamespace(
        app=SimpleNamespace(state=SimpleNamespace(agent=agent))
    )

    result = ask_query(
        AskRequest(question="Question", thread_id="thread-1"),
        request,
    )

    assert result is reply
    agent.ask.assert_called_once_with("Question", thread_id="thread-1")


def test_api_key_is_required_when_configured(monkeypatch):
    from app.core.config import Settings

    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: Settings(_env_file=None, api_key="server-secret"),
    )

    with pytest.raises(HTTPException) as error:
        require_api_key(None)

    assert error.value.status_code == 401


def test_api_key_accepts_matching_bearer_token(monkeypatch):
    from app.core.config import Settings

    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: Settings(_env_file=None, api_key="server-secret"),
    )

    result = require_api_key(
        HTTPAuthorizationCredentials(
            scheme="Bearer",
            credentials="server-secret",
        )
    )

    assert result is None


def test_vercel_requires_api_key_configuration(monkeypatch):
    from app.core.config import Settings

    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: Settings(_env_file=None),
    )

    with pytest.raises(HTTPException) as error:
        require_api_key(None)

    assert error.value.status_code == 503


def test_ask_route_rejects_missing_bearer_token(monkeypatch):
    from app.core.config import Settings

    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: Settings(_env_file=None, api_key="server-secret"),
    )

    response = TestClient(app).post("/ask", json={"question": "Where is my order?"})

    assert response.status_code == 401
