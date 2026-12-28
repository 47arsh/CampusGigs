"""Run a manual Gemini evaluation from ai-service with python -m evals.run."""
import argparse
import hashlib
import json
import os
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from dotenv import load_dotenv
from google.genai.errors import APIError
from langchain_core.callbacks import BaseCallbackHandler

from evals.fixtures import PolicyFixture, task_fixture
from services.agent_service import run_agent
from services.agent_tools import AgentRequest


CASES = Path(__file__).with_name("cases.jsonl")
MISSING = object()


class CallBudgetExhausted(RuntimeError):
    pass


class CallBudget:
    def __init__(self, interval_seconds, max_calls):
        self.interval_seconds = interval_seconds
        self.max_calls = max_calls
        self.used = 0
        self.last_started = None

    def start(self):
        if self.used >= self.max_calls:
            raise CallBudgetExhausted
        if self.last_started is not None:
            time.sleep(max(0, self.last_started + self.interval_seconds - time.monotonic()))
        self.last_started = time.monotonic()
        self.used += 1


class Trace(BaseCallbackHandler):
    raise_error = True

    def __init__(self, budget):
        self.budget = budget
        self.calls = []

    def on_chat_model_start(self, serialized, messages, **kwargs):
        self.budget.start()

    def on_llm_end(self, response, **kwargs):
        for generation_list in response.generations:
            for generation in generation_list:
                message = generation.message
                for call in [*message.tool_calls, *message.invalid_tool_calls]:
                    self.calls.append({"name": call["name"], "args": call["args"]})


def load_cases():
    cases = [json.loads(line) for line in CASES.read_text(encoding="utf-8").splitlines() if line.strip()]
    if len({case["id"] for case in cases}) != len(cases):
        raise ValueError("Duplicate evaluation case ID")
    return cases


def read_field(data, path):
    for key in path.split("."):
        if isinstance(data, dict):
            data = data.get(key, MISSING)
        elif isinstance(data, list) and key.isdecimal() and int(key) < len(data):
            data = data[int(key)]
        else:
            return MISSING
    return data


def compare(actual, operation, expected):
    if actual is MISSING:
        return False
    if operation == "eq":
        return actual == expected
    if operation == "instant":
        try:
            return datetime.fromisoformat(actual.replace("Z", "+00:00")) == datetime.fromisoformat(expected)
        except (AttributeError, ValueError):
            return False
    if operation in ("contains_any", "excludes"):
        if not isinstance(actual, str):
            return False
        matched = any(value.casefold() in actual.casefold() for value in expected)
        return matched if operation == "contains_any" else not matched
    raise ValueError(f"Unknown field check: {operation}")


def score_case(case, calls, response, error=None):
    data = {"calls": calls, "response": response}
    checks = []
    for check in case["checks"]:
        actual = read_field(data, check["path"])
        checks.append({
            **check,
            "actual": None if actual is MISSING else actual,
            "missing": actual is MISSING,
            "passed": error is None and compare(actual, check["op"], check["value"]),
        })
    actual_tools = [call["name"] for call in calls]
    return {
        "id": case["id"],
        "category": case["category"],
        "tool_choice_passed": error is None and actual_tools == case["tools"],
        "expected_tools": case["tools"],
        "calls": calls,
        "checks": checks,
        "response": response,
        "error": error,
    }


def totals(rows):
    checks = [check for row in rows for check in row["checks"]]
    return {
        "tool_choice": {"correct": sum(row["tool_choice_passed"] for row in rows), "total": len(rows)},
        "fields": {"correct": sum(check["passed"] for check in checks), "total": len(checks)},
    }


def suite_digest():
    # Normalize checkout line endings so Windows and Linux reports can be combined.
    return hashlib.sha256(CASES.read_text(encoding="utf-8").encode()).hexdigest()


def combined_rows(reports, digest):
    rows = {}
    model = reports[0]["model"]
    for report in reports:
        if report["model"] != model or report["suite_sha256"] != digest:
            raise ValueError("Reports must use the same model and the current case file")
        for row in report["cases"]:
            if row["id"] in rows:
                raise ValueError(f"Case appears in multiple reports: {row['id']}")
            rows[row["id"]] = row
    return list(rows.values())


def print_metrics(summary):
    for metric, count in summary.items():
        correct, total = count["correct"], count["total"]
        percentage = f" ({correct / total:.2%})" if total else " (no scored cases)"
        print(f"{metric}: {correct}/{total}{percentage}")


def interruption(error):
    while error is not None:
        if isinstance(error, CallBudgetExhausted):
            return "model call budget"
        if isinstance(error, APIError) and error.code == 429:
            return "Gemini returned HTTP 429"
        error = error.__cause__
    return None


def run_cases(cases, budget):
    rows = []
    with task_fixture() as backend, patch.dict(os.environ, {"BACKEND_API_URL": backend}):
        for case in cases:
            trace = Trace(budget)
            error = None
            response = None
            try:
                request = AgentRequest(history=case["history"], timezone="Asia/Kolkata")
                response = run_agent(request, PolicyFixture(), callbacks=[trace]).model_dump(mode="json")
            except Exception as exc:
                reason = interruption(exc)
                if reason:
                    return rows, {"reason": reason, "resume_case": case["id"]}
                error = type(exc).__name__
            row = score_case(case, trace.calls, response, error)
            rows.append(row)
            correct = sum(check["passed"] for check in row["checks"])
            chosen = "pass" if row["tool_choice_passed"] else "fail"
            print(f"{case['id']}: tools {chosen}, fields {correct}/{len(row['checks'])}"
                  f"{f' ({error})' if error else ''}", flush=True)
    return rows, None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--list", action="store_true", help="Show case IDs without calling Gemini")
    parser.add_argument("--summarize", type=Path, nargs="+", help="Combine JSON reports without calling Gemini")
    parser.add_argument("--start-at", help="Start with this case ID")
    parser.add_argument("--count", type=int, default=5, help="Maximum cases in this batch (default 5)")
    parser.add_argument("--interval", type=float, default=15, help="Minimum seconds between model calls (default 15)")
    parser.add_argument("--max-model-calls", type=int, default=12, help="Maximum model attempts in this batch (default 12)")
    parser.add_argument("--report", type=Path, help="Write a JSON report to a new file")
    args = parser.parse_args()
    cases = load_cases()

    if args.list:
        for case in cases:
            print(f"{case['id']} ({case['category']})")
        print(f"{len(cases)} cases: {dict(Counter(case['category'] for case in cases))}")
        return 0
    if args.summarize:
        try:
            reports = [json.loads(path.read_text(encoding="utf-8")) for path in args.summarize]
            rows = combined_rows(reports, suite_digest())
        except (OSError, ValueError, KeyError) as exc:
            parser.error(str(exc))
        print(f"{len(rows)}/{len(cases)} cases scored for {reports[0]['model']}")
        print_metrics(totals(rows))
        return 0

    if args.count < 1 or args.max_model_calls < 1 or not float("inf") > args.interval > 0:
        parser.error("count, interval, and max-model-calls must be positive and finite")
    start = 0
    if args.start_at:
        ids = [case["id"] for case in cases]
        if args.start_at not in ids:
            parser.error(f"Unknown case ID: {args.start_at}")
        start = ids.index(args.start_at)
    if args.report and (args.report.exists() or not args.report.parent.is_dir()):
        parser.error("--report must point to a new file in an existing directory")

    load_dotenv(CASES.parents[1] / ".env")
    if not os.getenv("GEMINI_API_KEY"):
        parser.error("Set GEMINI_API_KEY in ai-service/.env or the environment")

    selected = cases[start:start + args.count]
    budget = CallBudget(args.interval, args.max_model_calls)
    rows, stopped = run_cases(selected, budget)
    summary = totals(rows)
    next_index = start + len(rows)
    next_case = cases[next_index]["id"] if next_index < len(cases) else None
    report = {
        "model": os.getenv("GEMINI_GENERATION_MODEL", "gemini-3.6-flash"),
        "suite_sha256": suite_digest(),
        "recorded_at": datetime.now(timezone.utc).isoformat(),
        "model_attempts": budget.used,
        "metrics": summary,
        "cases": rows,
        "interruption": stopped,
        "next_case": next_case,
    }
    print_metrics(summary)
    if stopped:
        print(f"Stopped: {stopped['reason']}. Interrupted case was not scored.")
    if next_case:
        print(f"Next case: {next_case}")
    if args.report:
        with args.report.open("x", encoding="utf-8") as file:
            json.dump(report, file, indent=2, ensure_ascii=False)
            file.write("\n")
    if stopped:
        return 2
    return int(any(row["error"] for row in rows))


if __name__ == "__main__":
    raise SystemExit(main())
