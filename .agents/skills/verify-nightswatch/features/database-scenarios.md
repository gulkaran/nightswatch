# Database scenarios and search

Nightswatch stores all runtime state in SQLite managed through Drizzle migrations, exposes six deterministic seed scenarios, supports file checkpoints for save and restore, and indexes candidate knowledge documents with SQLite FTS5.

## Sub-features

- `db-scenarios` resets SQLite through Drizzle migrations and loads `fresh`, `onboarded`, `active-autopilot`, `manual-review`, `ready-to-submit`, or `generic-apply`.
- `db-fts5` queries `knowledge_docs_fts` through `GET /api/knowledge/search?q=<query>&limit=<n>` with prefix matching and BM25 ranking.
- `db-checkpoints` snapshots (via read-only `VACUUM INTO` so live WAL writes do not restart the copy), lists, and restores an isolated SQLite database with `pnpm run db:checkpoint`.
- `db-storage-compaction` initializes new file databases at 16 KB `page_size`, compacts legacy 4 KB or high-freelist databases once on startup, prunes descriptions and verbose non-experience filter reasons for unworked baselined-skipped postings (`0037`), and lazy-hydrates missing descriptions from the ATS on open, prepare, or tailor.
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

- **Upgrade answered fields (separate run).** Create an isolated pre-0027 seed with the last revision before the migration. Run from the current repository root.
  ```bash
  OLD_ROOT="$(mktemp -d)"
  OLD_DATA="$OLD_ROOT/data"
  git archive d3d8b76e | tar -xf - -C "$OLD_ROOT"
  pnpm --dir "$OLD_ROOT" install --frozen-lockfile
  pnpm --dir "$OLD_ROOT" --filter @nightswatch/shared run build
  NIGHTSWATCH_DATA_DIR="$OLD_DATA" pnpm --dir "$OLD_ROOT" run db:seed -- manual-review
  ```
  - With the seed process finished and the file closed, save the rows from `sqlite3 -readonly "file:$OLD_DATA/nightswatch.sqlite?immutable=1" "SELECT application_id,field_key,value_json,origin FROM application_fields WHERE status='needs_review' ORDER BY 1,2"` and require a nonempty result. Launch the current build with `--from-db "$OLD_DATA/nightswatch.sqlite"` and run doctor. Expect schema version at least 28.
  - On the **copy**, run `sqlite3 -readonly "$RUN_DIR/data/nightswatch.sqlite" "SELECT count(*) FROM application_fields WHERE status='needs_review'; SELECT count(*) FROM pragma_table_info('chat_messages') WHERE name='field_key'; PRAGMA foreign_key_check;"`. Expect `0`, `1` and no violations. Re-read each affected application through `GET /api/applications/<id>` and verify the same keys, values and origins with status `ready`.
  - Open Mission Control and `/apps/app-ramp-senior-fe/answers`. Verify populated rows and the saved essay, with no old review badges or page exceptions. Record all console errors. A missing Acme logo can produce a 404 on both revisions. Compare with the base and check the [ready-to-submit Answers flow](extension-api.md) for a clean console. Stop the copy and remove the temporary archive and seed. Use [per-question revisions](extension-api.md) to exercise new field-scoped writes on a fresh seed.
- **Query FTS5 knowledge search.** Search for indexed terms from the seeded candidate documents. Run `curl -fsS "$BASE_URL/api/knowledge/search?q=OpenTelemetry"`. The response returns HTTP `200` with `results` containing `doc-story-latency` (`Checkout Latency and Observability Overhaul`). Run `curl -fsS "$BASE_URL/api/knowledge/search?q=SQLite"` and confirm `doc-base-resume` and `doc-portfolio-systems` return.
- **Filter applications by bucket and query.** List needs-input items matching `Notion`. Run `curl -fsS "$BASE_URL/api/applications?bucket=needs_input&q=Notion"`. The response returns an array containing `app-notion-staff-pe`.
- **Save and list a checkpoint.** Snapshot the isolated database without touching the repo `data/` folder. Run `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data" pnpm run db:checkpoint -- save baseline` and `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data" pnpm run db:checkpoint -- list`. Both commands exit `0` and list `baseline`. Also verify `sqlite3 -readonly "$RUN_DIR/data/nightswatch.sqlite" "PRAGMA page_size; PRAGMA journal_mode; PRAGMA foreign_key_check;"` returns `16384`, `wal`, and zero rows.
- **Restore a checkpoint cleanly.** Stop the running server first with `control-nightswatch.mjs stop` only if you want to wipe `$RUN_DIR`, or stop the server process before calling `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data" pnpm run db:checkpoint -- restore baseline` so SQLite does not hold an open WAL handle during file replacement.
- **Verify token auth mode.** Launch a separate instance with `--auth-mode token --token verify-secret-token`. Run `curl -sS -o /dev/null -w "%{http_code}\n" "$BASE_URL/api/mission-control"` (expect `401`), then run `curl -sS -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer verify-secret-token" "$BASE_URL/api/mission-control"` (expect `200`), and confirm `GET /api/health` still returns `200` without credentials.

## Gotchas

- Always pass `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data"` when running `db:seed` or `db:checkpoint` manually. Omitting it targets `<repo>/data/nightswatch.sqlite`.
- `active-autopilot` seeds Auto Prepare and Auto Submit on, `manual-review` seeds only Auto Prepare on, and `fresh`, `onboarded`, and `ready-to-submit` leave both off.
- `generic-apply` pauses the daemon with automation off and seeds the [Atlas application](./extension.md#generic-application-fixture).
- `ready-to-submit` pauses the daemon and seeds four prepared applications at `review_before_submit` on saved real postings, one per automatic board: `app-discord-data-eng` (Greenhouse), `app-openai-research-eng` (Ashby), and `app-huggingface-oss-mle` (Workable) with a ready answer for every field, and `app-palantir-abp` (Lever) with no fields until page capture. Its profile has phone `+1 415 555 0134`. It pairs with `scripts/ats-fixture-server.mjs`. See `./submit-runner.md`.
- Seeds hold typed `application_fields` rows and no `prepare_jobs` rows, so no scenario starts model work on launch. In `manual-review`, `app-ramp-senior-fe` has an unresolved required `ramp-senior-fe-salary` field and reason `unresolved_fields`, `app-notion-staff-pe` has reason `review_before_submit`, and the Workday application `app-acme-senior-swe` starts with no fields and has reason `extension_required`. `app-vercel-design-eng` holds submitted fields whose `submittedValue` equals the answer.
- Seeded postings carry the external id their URL holds (Ramp `6210`, Notion `8821` to `8824`, and the Workday job path for Acme), so `POST /api/extension/match` finds them from a tab URL. `db:seed` writes a one-page PDF to every seeded tailored resume's `pdfPath` under the data directory and reports the count as `resumePdfs`.
- `manual-review` seeds `job-notion-editor-swe` and `job-notion-ai-pe` as findings with no application, and `job-notion-design-eng` with `dismissed_at` set, so it stays out of `findings`.
- `fresh` seeds zero `knowledge_docs`, so `/api/knowledge/search?q=TypeScript` returns `{"results":[]}`. Use `onboarded`, `active-autopilot`, or `manual-review` to verify FTS5 search hits.
- `restoreCheckpoint` deletes `-wal` and `-shm` sidecar files before replacing `nightswatch.sqlite`. Do not restore a checkpoint while a Nightswatch server holds that database open.
- `GET /api/applications?bucket=<invalid>` returns HTTP `400`. Valid buckets are `needs_input`, `working`, `submitted`, `active`, `filtered`, and `closed`.
