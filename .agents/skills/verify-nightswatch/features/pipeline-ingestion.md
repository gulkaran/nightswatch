# Pipeline ingestion and providers

Nightswatch polls Greenhouse, Ashby, and Lever job boards, ingests individual board URLs through `POST /api/jobs/ingest-url`, filters postings deterministically against the candidate profile, reports installed subscription CLI providers via `GET /api/providers`, and exposes per-stage CLI commands (`pipe:providers`, `pipe:poll`, `pipe:ingest-url`, and `pipe:keywords`).

## Sub-features

- `pipe-providers` checks `PATH` for `codex`, `claude`, and `agy` via `GET /api/providers` and `pnpm run pipe:providers`.
- `pipe-first-sync` polls the active boards in the SQLite catalog with `pnpm run pipe:poll`, indexes postings and deterministic filter verdicts without creating applications on first sync, and sets `first_sync_completed = true`.
- `pipe-ingest-url` fetches a single Greenhouse, Ashby, or Lever URL via `POST /api/jobs/ingest-url`, runs deterministic filtering, persists the posting, application, and `discover` / `filter` trace steps, and emits `application.updated` over `/api/events`.
- `pipe-ingest-reject` rejects unsupported or malformed job URLs with HTTP `400`.

## How to get to it (user POV)

- Call `GET /api/providers` or `POST /api/jobs/ingest-url` against a running Nightswatch server.
- Run `pnpm run pipe:providers`, `pnpm run pipe:poll`, `pnpm run pipe:ingest-url -- <url>`, or `pnpm run pipe:keywords -- <applicationId>` with `NIGHTSWATCH_DATA_DIR` pointed at an isolated data directory.

## Driving it with control-nightswatch

Preconditions:

- Build the workspace with `pnpm run build`.
- Launch an isolated `onboarded` instance with `control-nightswatch.mjs launch --scenario onboarded --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0` with `ok: true` and `schemaVersion >= 11`.
- `$BASE_URL` holds the `baseUrl` value from `"$RUN_DIR/state.json"`.

- **Check provider health.** Query installed subscription CLIs. Run `curl -fsS "$BASE_URL/api/providers" | tee "$EVIDENCE_DIR/providers.json"`. The response returns HTTP `200` with `providers` entries for `codex`, `claude`, and `agy`.
- **Reject unsupported job URL.** Send a non-ATS URL to the ingest endpoint. Run `curl -sS -w "\n%{http_code}\n" -X POST -H "Content-Type: application/json" -d '{"url":"https://example.com/jobs/123"}' "$BASE_URL/api/jobs/ingest-url"`. The server returns HTTP `400` with an `Unsupported job URL` error.
- **Run a 3-board poll on first sync.** Pause every board except `board-greenhouse-stripe`, `board-ashby-linear`, and `board-lever-palantir` as described in [Board catalog](./board-catalog.md). Run `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data" pnpm -s run pipe:poll | tee "$EVIDENCE_DIR/poll.json"`. The JSON output reports `isFirstSync: true`, `boardsPolled: 3`, `createdApplicationIds: []`, and `boardErrors: []`.
- **Ingest a real job URL with live SSE capture.** Pick a supported Greenhouse, Ashby, or Lever URL (such as one discovered during the 3-board poll) and post it while probing `/api/events`. Run `node .agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs sse-probe --run-dir "$RUN_DIR" --max-events 2 --timeout-ms 10000 --trigger-cmd 'curl -fsS -X POST -H "Content-Type: application/json" -d "{\"url\":\"<JOB_URL>\"}" "$NIGHTSWATCH_BASE_URL/api/jobs/ingest-url"' > "$EVIDENCE_DIR/ingest-url-sse.json"`. The output reports `ok: true`, `trigger.exitCode: 0`, and an `application.updated` SSE frame.
- **Confirm SQLite persistence.** Read back the returned `detail.application.id` via `GET $BASE_URL/api/applications/<id>`. The response returns HTTP `200` with the ingested posting, `discover` and `filter` trace steps, and deterministic filter verdict.

## Gotchas

- Always pass `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data"` when running `pnpm run pipe:*` commands so they target the isolated verification database instead of `<repo>/data/nightswatch.sqlite`.
- `pipe:poll` and `POST /api/jobs/ingest-url` make live HTTPS requests to public Greenhouse, Ashby, and Lever APIs; in offline environments, verify them through Vitest mocks (`apps/server/src/ats/ats.test.ts` and `apps/server/src/pipeline/orchestrator.test.ts`) and report the live check as unreachable due to network prerequisite.
- Re-posting the same job URL returns HTTP `200` with `created: false` and the existing application detail instead of creating a duplicate row.
