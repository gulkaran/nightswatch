# Mission Control

Mission Control is the home page at `/` where you review filter-passing postings by company with their match scores, switch the operating mode, pause or resume the daemon, search applications in the sidebar, and see live updates over Server-Sent Events.

## Sub-features

- `mc-overview` loads operating mode, daemon state, application lists, and scored `findings` from `/api/mission-control`, and renders **Needs Your Action** and **Recent Findings** grouped into collapsible companies.
- `mc-mode-switch` changes `operatingMode` between `full_autopilot`, `approve_before_submit`, and `discover` and emits `daemon.state_changed` over `/api/events`.
- `mc-daemon-toggle` pauses and resumes the daemon via `PATCH /api/runtime` and updates the header status badge.
- `mc-sidebar` toggles the left sidebar, searches applications via **Search applications**, and filters by status, ATS, and company via **Filter applications**.
- `mc-onboarding` displays the interactive 3-step **Onboarding setup** wizard when `onboarded` is `false` and persists setup via `POST /api/onboarding/complete`.
- `mc-paste-url` ingests a single supported ATS or company posting URL via **Paste job URL** (`POST /api/jobs/ingest-url`) and rejects unsupported URLs.
- `mc-open-finding` opens a finding from **Recent Findings**. The first click creates its application through `POST /api/postings/<id>/application` and routes to `/apps/<id>`.
- `mc-match-scores` shows each finding's deterministic match score, with companies and rows ordered by score. No model runs.
- `mc-visit-checkpoint` advances `lastVisitedAt` via **Mark caught up** (`POST /api/runtime/visit`) and resets `sinceLastVisited` counters.
- `mc-scan-now` triggers a manual board poll via **Scan Now** (`POST /api/scan`).

## How to get to it (user POV)

- Open `/` in the browser.
- Click the **Nightswatch** link in the sidebar header or inside the application **Breadcrumb** navigation.
- Click the **Nightswatch Mission Control** icon link when the sidebar is collapsed.

## Driving it with control-nightswatch

Preconditions:

- Launch an isolated `manual-review` instance with `control-nightswatch.mjs launch --scenario manual-review --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0` with `ok: true`.
- `$BASE_URL` holds the `baseUrl` value from `"$RUN_DIR/state.json"`.

- **Read baseline state.** Fetch the Mission Control snapshot. Run `curl -fsS "$BASE_URL/api/mission-control" | tee "$EVIDENCE_DIR/mission-control.json"`. The response returns HTTP `200` with `onboarded: true`, `operatingMode: "approve_before_submit"`, `daemonState: "running"`, two `needsInput` entries, and one `submitted` entry.
- **Switch operating mode with live SSE capture.** Update the mode to `discover` while subscribed to `/api/events`. Run `node .agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs sse-probe --run-dir "$RUN_DIR" --timeout-ms 4000 --trigger-cmd 'curl -fsS -X PATCH -H "Content-Type: application/json" -d "{\"operatingMode\":\"discover\"}" "$NIGHTSWATCH_BASE_URL/api/runtime"' > "$EVIDENCE_DIR/sse-probe.json"`. The output reports `ok: true`, `connected: true`, `trigger.exitCode: 0`, and a `daemon.state_changed` event with `operatingMode: "discover"`.
- **Confirm persistence.** Re-read Mission Control after the update. Run `curl -fsS "$BASE_URL/api/mission-control"`. The JSON payload shows `operatingMode: "discover"` and `daemonState: "running"`.
- **Toggle daemon state.** Pause and resume the daemon. Run `curl -fsS -X PATCH -H "Content-Type: application/json" -d '{"daemonState":"paused"}' "$BASE_URL/api/runtime"` and then `curl -fsS -X PATCH -H "Content-Type: application/json" -d '{"daemonState":"running","operatingMode":"approve_before_submit"}' "$BASE_URL/api/runtime"`. The first call returns `daemonState: "paused"` and the second restores `daemonState: "running"` and `operatingMode: "approve_before_submit"`.
- **Verify web UI controls.** When driving a browser at `$BASE_URL/`, assert the heading **Mission Control**, buttons **Full Autopilot**, **Approve Before Submit**, and **Discover** inside the **Operating mode** section, button **Pause daemon** (which flips to **Resume daemon** when paused), button **Toggle sidebar**, and searchbox **Search applications**. Typing `Notion` into **Search applications** keeps `Notion` visible under **Needs your input** and hides `Ramp`.
- **Open a finding.** Read a `postingId` with `applicationId: null` from `findings`, then run `curl -fsS -X POST "$BASE_URL/api/postings/<postingId>/application"` twice. The first call returns HTTP `201` and the second HTTP `200` with the same `applicationId`. Re-read Mission Control and confirm the finding now carries that `applicationId` and `applicationStatus: "working"`.
- **Check match scores.** Scores need tagged postings, so launch with `--from-db` on a database that has findings. Read `findings` and confirm every entry has `match.score` from 0 to 100, the scores never increase down the list, and `match.breakdown` sums to the score within 1 point. In the copy, `select count(*) from job_postings where filter_verdict = 'passed' and skill_tags_json is null` returns `0`, and `select count(*) from job_postings_fts` equals the passed count. In the browser, each **Recent Findings** company shows `Best` and a score badge, and an expanded row reads like `Has Go, React +4 · Missing Rust`.
- **Re-score after a profile edit.** Remove a skill from the profile in Settings, reload `/api/mission-control`, and confirm findings that listed it move it from `matchedSkills` to `missingSkills` with a lower score.
- **Check onboarding banner.** Launch a separate `fresh` instance and verify `GET /api/mission-control` returns `onboarded: false`, `operatingMode: "discover"`, and `daemonState: "paused"`. In the browser, the **Onboarding setup** section renders **Complete your Nightswatch setup**.

## Gotchas

- `PATCH /api/runtime` returns the full Mission Control payload, not only the runtime row.
- In `manual-review`, the sidebar **Working** group shows a count of `0` with no rows because seeded items are `app-notion-staff-pe` (`needs_input`), `app-ramp-senior-fe` (`needs_input`), and `app-vercel-design-eng` (`submitted`). Use `active-autopilot` when you need a `working` application (`app-linear-senior-pe`) in the sidebar.
- Collapsing the sidebar via **Toggle sidebar** hides the **Search applications** input until you expand the sidebar again.
