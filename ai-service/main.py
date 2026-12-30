import os
import secrets
import logging
from contextlib import asynccontextmanager

import httpx
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException
from google.genai.errors import APIError
from langgraph.errors import GraphRecursionError
from pydantic import BaseModel, Field

from services.agent_service import AgentStepLimit, STEP_LIMIT_REPLY, run_agent
from services.agent_tools import (
    AgentRequest,
    AgentResponse,
    TaskSearchRateLimited,
    TaskSearchTimeout,
    TaskSearchUnavailable,
)
from services.rag_service import RAGService

load_dotenv()

AI_SERVICE_TOKEN = os.getenv("AI_SERVICE_TOKEN", "").strip()
APP_ENV = os.getenv("APP_ENV", "development").strip().lower()

service = RAGService(
    knowledge_dir=os.path.join(os.path.dirname(__file__), "knowledge"),
    persist_directory=os.path.join(os.path.dirname(__file__), "chroma_db"),
)
logger = logging.getLogger(__name__)

if not AI_SERVICE_TOKEN:
    if APP_ENV in {"production", "prod"}:
        raise RuntimeError(
            "AI_SERVICE_TOKEN is required when APP_ENV=production. "
            "Set the same value on the Express backend."
        )
    logger.warning(
        "AI_SERVICE_TOKEN is not set; /chat accepts unauthenticated requests. "
        "Set it in production so the endpoint is only reachable by the backend."
    )


def require_internal_token(x_internal_token: str | None = Header(default=None)) -> None:
    if not AI_SERVICE_TOKEN:
        return
    if not x_internal_token or not secrets.compare_digest(x_internal_token, AI_SERVICE_TOKEN):
        raise HTTPException(status_code=401, detail="Unauthorized.")


def require_agent_token(x_internal_token: str | None = Header(default=None)) -> None:
    if not AI_SERVICE_TOKEN:
        raise HTTPException(status_code=503, detail="The CampusGigs agent is unavailable.")
    require_internal_token(x_internal_token)


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield


app = FastAPI(title="CampusGigs AI", version="1.0.0", lifespan=lifespan)


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)


def provider_status(error: Exception) -> int | None:
    cause = error
    while cause is not None:
        if isinstance(cause, APIError):
            return cause.code
        cause = cause.__cause__
    return None


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/chat", dependencies=[Depends(require_internal_token)])
def chat(request: ChatRequest):
    message = request.message.strip()
    if not message:
        raise HTTPException(status_code=400, detail="Message is required.")

    try:
        result = service.generate_answer(message)
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        logger.error("RAG service failure: %s", exc)
        raise HTTPException(status_code=500, detail="The CampusGigs knowledge service is unavailable.") from exc
    except Exception as exc:
        status = provider_status(exc)
        if status == 429:
            raise HTTPException(status_code=429, detail="The AI service is busy. Try again shortly.") from exc
        if status == 504 or isinstance(exc, httpx.TimeoutException):
            raise HTTPException(status_code=504, detail="The AI provider did not respond in time.") from exc
        logger.error("LLM request failed: %s", type(exc).__name__)
        raise HTTPException(status_code=502, detail="The AI provider could not process the request.") from exc


@app.post("/agent", dependencies=[Depends(require_agent_token)], response_model=AgentResponse)
def agent(request: AgentRequest):
    try:
        return run_agent(request, service)
    except (AgentStepLimit, GraphRecursionError):
        return AgentResponse(reply=STEP_LIMIT_REPLY)
    except TaskSearchTimeout as exc:
        raise HTTPException(status_code=504, detail=str(exc)) from exc
    except TaskSearchRateLimited as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    except TaskSearchUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        if provider_status(exc) == 429:
            raise HTTPException(status_code=429, detail="The AI service is busy. Try again shortly.") from exc
        logger.error("CampusGigs agent failed: %s", type(exc).__name__)
        raise HTTPException(status_code=502, detail="The CampusGigs agent could not complete the request.") from exc
