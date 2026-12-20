# Board catalog and board health

Nightswatch polls only the boards stored in the SQLite `boards` table. You can list, add, pause, resume, and retire boards over HTTP, and the next `POST /api/scan` follows the change. A failing board enters a cooldown chosen by `lastFailureKind`. A missing board (`gone`, HTTP `404` or `410`) cools down for 24 hours at once. A `429` (`rate_limited`) cools down for its `Retry-After` delay. Timeouts and `5xx` (`transient`) cool down for 15 minutes from the third failure in a row, doubling up to 24 hours. Scans skip a board until its cooldown expires. Mission Control shows skipped boards as a `<n> cooling down` badge in the scan summary.

## Sub-features

- `boards-starter` boots with 27 curated ATS boards, twelve company boards and the checked-in snapshot.
- `boards-manage` lists boards with `GET /api/boards`, filtered by `q`, `status`, and `limit` with the match count in `total`. It adds a `manual` board with `POST /api/boards` from a source and token or from a board or job `url` (HTTP `201`, `409` for a case-insensitive duplicate, `400` for an unknown source or unsupported URL, or `404` when `company` is omitted and the live board does not exist). It sets `status` with `PATCH /api/boards/<id>` (HTTP `404` for an unknown ID).
- `boards-summary` reports per-source `active`, `coolingDown`, `paused`, and `retired` counts and the latest harvest run with `GET /api/boards/summary`.
- `boards-settings` shows the same counts in **Automation > Connections > Job boards**, adds a board by URL or token, searches the catalog, and pauses, resumes, retires, or restores a board from its row.
- `boards-scope` makes `POST /api/scan` and `pnpm run pipe:poll` poll only `active` boards that are not cooling down. `boardsPolled` reports the count.
- `boards-health` stamps `lastSuccessAt`, `lastYieldAt`, and `lastPostingCount` on success. On failure it increments `consecutiveFailures` and records `lastError` and `lastFailureKind`, then sets `cooldownUntil` from the failure kind.
- `boards-linkage` stores the polling board's ID in `job_postings.board_id`, exposed as `jobPosting.boardId` in `GET /api/applications/<id>`. `POST /api/jobs/ingest-url` sets it when the URL's board is in the catalog and leaves it null otherwise.
- `boards-seen` re-scans an unchanged board without new postings, applications, or keyword extraction. `existingCount` equals the number of stored postings the boards listed.

## How to get to it (user POV)

- Call `GET /api/boards`, `POST /api/boards`, `PATCH /api/boards/<id>`, and `POST /api/scan` against a running instance.
- Click **Scan now** on Mission Control (`/`) and read the scan summary.
- Open **Automation > Connections** from the sidebar, and use the **Job boards** section. The counts table is labeled `Board counts by source`, the search box `Search boards`, the add field `Add a board`, and each row action `<Action> <Company>`, such as `Pause GitLab`.

## Driving it with control-nightswatch

Preconditions:

- Build the workspace with `pnpm run build`.
- For a scoped scan, launch with the daemon already paused using `control-nightswatch.mjs launch --scenario ready-to-submit --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0` with `ok: true` and `schemaVersion >= 12`.
- `$BASE_URL` holds the `baseUrl` value from `"$RUN_DIR/state.json"`.
- The host can reach the public Greenhouse, Ashby, and Lever APIs.

- **List the starter catalog.** Run `curl -fsS "$BASE_URL/api/boards" | tee "$EVIDENCE_DIR/boards-initial.json"`. Check that the response includes the curated and snapshot boards, all `status: "active"` and `discoverySource: "seed"`.
- **Narrow the catalog to 3 boards.** Pause every board except `board-greenhouse-stripe`, `board-ashby-linear`, and `board-lever-palantir`. Run `for id in $(node -e 'for (const b of JSON.parse(require("fs").readFileSync(process.argv[1])).boards) if (!["stripe","linear","palantir"].includes(b.boardToken)) console.log(encodeURIComponent(b.id))' "$EVIDENCE_DIR/boards-initial.json"); do curl -fsS -o /dev/null -w "%{http_code} " -X PATCH -H "Content-Type: application/json" -d '{"status":"paused"}' "$BASE_URL/api/boards/$id"; done`. Each request prints `200`.
- **Scan the active boards.** Run `curl -fsS -X POST "$BASE_URL/api/scan" | tee "$EVIDENCE_DIR/scan-1.json"`. The response has `boardsPolled: 3`, `boardsCoolingDown: 0`, and `boardErrors: []`. A second `GET /api/boards` shows `consecutiveFailures: 0` and non-null `lastSuccessAt` and `lastPostingCount` on the 3 active boards.
- **Re-scan unchanged boards.** Run `curl -fsS -X POST "$BASE_URL/api/scan" | tee "$EVIDENCE_DIR/scan-2.json"`. The response has `discoveredCount: 0`, `createdApplicationIds: []`, and `existingCount` equal to `discoveredCount` from the first scan, unless the live boards changed in between.
- **Add a missing board and confirm it cools down at once.** Run `curl -fsS -X POST -H "Content-Type: application/json" -d '{"source":"greenhouse","boardToken":"nightswatch-verify-missing-board","company":"Missing Board"}' "$BASE_URL/api/boards"` (HTTP `201`, `discoverySource: "manual"`). Repeat the same request with `"boardToken":"NIGHTSWATCH-VERIFY-MISSING-BOARD"` and expect HTTP `409`. Run `POST /api/scan` once. The response lists one `boardErrors` entry with `failureKind: "gone"` and `HTTP 404`. `GET /api/boards` then shows the board with `consecutiveFailures: 1`, `lastFailureKind: "gone"`, and `cooldownUntil` 24 hours after `lastPolledAt`.
- **Confirm the cooldown skip.** Run `POST /api/scan` again. The response has `boardsPolled: 3`, `boardsCoolingDown: 1`, and `boardErrors: []`. In a browser, click **Scan now** on `/` and confirm the scan summary shows the `1 cooling down` badge.
- **Confirm board linkage.** Run `sqlite3 "$RUN_DIR/data/nightswatch.sqlite" "select board_id, count(*) from job_postings group by board_id"`. Every posting from the scans has the ID of one of the 3 active boards. Ingest `https://boards.greenhouse.io/stripe/jobs/<id>` with an ID from a live Stripe posting and confirm the response has `detail.jobPosting.boardId: "board-greenhouse-stripe"`.
- **Retire the board.** Run `curl -fsS -X PATCH -H "Content-Type: application/json" -d '{"status":"retired"}' "$BASE_URL/api/boards/board-greenhouse-nightswatch-verify-missing-board"`. The next scan reports `boardsCoolingDown: 0`.
- **Confirm statuses survive a fresh database open.** Run `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data" pnpm -s run pipe:poll`. The CLI opens the database, which re-runs the starter bootstrap, and reports `boardsPolled: 3`. `GET /api/boards/summary` reports `active: 1` for each of `greenhouse`, `ashby`, and `lever`.
- **Add a board by URL from Settings.** Open **Automation > Connections**, type `https://job-boards.greenhouse.io/gitlab/jobs/123` into **Add a board**, and press Enter. The field clears, and typing `gitlab` into **Search boards** shows one row, `GitLab`, with `Greenhouse · gitlab · Not polled yet`. Click **Pause GitLab**. The row shows a `Paused` badge, and the counts table shows `1` under **Paused** for Greenhouse. `curl -fsS "$BASE_URL/api/boards?q=gitlab"` confirms `status: "paused"` and `discoverySource: "manual"`.

## Gotchas

- Cooldown expiry and the reset on the next success take 15 minutes to 24 hours live. Transient and rate-limited failures cannot be forced against the public APIs. `apps/server/src/pipeline/orchestrator.test.ts` and `apps/server/src/boards/health.test.ts` cover them. Report the live expiry check as not driven, with the reason.
- `boardsCoolingDown` counts boards skipped at the start of the scan, so the scan that starts a cooldown still reports `0`.
- Seed scenarios replace the whole `boards` table. `active-autopilot` pauses `board-lever-zoox` and gives `board-greenhouse-discord` 2 transient failures, so one more transient failure starts a 15 minute cooldown.
- Board IDs are `board-<source>-<lowercased token>`. URL-encode the entire board ID for a PATCH, including any slashes in a Workday or Oracle token. Unknown sources return HTTP `400`.
