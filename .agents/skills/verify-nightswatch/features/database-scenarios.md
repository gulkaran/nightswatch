# Database scenarios and search

Nightswatch stores all runtime state in SQLite managed through Drizzle migrations, exposes five deterministic seed scenarios, supports file checkpoints for save and restore, and indexes candidate knowledge documents with SQLite FTS5.

## Sub-features

- `db-scenarios` resets SQLite through Drizzle migrations and loads `fresh`, `onboarded`, `active-autopilot`, `manual-review`, or `ready-to-submit`.
- `db-fts5` queries `knowledge_docs_fts` through `GET /api/knowledge/search?q=<query>&limit=<n>` with prefix matching and BM25 ranking.
- `db-checkpoints` snapshots, lists, and restores an isolated SQLite database with `pnpm run db:checkpoint`.
- `db-auth-token` protects all `/api/*` endpoints except `/api/health` and `/api/auth/login` when launched with `--auth-mode token`.

## How to get to it (user POV)

- Run `pnpm run db:seed -- <scenario>` with `NIGHTSWATCH_DATA_DIR` set to an isolated directory, or pass `--scenario <scenario>` to `control-nightswatch.mjs launch`.
- Run `pnpm run db:checkpoint -- save <name>`, `list`, and `restore <name>` with `NIGHTSWATCH_DATA_DIR` pointed at the instance data directory.
- Query `GET /api/knowledge/search?q=<query>` or `GET /api/applications?bucket=<bucket>&q=<query>` against a running instance.

## Driving it with control-nightswatch

Preconditions:

- Build the workspace with `pnpm run build`.
- Launch an isolated `manual-review` instance with `control-nightswatch.mjs launch --scenario manual-review --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0` with `ok: true` and `schemaVersion >= 2`.
- `$BASE_URL` holds the `baseUrl` value from `"$RUN_DIR/state.json"`.

- **Query FTS5 knowledge search.** Search for indexed terms from the seeded candidate documents. Run `curl -fsS "$BASE_URL/api/knowledge/search?q=OpenTelemetry"`. The response returns HTTP `200` with `results` containing `doc-story-latency` (`Checkout Latency and Observability Overhaul`). Run `curl -fsS "$BASE_URL/api/knowledge/search?q=SQLite"` and confirm `doc-base-resume` and `doc-portfolio-systems` return.
- **Filter applications by bucket and query.** List needs-input items matching `Notion`. Run `curl -fsS "$BASE_URL/api/applications?bucket=needs_input&q=Notion"`. The response returns an array containing `app-notion-staff-pe`.
- **Save and list a checkpoint.** Snapshot the isolated database without touching the repo `data/` folder. Run `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data" pnpm run db:checkpoint -- save baseline` and `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data" pnpm run db:checkpoint -- list`. Both commands exit `0` and list `baseline`.
- **Restore a checkpoint cleanly.** Stop the running server first with `control-nightswatch.mjs stop` only if you want to wipe `$RUN_DIR`, or stop the server process before calling `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data" pnpm run db:checkpoint -- restore baseline` so SQLite does not hold an open WAL handle during file replacement.
- **Verify token auth mode.** Launch a separate instance with `--auth-mode token --token verify-secret-token`. Run `curl -sS -o /dev/null -w "%{http_code}\n" "$BASE_URL/api/mission-control"` (expect `401`), then run `curl -sS -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer verify-secret-token" "$BASE_URL/api/mission-control"` (expect `200`), and confirm `GET /api/health` still returns `200` without credentials.

## Gotchas

- Always pass `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data"` when running `db:seed` or `db:checkpoint` manually. Omitting it targets `<repo>/data/nightswatch.sqlite`.
- `active-autopilot` seeds Auto Prepare and Auto Submit on, `manual-review` seeds only Auto Prepare on, and `fresh`, `onboarded`, and `ready-to-submit` leave both off.
- `ready-to-submit` pauses the daemon and seeds four prepared applications at `review_before_submit` on saved real postings, one per automatic board: `app-discord-data-eng` (Greenhouse), `app-openai-research-eng` (Ashby), and `app-huggingface-oss-mle` (Workable) with a ready answer for every field, and `app-palantir-abp` (Lever) with only the standard profile fields. Its profile has phone `+1 415 555 0134`. It pairs with `scripts/ats-fixture-server.mjs`. See `./submit-runner.md`.
- Seeds hold typed `application_fields` rows and no `prepare_jobs` rows, so no scenario starts model work on launch. In `manual-review`, `app-ramp-senior-fe` has an unresolved required `ramp-senior-fe-salary` field and reason `unresolved_fields`, `app-notion-staff-pe` has reason `review_before_submit`, and the Workday application `app-acme-senior-swe` holds only the standard profile fields and has reason `extension_required`. `app-vercel-design-eng` holds submitted fields whose `submittedValue` equals the answer.
- Seeded postings carry the external id their URL holds (Ramp `6210`, Notion `8821` to `8824`, and the Workday job path for Acme), so `POST /api/extension/match` finds them from a tab URL. `db:seed` writes a one-page PDF to every seeded tailored resume's `pdfPath` under the data directory and reports the count as `resumePdfs`.
- `manual-review` seeds `job-notion-editor-swe` and `job-notion-ai-pe` as findings with no application, and `job-notion-design-eng` with `dismissed_at` set, so it stays out of `findings`.
- `fresh` seeds zero `knowledge_docs`, so `/api/knowledge/search?q=TypeScript` returns `{"results":[]}`. Use `onboarded`, `active-autopilot`, or `manual-review` to verify FTS5 search hits.
- `restoreCheckpoint` deletes `-wal` and `-shm` sidecar files before replacing `nightswatch.sqlite`. Do not restore a checkpoint while a Nightswatch server holds that database open.
- `GET /api/applications?bucket=<invalid>` returns HTTP `400`. Valid buckets are `needs_input`, `working`, `submitted`, `active`, `filtered`, and `closed`.
