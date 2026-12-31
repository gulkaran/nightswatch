# Evaluations

Evaluations at `/agents/evaluations` lets you build stage-specific test datasets (`extract_keywords`, `tailor_resume`, `draft_answers`), run deterministic benchmark suites, compare models side-by-side in the Blind Arena, and inspect the model leaderboard.

## Sub-features

- `eval-dashboard` returns workspace grade, stage report cards, datasets, recent runs, recent comparisons, and leaderboard rows from `GET /api/evals/dashboard`.
- `eval-datasets` creates, inspects, and deletes evaluation datasets through `POST /api/evals/datasets`, `GET /api/evals/datasets/<id>`, and `DELETE /api/evals/datasets/<id>`, emitting `eval.updated`.
- `eval-runs` executes a dataset matrix through `POST /api/evals/datasets/<id>/run` and inspects results at `GET /api/evals/runs/<id>` (and CLI `pnpm run eval -- --stage ... --dry-run`).
- `eval-arena` creates blind side-by-side comparisons (`POST /api/evals/comparisons`), records votes (`vote`), reveals models (`reveal`), and applies winning prompts or outputs (`apply`).

## How to get to it (user POV)

- Click **Evaluations** under **Agents** in the sidebar or open `/agents/evaluations`.
- On any application canvas, click **Compare models** in **Application context** to open `/agents/evaluations?compareAppId=<id>&stage=<stage>`.

## Driving it with control-nightswatch

Preconditions:

- Build and launch an isolated `manual-review` instance. Run `doctor` and set `BASE_URL` as described in [the skill](../SKILL.md).

- **Read dashboard baseline.** Run `curl -fsS "$BASE_URL/api/evals/dashboard" | tee "$EVIDENCE_DIR/evals-dashboard.json"` and confirm HTTP `200` with `workspace`, `stageCards`, `datasets`, `recentRuns`, `recentComparisons`, and `leaderboard`.
- **Create, read, and delete a dataset with SSE.** Create a dataset for `extract_keywords` with one seeded application (`app-ramp-senior-fe`) via `POST /api/evals/datasets` inside `sse-probe`, confirm `eval.updated` (`entity: "dataset"`), read back `GET /api/evals/datasets/<id>` to confirm SQLite persistence, then delete it with `DELETE /api/evals/datasets/<id>` and confirm HTTP `404` on re-read.

```bash
C=.agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs
node "$C" sse-probe --run-dir "$RUN_DIR" --trigger-cmd \
  'curl -fsS -X POST --json "{\"name\":\"Smoke Dataset\",\"stage\":\"extract_keywords\",\"applicationIds\":[\"app-ramp-senior-fe\"]}" "$NIGHTSWATCH_BASE_URL/api/evals/datasets"' \
  >"$EVIDENCE_DIR/evals-create.json"
```

- **Verify web UI.** Open `$BASE_URL/agents/evaluations` in Chrome and assert heading **Evaluations**, buttons **Compare models** and **New dataset**, and tablist **Evaluation views** (**Evaluation runs**, **Blind Arena**, **Model leaderboard**).

## Gotchas

- Running a live evaluation matrix (`POST /api/evals/datasets/<id>/run`) or comparison invokes configured CLI providers and spends model quota unless launched under `provider-probe.sh` doubles. Use dataset CRUD and `--dry-run` CLI checks when verifying without model spend.
