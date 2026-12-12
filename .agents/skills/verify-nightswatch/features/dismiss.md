# Dismiss and Dismiss company

**Recent Findings** lets you dismiss one finding or every open posting of a company. Dismissal sets `job_postings.dismissed_at`, so the posting leaves findings while any unsubmitted application on it keeps its status, form fields, and tailored resume and moves to the `closed` bucket. A toast offers **Undo** for 8 seconds, which restores exactly the postings that dismissal hid. A posting whose application was submitted can't be dismissed.

## Sub-features

- `dismiss-posting` hides one finding through `POST /api/postings/<id>/dismiss` and returns `{ postingIds: [<id>], dismissedAt }`. A repeat call returns the same dismissal.
- `dismiss-company` hides every open, undismissed posting of a company through `POST /api/companies/dismiss` with `{"company":"<exact company>"}`. Postings with a submitted application stay. The response lists only the postings this call dismissed.
- `dismiss-restore` restores postings through `POST /api/postings/restore` with `{"postingIds":[...]}` and returns the ones that were dismissed.
- `dismiss-submitted` returns HTTP `409` with `status` for a posting whose application is `submitted` or later.
- `dismiss-sse` emits `postings.dismissal_changed` with the posting IDs and `dismissedAt`, or `dismissedAt: null` on restore. Open tabs refetch Mission Control and any open canvas.
- `dismiss-keeps-preparation` keeps a dismissed application's row, status, form fields, and tailored resume. It leaves **Needs Your Action** and the sidebar, appears under `GET /api/applications?bucket=closed`, and its canvas shows a **Dismissed** badge.
- `dismiss-retention` deletes an expired dismissed posting with no application like any other, and keeps a dismissed posting that has an application row.
- `dismiss-ui` shows button `Dismiss <title>` on each finding row and button `Dismiss company <company>` on each company header, on hover, focus, or a touch screen, and the undo toast.

## How to get to it (user POV)

- Open `/`, expand a company under **Recent Findings**, and click the `X` at the right of a row (`Dismiss <title>`).
- Hover a company header under **Recent Findings** and click the eye icon (`Dismiss company <company>`).
- Click **Undo** in the toast at the bottom of the window, or **Close** to keep the dismissal.
- Call `POST /api/postings/<id>/dismiss`, `POST /api/companies/dismiss`, or `POST /api/postings/restore`.

## Driving it with control-nightswatch

Preconditions:

- Build the workspace with `pnpm run build`.
- Launch an isolated `manual-review` instance with `control-nightswatch.mjs launch --scenario manual-review --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0` with `ok: true` and `schemaVersion >= 18`.
- `$BASE_URL` holds the `baseUrl` value from `"$RUN_DIR/state.json"`.

The `manual-review` seed has four Notion postings. `job-notion-staff-pe` carries the `needs_input` application `app-notion-staff-pe` with 2 form fields and a tailored resume. `job-notion-editor-swe` and `job-notion-ai-pe` have no application. `job-notion-design-eng` is already dismissed. `job-vercel-design-eng` carries the `submitted` application `app-vercel-design-eng`.

- **Read the baseline.** Run `curl -fsS "$BASE_URL/api/mission-control" | jq '[.findings[] | select(.company=="Notion") | .postingId]'`. It lists `job-notion-staff-pe`, `job-notion-editor-swe`, and `job-notion-ai-pe`, never `job-notion-design-eng`.
- **Dismiss a prepared finding with SSE.** Run `node .agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs sse-probe --run-dir "$RUN_DIR" --timeout-ms 2500 --trigger-cmd 'curl -sS -X POST -w "\nHTTP %{http_code}" "$NIGHTSWATCH_BASE_URL/api/postings/job-notion-staff-pe/dismiss"' > "$EVIDENCE_DIR/dismiss.sse.json"`. The trigger prints HTTP `200` with `postingIds: ["job-notion-staff-pe"]`, and a `postings.dismissal_changed` event carries the same IDs and `dismissedAt`.
- **Confirm the preparation stayed.** `GET /api/mission-control` no longer lists the posting in `findings` or `app-notion-staff-pe` in `needsInput`. `GET /api/applications?bucket=closed` lists `app-notion-staff-pe` with `status: "needs_input"` and `dismissedAt` set. `GET /api/applications/app-notion-staff-pe` still has 2 `fields` and a `tailoredResume`. `sqlite3 "$RUN_DIR/data/nightswatch.sqlite" "select dismissed_at from job_postings where id='job-notion-staff-pe'"` prints the timestamp.
- **Undo it.** Probe `curl -sS -X POST -H "Content-Type: application/json" -d "{\"postingIds\":[\"job-notion-staff-pe\"]}" "$NIGHTSWATCH_BASE_URL/api/postings/restore"`. It returns `postingIds: ["job-notion-staff-pe"]`, the event has `dismissedAt: null`, and the finding and `needsInput` entry are back. `dismissed_at` reads empty in SQLite.
- **Dismiss company Notion.** Probe `curl -sS -X POST -H "Content-Type: application/json" -d "{\"company\":\"Notion\"}" "$NIGHTSWATCH_BASE_URL/api/companies/dismiss"`. `postingIds` holds the three open Notion postings and not `job-notion-design-eng`. No Notion finding remains.
- **Undo exactly those.** Restore with the `postingIds` from the previous response. The three findings return and `job-notion-design-eng` keeps its seeded `dismissed_at` of `2026-04-15T18:40:00.000Z`.
- **Refuse a submitted application.** Probe `curl -sS -X POST "$NIGHTSWATCH_BASE_URL/api/postings/job-vercel-design-eng/dismiss"`. It returns HTTP `409` with `status: "submitted"`, the probe captures no `postings.dismissal_changed` event, and `{"company":"Vercel"}` on `/api/companies/dismiss` returns `postingIds: []`.
- **Drive the web UI.** Open `$BASE_URL/` in two tabs. In the first, expand `Notion, 3 roles` under **Recent Findings** and click `Dismiss Senior Software Engineer, Editor`. A status toast reads `Dismissed Senior Software Engineer, Editor at Notion` with buttons `Undo` and `Close`, and the second tab's company button turns into `Notion, 2 roles` with no reload. Click **Undo** and both tabs show `Notion, 3 roles`. Click `Dismiss company Notion`. The toast reads `Dismissed Notion`, Notion leaves **Recent Findings**, **Needs Your Action**, and the sidebar, and **Undo** brings all three back. `Dismiss company Vercel` and `Dismiss Design Engineer` don't exist. Dismiss `Staff Product Engineer` and wait 8 seconds: the toast closes and the finding stays gone. `/apps/app-notion-staff-pe` then shows a **Dismissed** badge beside **Needs Input**.

## Gotchas

- Dismiss company matches the exact `company` string, the same key **Recent Findings** groups by. `"notion"` matches nothing.
- Dismiss company covers every open posting of the company, including postings that failed the filter and never showed in findings, so `postingIds` can be longer than the group's role count. The toast names the company, not a count.
- Undo needs the `postingIds` the dismissal returned. Once the toast closes, the web UI has no way to restore, so restore over HTTP.
- The dismiss buttons are transparent until hover or focus. Playwright clicks them without hovering first, but a screenshot only shows them on the hovered row or the focused header.
- A board listing a dismissed posting again, or a closed posting reopening, leaves `dismissed_at` alone.
- Dismissing a posting whose Prepare job is `queued` pauses the job. It stays `queued`, and the queue picks it up after **Undo** or `POST /api/postings/restore`. `POST /api/postings/<id>/prepare` returns HTTP `409` for a dismissed posting.
- Retention can't be aged live. `apps/server/src/postings/lifecycle.test.ts` covers it in `treats a dismissed posting like any other posting with no application, and keeps a dismissed posting's application`.
