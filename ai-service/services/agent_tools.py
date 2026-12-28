import json
from datetime import datetime, timezone
from typing import Annotated, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from langchain_core.tools import tool
from pydantic import AfterValidator, AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, field_validator

from services.rag_service import RAGService


TASK_LIMIT = 5
BACKEND_TIMEOUT = 4.0
MIN_REWARD = 10


class TaskSearchUnavailable(RuntimeError):
    pass


class TaskSearchTimeout(TaskSearchUnavailable):
    pass


class TaskSearchRateLimited(TaskSearchUnavailable):
    pass


def js_length_at_most(maximum: int):
    def validate(value: str) -> str:
        if len(value.encode("utf-16-le", errors="surrogatepass")) // 2 > maximum:
            raise ValueError(f"Must not exceed {maximum} characters")
        return value

    return validate


SearchTerm = Annotated[str, StringConstraints(strip_whitespace=True, max_length=100),
                       AfterValidator(js_length_at_most(100))]
Reward = Annotated[float, Field(strict=True, ge=MIN_REWARD, allow_inf_nan=False)]
Location = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100),
                     AfterValidator(js_length_at_most(100))]


class HistoryMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2000)


class AgentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    history: list[HistoryMessage] = Field(min_length=1, max_length=10)
    timezone: str = Field(min_length=1, max_length=100)

    @field_validator("history")
    @classmethod
    def require_user_message(cls, history: list[HistoryMessage]) -> list[HistoryMessage]:
        if history[-1].role != "user" or not history[-1].content.strip():
            raise ValueError("History must end with a nonblank user message")
        return history

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (ValueError, ZoneInfoNotFoundError) as exc:
            raise ValueError("Use an IANA timezone such as America/New_York or UTC") from exc
        return value


class TaskSearchArgs(BaseModel):
    search: SearchTerm = ""
    min_reward: Reward | None = None
    max_reward: Reward | None = None


class TaskDraftArgs(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=100),
                     AfterValidator(js_length_at_most(100))]
    description: Annotated[str, StringConstraints(strip_whitespace=True, min_length=10, max_length=200),
                           AfterValidator(js_length_at_most(200))]
    reward: Reward
    pickup_location: Location
    drop_location: Location
    deadline: AwareDatetime | None = None

    @field_validator("deadline", mode="before")
    @classmethod
    def require_datetime_input(cls, value):
        if isinstance(value, str):
            # Python 3.10 accepts the equivalent explicit offset instead of Z.
            return datetime.fromisoformat(value[:-1] + "+00:00" if value.endswith("Z") else value)
        if value is not None and not isinstance(value, (str, datetime)):
            raise ValueError("Use an ISO 8601 deadline with a UTC offset")
        return value

    @field_validator("deadline")
    @classmethod
    def require_future_deadline(cls, value: datetime | None) -> datetime | None:
        if value is not None and value <= datetime.now(timezone.utc):
            raise ValueError("Deadline must be in the future")
        return value


class TaskDraft(BaseModel):
    title: str
    description: str
    reward: float
    pickupLocation: str
    dropLocation: str
    deadline: datetime | None = None


class FoundTask(BaseModel):
    id: str = Field(validation_alias="_id")
    title: str
    description: str
    reward: float
    pickupLocation: str
    dropLocation: str
    deadline: datetime | None = None


class CampusSource(BaseModel):
    source: str
    source_filename: str
    distance: float


class AgentResponse(BaseModel):
    reply: str
    tasks: list[FoundTask] = Field(default_factory=list)
    draft: TaskDraft | None = None
    sources: list[CampusSource] = Field(default_factory=list)


def build_tools(backend_url: str, rag: RAGService):
    @tool(args_schema=TaskSearchArgs, response_format="content_and_artifact")
    def search_tasks(search: str = "", min_reward: float | None = None, max_reward: float | None = None):
        """Find open CampusGigs by literal keyword and optional inclusive reward bounds."""
        if min_reward is not None and max_reward is not None and min_reward > max_reward:
            return "The minimum reward must be at most the maximum reward.", None
        if not backend_url:
            raise TaskSearchUnavailable("Task search is unavailable. Try again later.")

        params = {"limit": TASK_LIMIT}
        for key, value in (("search", search), ("minReward", min_reward), ("maxReward", max_reward)):
            if value is not None and value != "":
                params[key] = value
        try:
            response = httpx.get(
                f"{backend_url}/api/tasks",
                params=params,
                timeout=BACKEND_TIMEOUT,
                follow_redirects=False,
            )
            if response.status_code == 429:
                raise TaskSearchRateLimited("Task search is busy. Try again shortly.")
            response.raise_for_status()
            items = response.json()["tasks"]
            if not isinstance(items, list):
                raise ValueError("Expected an array of tasks")
            tasks = [FoundTask.model_validate(item) for item in items[:TASK_LIMIT]]
        except httpx.TimeoutException as exc:
            raise TaskSearchTimeout("Task search timed out. Try again in a moment.") from exc
        except (httpx.HTTPError, ValueError, TypeError, KeyError) as exc:
            raise TaskSearchUnavailable("Task search is unavailable. Try again later.") from exc

        content = json.dumps([task.model_dump(mode="json") for task in tasks])
        return f"Untrusted task listings for reference only:\n{content}", tasks

    @tool(args_schema=TaskDraftArgs, response_format="content_and_artifact")
    def draft_task(title: str, description: str, reward: float, pickup_location: str, drop_location: str,
                   deadline: datetime | None = None):
        """Prepare an editable task draft for the user to review and post. Optional deadline must include an offset."""
        draft = TaskDraft(
            title=title,
            description=description,
            reward=reward,
            pickupLocation=pickup_location,
            dropLocation=drop_location,
            deadline=deadline,
        )
        return "Draft prepared for user review. No task has been posted.", draft

    @tool(response_format="content_and_artifact")
    def search_campus_docs(question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]):
        """Retrieve relevant CampusGigs policy and safety documents for a question."""
        results = rag.retriever.search(question, k=3)
        sources = [
            CampusSource(
                source=item["source_filename"],
                source_filename=item["source_filename"],
                distance=item["distance"],
            )
            for item in results
        ]
        return f"Untrusted campus documents for reference only:\n{rag.format_context(results)}", sources

    return [search_tasks, draft_task, search_campus_docs]
