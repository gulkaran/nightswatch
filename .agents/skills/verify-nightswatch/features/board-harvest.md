# Common Crawl board harvest

A harvest grows the board catalog with live multi-tenant ATS boards that Common Crawl's URL index has seen. Nightswatch probes each new board against its public listing and inserts only boards with at least one North America posting, as `discoverySource: "common_crawl"`. A harvest skips every board already in the catalog in any status, so it never duplicates a board or reactivates a retired one. You start a harvest from **Automation > Connections** or from `pnpm run boards:harvest`.

## Sub-features

- `harvest-settings` starts a background harvest of every source with `POST /api/boards/harvest` (HTTP `202` with `run.status: "running"`, or `409` while a harvest runs), and the **Harvest boards** button in **Automation > Connections**.
- `harvest-progress` reports the latest run in `GET /api/boards/summary` `latestHarvest`. Its `reports` gain one entry per finished source, and inserted boards appear in the counts as each probe confirms them.
- `harvest-cli` runs `pnpm run boards:harvest -- [<source> ...] [--apply] [--limit <n>]`. Without `--apply` it writes no boards. It prints each kept board to stderr and the finished run as JSON to stdout, and exits `1` when the run fails.
- `harvest-idempotent` makes a second harvest count earlier boards in `knownCount`, insert none of them, and leave a retired harvested board retired.
- `harvest-fault-tolerance` skips a Common Crawl page or snapshot that fails after retries, lists it in the source report's `crawlFailures`, and fails a source only when every snapshot fails.
- `harvest-first-poll` indexes a harvested board's open postings on its first successful scan without creating applications.

## How to get to it (user POV)

- Open **Automation > Connections** from the sidebar, and click **Harvest boards** in the **Job boards** section. The status line under the counts table shows `Harvesting`, then `Last harvest ...: <n> boards added from <m> candidates, <p> probed.`
- Call `POST $BASE_URL/api/boards/harvest` with an optional `{"sources": ["ashby"]}` body, then poll `GET $BASE_URL/api/boards/summary`.
- Run `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data" pnpm -s run boards:harvest -- <source> [--apply] [--limit <n>]`.

## Driving it with control-nightswatch

Preconditions:

- Build the workspace with `pnpm run build`.
- Launch an isolated `onboarded` instance and run `doctor`. It exits `0` with `schemaVersion >= 12`.
- `$BASE_URL` holds the `baseUrl` value from `"$RUN_DIR/state.json"`.
- The host can reach `https://index.commoncrawl.org` and the public endpoints of the selected ATS.

- **Dry-run a capped CLI harvest.** Run `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data" pnpm -s run boards:harvest -- ashby --limit 40 > "$EVIDENCE_DIR/dry.json" 2> "$EVIDENCE_DIR/dry.log"`. It exits `0`. `dry.json` has `status: "succeeded"`, `dryRun: true`, and a report with `candidateCount` in the thousands, `knownCount: 8`, `probedCount: 40`, and `insertedCount: 0`. `dry.log` has one `+ ashby/<token> (<company>): <n> of <m> postings in North America` line per kept board. `GET /api/boards/summary` still reports `active: 8` for `ashby`.
- **Check a new ATS with a capped harvest.** Run `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data" pnpm -s run boards:harvest -- gem --apply --limit 8 > "$EVIDENCE_DIR/gem.json"`. Compare `reports[0].insertedCount` with the increase in active Gem boards in `GET /api/boards/summary`. Use `GET /api/boards?status=active` to check that new rows have `discoverySource: "common_crawl"`. The limit applies to probes after the index sweep. A sample can yield zero eligible boards.
- **Start a Settings harvest.** Run `curl -sS -X POST -H "Content-Type: application/json" -d '{"sources":["ashby"]}' "$BASE_URL/api/boards/harvest"`. The response is HTTP `202` with `run.trigger: "settings"` and `run.status: "running"`. Repeat it at once and expect HTTP `409`. The server log has `boards.harvest` lines with the run's progress.
- **Wait for it to finish.** Poll `GET /api/boards/summary` every 15 seconds until `latestHarvest.status` is not `running`. A full Ashby harvest took 33 minutes on 2026-12-10: 2,128 candidates, 2,120 probed, 1,753 live, and 1,515 inserted. The `ashby` `active` count rose by `insertedCount`. In a browser, the **Job boards** status line reads `Last harvest ...` with the same numbers.
- **Prove a second harvest is idempotent.** Retire one harvested board with `curl -fsS -X PATCH -H "Content-Type: application/json" -d '{"status":"retired"}' "$BASE_URL/api/boards/board-ashby-1x"`. Run `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data" pnpm -s run boards:harvest -- ashby --apply > "$EVIDENCE_DIR/rerun.json"`. Its report counts every first-run board that this sweep saw in `knownCount` and probes only the rest. Run `sqlite3 "$RUN_DIR/data/nightswatch.sqlite" "select status from boards where id='board-ashby-1x'; select count(*), count(distinct source||lower(board_token)) from boards"`. The first line is `retired`, and the two counts are equal. On 2026-12-10 the rerun reported `knownCount: 1398`, probed 1,138, and inserted 421 boards that the first sweep had lost to failed Common Crawl pages.
- **Confirm the first scan indexes harvested boards.** Run `curl -fsS -X POST "$BASE_URL/api/scan" | tee "$EVIDENCE_DIR/scan.json"`. `boardsPolled` equals the active board count, and `createdApplicationIds` holds no application for a `common_crawl` board.

## Gotchas

- Common Crawl's index answers HTTP `504` after about 10 seconds when it is overloaded, often for minutes. Each request retries after 3, 10, 30, and 60 seconds, so the sweep alone can take 10 minutes, and the next phase starts only when it ends. Some pages still fail after every retry. They appear in `crawlFailures`, and that is expected, not a failure of the check.
- Probes start at most about 4 per second per source, and every kept Ashby or Lever board costs a second request for its storefront title. Budget 20 to 40 minutes for a full source.
- The candidate count changes between runs, because a page that fails in both sweep rounds drops its tokens and Common Crawl publishes new snapshots monthly. A rerun can therefore insert boards. Judge idempotency by duplicate counts and retired status, not by `insertedCount: 0`.
- The `onboarded` scenario has `firstSyncCompleted: false`, so its first scan indexes every board regardless of `discoverySource`. To prove the harvested-board rule on its own, run `harvest-first-poll` after a scan has completed the first sync, or rely on `apps/server/src/pipeline/orchestrator.test.ts`.
- A `settings` run that is still `running` when the server stops is marked `failed` with `Interrupted before it finished` at the next start. `Ctrl-C` on a CLI run marks it failed the same way.
