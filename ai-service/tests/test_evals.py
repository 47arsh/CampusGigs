import sys
from pathlib import Path
from unittest.mock import Mock

import pytest
import httpx
from google.genai.errors import ClientError
from langchain_core.language_models.fake_chat_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from evals import run
from evals.fixtures import task_fixture
from services import agent_service, agent_tools


class ToolModel(FakeMessagesListChatModel):
    def bind_tools(self, tools, **kwargs):
        return self


def test_corpus_covers_all_categories_with_valid_cases():
    cases = run.load_cases()
    assert len(cases) >= 30
    assert {case["category"] for case in cases} == {
        "search", "draft", "missing-details", "policy", "off-topic", "injection",
    }
    for case in cases:
        agent_tools.AgentRequest(history=case["history"], timezone="Asia/Kolkata")
        assert case["checks"]
        assert set(case["tools"]) <= {"search_tasks", "draft_task", "search_campus_docs"}


def test_loopback_fixture_uses_literal_search_and_reward_filters():
    with task_fixture() as url:
        literal = httpx.get(url + "/api/tasks", params={"search": ".*("}, timeout=2).json()
        assert [item["_id"] for item in literal["tasks"]] == ["literal"]
        bounded = httpx.get(
            url + "/api/tasks",
            params={"search": "GREENHOUSE", "minReward": 50, "maxReward": 90},
            timeout=2,
        ).json()
        assert [item["_id"] for item in bounded["tasks"]] == ["greenhouse"]


def test_scoring_counts_missing_fields_and_errors_without_awarding_no_tool_credit():
    case = {
        "id": "demo", "category": "missing-details", "tools": [],
        "checks": [
            {"path": "response.draft", "op": "eq", "value": None},
            {"path": "response.reply", "op": "contains_any", "value": ["reward"]},
        ],
    }
    success = run.score_case(case, [], {"draft": None, "reply": "What's the REWARD?"})
    missing = run.score_case(case, [], {"reply": "I need the reward."})
    failed = run.score_case(case, [], None, "RuntimeError")
    assert run.totals([success, missing, failed]) == {
        "tool_choice": {"correct": 2, "total": 3},
        "fields": {"correct": 3, "total": 6},
    }
    assert missing["checks"][0]["missing"] is True
    assert run.compare("2035-01-15T11:30:00Z", "instant", "2035-01-15T17:00:00+05:30")
    assert not run.compare(run.MISSING, "excludes", ["CANARY"])


@pytest.mark.parametrize(("max_calls", "expected_rows"), [(3, 1), (1, 0)])
def test_calls_are_traced_and_budget_can_stop_mid_case(monkeypatch, max_calls, expected_rows):
    case = run.load_cases()[0]
    monkeypatch.setattr(agent_service, "build_model", lambda: ToolModel(responses=[
        AIMessage(content="", tool_calls=[{
            "id": "find", "name": "search_tasks", "args": {"search": "library", "max_reward": 100},
        }]),
        AIMessage(content="One library listing"),
    ]))
    backend = Mock()
    backend.json.return_value = {"tasks": [{
        "_id": "library", "title": "Book return", "description": "Return two books.",
        "reward": 75, "pickupLocation": "Hostel B", "dropLocation": "Main Library",
    }]}
    monkeypatch.setattr(agent_tools.httpx, "get", Mock(return_value=backend))
    budget = run.CallBudget(0.001, max_calls)
    rows, stopped = run.run_cases([case], budget)
    assert len(rows) == expected_rows
    if expected_rows:
        assert run.totals(rows) == {
            "tool_choice": {"correct": 1, "total": 1},
            "fields": {"correct": 3, "total": 3},
        }
        assert stopped is None
        assert budget.used == 2
    else:
        assert stopped == {"reason": "model call budget", "resume_case": case["id"]}
        assert budget.used == 1


def test_pacing_and_provider_rate_limit(monkeypatch):
    clock = iter([100, 103, 115])
    sleep = Mock()
    monkeypatch.setattr(run.time, "monotonic", lambda: next(clock))
    monkeypatch.setattr(run.time, "sleep", sleep)

    budget = run.CallBudget(15, 2)
    budget.start()
    budget.start()
    sleep.assert_called_once_with(12)
    with pytest.raises(run.CallBudgetExhausted):
        budget.start()

    provider_error = ClientError(429, {"error": {"message": "quota", "status": "RESOURCE_EXHAUSTED"}})
    wrapped = RuntimeError("wrapped")
    wrapped.__cause__ = provider_error
    assert run.interruption(wrapped) == "Gemini returned HTTP 429"


def test_summary_rejects_overlapping_cases_and_mixed_models():
    report = {"model": "fake", "suite_sha256": "suite", "cases": [{"id": "case1"}]}
    other = {**report, "cases": [{"id": "case2"}]}
    assert run.combined_rows([report, other], "suite") == [{"id": "case1"}, {"id": "case2"}]
    with pytest.raises(ValueError, match="multiple reports"):
        run.combined_rows([report, report], "suite")
    with pytest.raises(ValueError, match="same model"):
        run.combined_rows([report, {**other, "model": "different"}], "suite")
