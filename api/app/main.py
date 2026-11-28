import hmac
import os
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import get_settings
from app.schemas import AgentReply, AskRequest
from app.services.agent import ClauseAgent

bearer_auth = HTTPBearer(auto_error=False)


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.agent = ClauseAgent()
    yield
    app.state.agent.close()

app = FastAPI(title="Clause AI APIs", lifespan=lifespan)


@app.get("/")
def health():
    return {"status": "ok"}


def require_api_key(
    credentials: Annotated[
        HTTPAuthorizationCredentials | None,
        Depends(bearer_auth),
    ],
) -> None:
    expected_key = get_settings().api_key
    if not expected_key:
        if os.getenv("VERCEL") == "1":
            raise HTTPException(
                status_code=503,
                detail="RAG_API_KEY is not configured.",
            )
        return

    if credentials is None or not hmac.compare_digest(
        credentials.credentials,
        expected_key,
    ):
        raise HTTPException(
            status_code=401,
            detail="Invalid or missing bearer token.",
            headers={"WWW-Authenticate": "Bearer"},
        )


@app.post("/ask", response_model=AgentReply, dependencies=[Depends(require_api_key)])
def ask_query(body: AskRequest, req: Request) -> AgentReply:
    return req.app.state.agent.ask(body.question, thread_id=body.thread_id)


# cd api
# uv run fastapi dev app/main.py
