# Mission Control

Mission Control is the home page at `/` where you review filter-passing postings by company with their match scores, pause or resume the daemon, search applications in the sidebar, and see live updates over Server-Sent Events.

## Sub-features

- `mc-overview` loads daemon state, application lists, and scored `findings` from `/api/mission-control`, and renders the two collapsible application lists above **Recent Findings**.
- `mc-daemon-toggle` pauses and resumes the daemon via `PATCH /api/runtime`, emits `daemon.state_changed` over `/api/events`, and flips the composer button between **Pause** and **Resume**.
- `mc-sidebar` toggles the left sidebar, searches applications via **Search applications**, and filters by status, ATS, and company via **Filter applications**.
- `mc-onboarding` displays the interactive 3-step **Onboarding setup** wizard when `onboarded` is `false` and persists setup via `POST /api/onboarding/complete`.
- `mc-paste-url` ingests a single supported ATS or company posting URL via **Paste job URL** (`POST /api/jobs/ingest-url`) and rejects unsupported URLs.
- `mc-dismiss` dismisses a finding or a whole company from **Recent Findings** with an undo toast. See [Dismiss and Dismiss company](./dismiss.md).
- `mc-open-finding` opens a finding from **Recent Findings**. The first click creates its application through `POST /api/postings/<id>/application` and routes to `/apps/<id>`.
- `mc-match-scores` shows each finding's deterministic match score, with companies and rows ordered by score. No model runs.
- `mc-visit-checkpoint` advances `lastVisitedAt` via **Mark caught up** (`POST /api/runtime/visit`) and resets `sinceLastVisited` counters.
- `mc-scan-now` triggers a manual board poll via **Scan Now** (`POST /api/scan`). While Auto Prepare is on, its `queuedPrepareIds` lists the new applications queued for Prepare.
- `mc-prepare` queues a finding for Prepare from button `Prepare <title>` and shows its **Queued**, **Preparing**, or **Prepare failed** badge. Queued and running jobs list under `working` with `prepareStatus`. See [Prepare](./prepare.md).
- `mc-next-action` reveals each **Needs Your Action** row's next step on hover: button `Submit <title>` for an automatic board ready to submit, which queues the Submit Runner and reads **Queued to submit**, then **Submitting**, or link `Open posting <title>` for an assisted board or a CAPTCHA, sign-in, or unconfirmed submit. A row with unanswered fields shows neither. See [Submit Runner](./submit-runner.md).

## How to get to it (user POV)

- Open `/` in the browser.
- Click the **Nightswatch** link in the sidebar header or inside the application **Breadcrumb** navigation.
- Click the **Nightswatch Mission Control** icon link when the sidebar is collapsed.

## Driving it with control-nightswatch

Preconditions:

- Launch an isolated `manual-review` instance with `control-nightswatch.mjs launch --scenario manual-review --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0` with `ok: true`.
- `$BASE_URL` holds the `baseUrl` value from `"$RUN_DIR/state.json"`.

- **Check application sections.** Run `node .agents/skills/verify-nightswatch/scripts/web-live.mjs "$RUN_DIR" "$EVIDENCE_DIR/sections" sections`. Check the default view, collapse **Needs Your Action**, expand **Submitted**, and open the Vercel application.
- **Read baseline state.** Fetch the Mission Control snapshot. Run `curl -fsS "$BASE_URL/api/mission-control" | tee "$EVIDENCE_DIR/mission-control.json"`. The response returns HTTP `200` with `onboarded: true`, `daemonState: "running"`, three `needsInput` entries, and one `submitted` entry.
- **Pause the daemon with live SSE capture.** Pause while subscribed to `/api/events`. Run `node .agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs sse-probe --run-dir "$RUN_DIR" --timeout-ms 4000 --trigger-cmd 'curl -fsS -X PATCH -H "Content-Type: application/json" -d "{\"daemonState\":\"paused\"}" "$NIGHTSWATCH_BASE_URL/api/runtime"' > "$EVIDENCE_DIR/sse-probe.json"`. The output reports `ok: true`, `connected: true`, `trigger.exitCode: 0`, and a `daemon.state_changed` event with `daemonState: "paused"`.
- **Confirm persistence and resume.** Run `curl -fsS "$BASE_URL/api/mission-control"` and confirm `daemonState: "paused"`. Then run `curl -fsS -X PATCH -H "Content-Type: application/json" -d '{"daemonState":"running"}' "$BASE_URL/api/runtime"`, which returns `daemonState: "running"`. A body without `daemonState` returns HTTP `400`.
- **Verify web UI controls.** When driving a browser at `$BASE_URL/`, assert region **Paste job URL** with buttons **Scan now** and **Pause daemon** (which flips to **Resume daemon** when paused), button **Toggle sidebar**, and searchbox **Search applications**. Typing `Notion` into **Search applications** keeps `Notion` visible under **Needs your input** and hides `Ramp`.
- **Open a finding.** Read a `postingId` with `applicationId: null` from `findings`, then run `curl -fsS -X POST "$BASE_URL/api/postings/<postingId>/application"` twice. The first call returns HTTP `201` and the second HTTP `200` with the same `applicationId`. Re-read Mission Control and confirm the finding now carries that `applicationId` and `applicationStatus: "working"`.
- **Check match scores.** Scores need tagged postings, so launch with `--from-db` on a database that has findings. Read `findings` and confirm every entry has `match.score` from 0 to 100, the scores never increase down the list, and `match.breakdown` sums to the score within 1 point. In the copy, `select count(*) from job_postings where filter_verdict = 'passed' and skill_tags_json is null` returns `0`, and `select count(*) from job_postings_fts` equals the passed count. In the browser, each **Recent Findings** company shows `Best` and a score badge, and an expanded row reads like `Has Go, React +4 · Missing Rust`.
- **Re-score after a profile edit.** Remove a skill from the profile in Settings, reload `/api/mission-control`, and confirm findings that listed it move it from `matchedSkills` to `missingSkills` with a lower score.
- **Submit from a row.** Launch `ready-to-submit` with the ATS fixture server (see [Submit Runner](./submit-runner.md)), hover the `Data Engineer` row under **Needs Your Action**, and click `Submit Data Engineer`. The row reads **Queued to submit** or **Submitting**, the application moves to **Working**, and SSE ends with `application.updated` `submitted`. In `manual-review`, hovering the Workday row `app-acme-senior-swe` shows link `Open posting <title>` and no Submit, and `app-ramp-senior-fe` shows neither.
- **Check onboarding banner.** Launch a separate `fresh` instance and verify `GET /api/mission-control` returns `onboarded: false` and `daemonState: "paused"`. In the browser, the **Onboarding setup** section renders **Complete your Nightswatch setup**.

## Gotchas

- `PATCH /api/runtime` returns the full Mission Control payload, not only the runtime row.
- Each `needsInput` entry carries a `needsInputReason`: `review_before_submit`, `extension_required`, `unresolved_fields`, `blocker_captcha`, `blocker_auth`, `blocker_submission_error`, or `submit_unconfirmed`. In `manual-review`, `app-ramp-senior-fe` reads `unresolved_fields` (**Answers need your input**), `app-notion-staff-pe` reads `review_before_submit` (**Ready for your review**), and the Workday application `app-acme-senior-swe` reads `extension_required` (**Finish in your browser**).
- In `manual-review`, the sidebar **Working** group shows a count of `0` with no rows because seeded items are `app-notion-staff-pe`, `app-ramp-senior-fe`, and `app-acme-senior-swe` (all `needs_input`), and `app-vercel-design-eng` (`submitted`). Use `active-autopilot` when you need a `working` application (`app-linear-senior-pe`) in the sidebar.
- `manual-review` also seeds Notion findings with no application and one dismissed Notion posting, so **Recent Findings** shows `Notion, 3 roles` while the seed holds four Notion postings.
- Collapsing the sidebar via **Toggle sidebar** hides the **Search applications** input until you expand the sidebar again.
