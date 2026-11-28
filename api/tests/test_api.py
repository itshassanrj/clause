from types import SimpleNamespace
from unittest.mock import Mock

from app.main import ask_query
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
