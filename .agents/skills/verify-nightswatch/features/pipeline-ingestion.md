# Pipeline ingestion and providers

Nightswatch polls the ATS boards and company career sites in `SOURCE_REGISTRY`. You can ingest a posting through `POST /api/jobs/ingest-url`, inspect its filter verdict, and check provider availability through `GET /api/providers`.

## Sub-features

- `pipe-providers` checks `PATH` for `codex`, `claude`, and `agy` via `GET /api/providers` and `pnpm run pipe:providers`.
- `pipe-first-sync` polls the active boards in the SQLite catalog with `pnpm run pipe:poll`, indexes postings and deterministic filter verdicts without creating applications on first sync, and sets `first_sync_completed = true`.
- `pipe-auto-prepare-gate` creates applications on polls after first sync only while `settings.autoPrepare` is on. It also queues each one in `prepare_jobs` and reports it in `queuedPrepareIds`. A `pnpm run pipe:poll` run only writes the queue rows, and the server runs them on its next start. See [Prepare](./prepare.md) and [Auto Prepare and Auto Submit](./auto-prepare-submit.md).
- `pipe-company-poll` polls the twelve company boards (`board-amazon-amazon`, `board-google-google`, `board-apple-apple`, `board-ibm-ibm`, `board-uber-uber`, `board-meta-meta`, `board-microsoft-microsoft`, `board-netflix-netflix`, `board-tesla-tesla`, `board-bloomberg-bloomberg`, `board-intuit-intuit`, `board-ea-ea`), which the server seeds on boot, and polls each one at most every 2 hours.
- `pipe-ingest-url` fetches a single supported posting URL via `POST /api/jobs/ingest-url`, runs deterministic filtering, persists the posting, application, and `discover` / `filter` trace steps, and emits `application.updated` over `/api/events`.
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
- **Check a tenant board twice.** Start with the starter boards paused. Add a small board with `curl -fsS -H "Content-Type: application/json" -d '{"url":"https://jobs.gem.com/go-cadre"}' "$BASE_URL/api/boards"`. Run `curl -fsS -X POST "$BASE_URL/api/scan"` twice. For an unchanged listing, the second scan reports zero discoveries and counts the first scan's postings in `existingCount`. Confirm `lastSuccessAt` and `lastPostingCount` with `GET /api/boards?status=active`. Use `pnpm --filter @nightswatch/server exec vitest run src/ats/tenants` to check detail request counts, Workday facet splits and incomplete listings without fetching thousands of live jobs.
- **Poll the company boards.** Pause every ATS board with `PATCH $BASE_URL/api/boards/<id>` so only the twelve company boards stay active, then run `curl -sS --max-time 4000 -X POST "$BASE_URL/api/scan" | tee "$EVIDENCE_DIR/company-scan.json"`. It takes about 15 minutes because Apple fetches one detail per position on its first poll. The response reports `boardsPolled: 12` and `boardErrors: []`, and `GET $BASE_URL/api/boards?status=active` shows a `lastSuccessAt` and a `lastPostingCount` in the hundreds or thousands for each company board. Run the scan again at once. It reports `boardsPolled: 0`, because company boards wait 2 hours between polls.
- **Ingest a real job URL with live SSE capture.** Pick a supported posting URL (such as one discovered during the 3-board poll or the company poll; company URLs work with or without their slug or query string) and post it while probing `/api/events`. Run `node .agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs sse-probe --run-dir "$RUN_DIR" --max-events 2 --timeout-ms 10000 --trigger-cmd 'curl -fsS -X POST -H "Content-Type: application/json" -d "{\"url\":\"<JOB_URL>\"}" "$NIGHTSWATCH_BASE_URL/api/jobs/ingest-url"' > "$EVIDENCE_DIR/ingest-url-sse.json"`. The output reports `ok: true`, `trigger.exitCode: 0`, and an `application.updated` SSE frame.
- **Check enterprise URLs.** Ingest a live Workday URL with an `en-US` prefix, an Oracle Candidate Experience URL, or a SmartRecruiters OneClick publication UUID URL (`https://jobs.smartrecruiters.com/oneclick-ui/company/<company>/publication/<uuid>`). SmartRecruiters OneClick ingestion resolves the publication UUID to the canonical numeric `externalId` and posting URL so re-ingesting either form returns HTTP `200` with `created: false`. Add the same URL with `POST /api/boards`. Check that `board.boardToken` contains only the host and site. Use `encodeURIComponent(board.id)` in the PATCH path to pause the board before scanning. A first scan of a large tenant can request thousands of details.
- **Confirm SQLite persistence.** Read back the returned `detail.application.id` via `GET $BASE_URL/api/applications/<id>`. The response returns HTTP `200` with the ingested posting, `discover` and `filter` trace steps, and deterministic filter verdict.

## Gotchas

- Always pass `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data"` when running `pnpm run pipe:*` commands so they target the isolated verification database instead of `<repo>/data/nightswatch.sqlite`.
- Company boards poll at most every 2 hours, so a second scan within that window skips them. Verify repeat-poll diff-hydration through the adapter tests (`apps/server/src/ats/companies/*.test.ts`) instead of a second live scan.
- `pipe:poll` and `POST /api/jobs/ingest-url` make live HTTPS requests to public ATS APIs and company career sites; in offline environments, verify them through Vitest mocks (`apps/server/src/ats/ats.test.ts` and `apps/server/src/pipeline/orchestrator.test.ts`) and report the live check as unreachable due to network prerequisite.
- Re-posting the same job URL returns HTTP `200` with `created: false` and the existing application detail instead of creating a duplicate row.
