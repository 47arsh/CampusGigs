# Gemini agent evaluation

The 30 versioned cases in `cases.jsonl` cover search, draft generation, missing details, policy questions, off-topic questions, and instructions embedded in untrusted task descriptions. The runner calls the configured **real Gemini** generation model through the same LangChain agent used by FastAPI. Task search uses a read-only loopback fixture, and the policy tool receives fixed documents from the repository's knowledge files. The run measures the model and its tool use with controlled data. It does not score Express, MongoDB, or Chroma retrieval quality.

From `ai-service/`, activate the project virtual environment and set `GEMINI_API_KEY` in `.env` or the shell. Set `GEMINI_GENERATION_MODEL` to the Gemini model you want to measure.

```bash
python -m evals.run --list
python -m evals.run --count 5 --report eval-batch-1.json
python -m evals.run --start-at draft-parcel --count 5 --report eval-batch-2.json
python -m evals.run --summarize eval-batch-1.json eval-batch-2.json
```

Use the runner's printed `Next case` to resume, especially after an interrupted batch. Each run is serial and defaults to five cases, a 15-second minimum interval between **model calls**, and a budget of 12 attempts. Check the actual limits for your Gemini project and model before running. Use `--interval` to slow down and `--max-model-calls` to reserve quota. Allow time for the provider quota to reset between batches. An HTTP `429` stops the batch without retrying. The script omits that interrupted case from the denominator and prints its ID so you can resume later. A budget interruption works the same way. Other runtime errors are recorded as misses.

## Scoring

- **Tool-choice accuracy** counts cases with an exact match against the expected ordered list of model tool calls, including an empty list when the model should answer directly. A duplicate, extra, or invalid call can cause a miss.
- **Field accuracy** counts passed checks divided by all declared checks for scored cases. The case file specifies equality, case-insensitive substring alternatives or exclusions, or equivalent timezone-aware timestamps. Missing paths fail, including negative checks. Fields are scored independently of tool-choice correctness.

Reports include integer counts, each scored case, chosen tools, checked fields, actual output, and the next case ID. Summary mode rejects overlapping cases and reports from different models or case-file versions. Keep the cases fixed when comparing models and include the number of cases scored when sharing results. The suite does not assign a live score until someone runs it against Gemini.
