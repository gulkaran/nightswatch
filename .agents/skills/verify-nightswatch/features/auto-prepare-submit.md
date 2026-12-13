# Auto Prepare and Auto Submit

**Settings > General** holds two independent switches in the **Applications** section. **Auto Prepare** lets polls queue every new filter-passing posting for preparation, which spends LLM usage, so turning it on first opens a warning dialog. **Auto Submit** lets prepared applications on automatic boards submit with no user action: when Prepare finishes with every answer ready, the Submit Runner takes the application from **Working**. Both default to off and persist in the `app_settings` table.

## Sub-features

- `auto-settings-api` reads `settings.autoPrepare` and `settings.autoSubmit` from `GET /api/settings` and updates either one through `PATCH /api/settings`.
- `auto-prepare-warning` opens the **Turn on Auto Prepare?** alert dialog when the **Auto Prepare** switch turns on. **Turn on Auto Prepare** saves it. **Cancel**, `Escape`, and a backdrop click leave it off and keep Settings open. Turning it off shows no dialog.
- `auto-submit-toggle` turns **Auto Submit** on or off with no dialog, independent of **Auto Prepare**.
- `auto-submit-handoff` queues a Submit Runner run with trigger `auto` when Prepare ends on an automatic board with Auto Submit on and no answer that needs review. With Auto Submit off, or with an answer to review, the application waits in Needs Your Input with reason `review_before_submit`. See [Submit Runner](./submit-runner.md).
- `auto-prepare-gate` makes a poll after first sync create applications and queue them for Prepare only while Auto Prepare is on. `POST /api/scan` reports them in `queuedPrepareIds`. With it off, new postings wait in **Recent Findings**, `queuedPrepareIds` is empty, and no model runs.

## How to get to it (user POV)

- Click the **Settings** button in the sidebar dock. **General** opens first.
- Call `GET /api/settings` or `PATCH /api/settings` against a running Nightswatch server.

## Driving it with control-nightswatch

Preconditions:

- Build the workspace with `pnpm run build`.
- Launch an isolated `onboarded` instance with `control-nightswatch.mjs launch --scenario onboarded --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0` with `ok: true` and `schemaVersion >= 17`.
- `$BASE_URL` holds the `baseUrl` value from `"$RUN_DIR/state.json"`.

- **Read the defaults.** Run `curl -fsS "$BASE_URL/api/settings"`. `settings.autoPrepare` and `settings.autoSubmit` are both `false`.
- **Save each switch over HTTP.** Run `curl -fsS -X PATCH -H "Content-Type: application/json" -d '{"autoSubmit":true}' "$BASE_URL/api/settings"`. The response has `autoPrepare: false` and `autoSubmit: true`. Repeat with `{"autoPrepare":true}` and expect both `true`. `{"autoPrepare":"yes"}` returns HTTP `400`.
- **Confirm SQLite persistence.** Run `sqlite3 "$RUN_DIR/data/nightswatch.sqlite" "select auto_prepare, auto_submit from app_settings"`. It prints `1|1` after the two patches.
- **Drive the warning dialog.** Reset both switches to `false` over HTTP, open `$BASE_URL/`, click **Settings**, and click switch `Auto Prepare`. The alert dialog **Turn on Auto Prepare?** appears with focus on **Cancel** and text that ends `spends LLM usage on every one.` Click **Cancel**. The switch stays `aria-checked="false"` and `GET /api/settings` still reports `autoPrepare: false`. Open it again and press `Escape`. The dialog closes and the **Settings** dialog stays open. Open it again and click **Turn on Auto Prepare**. The switch reads `aria-checked="true"` and `GET /api/settings` reports `autoPrepare: true`.
- **Turn off and toggle Auto Submit.** Click switch `Auto Prepare` again. No dialog appears and it saves `false`. Click switch `Auto Submit`. No dialog appears, and `GET /api/settings` reports `autoSubmit: true` with `autoPrepare: false`. Reload the page and reopen **Settings**. Both switches keep their saved state.
- **Watch Auto Submit act.** Follow **(a) Auto Submit on** and **(c) Wait for Submit, then press it** in [Submit Runner](./submit-runner.md). They use the `ready-to-submit` seed and the ATS fixture server, so nothing reaches an employer.
- **Check the poll gate.** Follow **Show the Auto Prepare gate** in [Prepare](./prepare.md). It uses a `--from-db` copy and deletes a few passed postings, labeled as precondition setup, so the next poll finds them again. It starts the server with no provider CLIs on `PATH`, so the queued jobs fail fast and spend no usage. With Auto Prepare off the scan queues nothing. With it on, `queuedPrepareIds` lists the new applications, and **Working** shows them `running` or `queued`.

## Gotchas

- The `active-autopilot` seed turns both switches on and `manual-review` turns on only Auto Prepare. Start from `onboarded` or `fresh` to see the defaults.
- The first poll of a database, and the first successful poll of a new board, index postings without creating applications even when Auto Prepare is on.
- Submit mode (`automatic` or `assisted`) lives in `SOURCE_REGISTRY` and never appears in the UI. Don't look for it in Settings.
