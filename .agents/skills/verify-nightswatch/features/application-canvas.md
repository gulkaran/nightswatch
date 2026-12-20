# Application canvas

The application canvas displays one job application across three routes (`/apps/<id>`, `/apps/<id>/resume`, and `/apps/<id>/answers`), with breadcrumb navigation, a section rail, a context sidebar, keyword highlights, and a collapsible pipeline trace.

## Sub-features

- `canvas-posting` renders the job posting title, available location and salary with icons, keyword counts, and highlighted `<mark data-keyword-kind="..." data-keyword-category="..." data-keyword-importance="...">` spans at `/apps/<id>`.
- `canvas-resume` renders resume diff hunks against the base resume and the generated LaTeX source at `/apps/<id>/resume`.
- `canvas-navigation` switches between **Job Posting**, **Resume**, and **Answers** via the **Application sections** rail and updates the **Breadcrumb** navigation. **Resume** and **Answers** panels lazy-mount on first visit so landing on `/apps/<id>` issues zero `/tailor/trace` requests.
- `canvas-submit` shows button `Submit` in **Application context** while the application is ready to submit on an automatic board (next to the link `Open original posting` every application has), **Queued to submit** or **Submitting** while a run is live, and, after a Submit Runner run, dropdown `Submission` with the outcome (**Confirmed**, **CAPTCHA**, **Sign-in wall**, **Unconfirmed**, **Held back**, or **Failed**), its detail, link `View screenshot`, and list `Fill report` with each field's status and observed value. See [Submit Runner](./submit-runner.md).
- `canvas-trace` expands and collapses pipeline stage records (`stage`, `status`, `durationMs`, `provider`, `model`, `retries`, and `error`) via the **Trace** button in the **Application context** sidebar.

## How to get to it (user POV)

- Click a row under **Needs Your Action** or **Recent Findings** on Mission Control (`/`). A finding with no application gets one on click.
- Click an application row on Mission Control under **Needs Your Action** or **Working**, or on `/submitted`.
- Navigate directly to `/apps/<id>`, `/apps/<id>/resume`, or `/apps/<id>/answers`.

## Driving it with control-nightswatch

Preconditions:

- Launch an isolated `active-autopilot` or `manual-review` instance with `control-nightswatch.mjs launch`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0` with `ok: true`.
- `$BASE_URL` holds the `baseUrl` value from `"$RUN_DIR/state.json"`.

- **Fetch application detail.** Query a seeded application. Run `curl -fsS "$BASE_URL/api/applications/app-notion-staff-pe" | tee "$EVIDENCE_DIR/app-notion-detail.json"` (in `manual-review`) or use `app-stripe-staff-fe` (in `active-autopilot`). The response returns HTTP `200` with `application`, `jobPosting.keywordSpans`, `tailoredResume.diffHunks`, `fields`, `prepare`, `traceSteps`, `chatCounts`, and `readOnly: false`.
- **Verify SPA route fallback for all three canvas sections.** Request each client-side route from the server. Run `curl -fsS -o /dev/null -w "%{http_code}\n" "$BASE_URL/apps/app-notion-staff-pe"`, `curl -fsS -o /dev/null -w "%{http_code}\n" "$BASE_URL/apps/app-notion-staff-pe/resume"`, and `curl -fsS -o /dev/null -w "%{http_code}\n" "$BASE_URL/apps/app-notion-staff-pe/answers"`. Each command outputs `200` and serves HTML containing `<div id="root">`.
- **Inspect missing application handling.** Request an unknown application ID. Run `curl -sS -w "\n%{http_code}\n" "$BASE_URL/api/applications/app-does-not-exist"` and `curl -sS -w "\n%{http_code}\n" "$BASE_URL/api/applications/app-does-not-exist/tailor/trace"`. Both return HTTP `404` with `{"error":"Application not found"}`, while `GET "$BASE_URL/api/applications/app-notion-staff-pe/tailor/trace"` returns HTTP `200` with `{"trace": ...}`.
- **Drive canvas navigation in the browser.** Open `$BASE_URL/apps/app-notion-staff-pe`. Confirm **Breadcrumb** shows `Nightswatch` and `Notion - Staff Product Engineer`, and confirm highlighted `<mark data-keyword-kind="matched">` (`TypeScript`) and `<mark data-keyword-kind="stretch">` (`collaborative document editors`) appear in the posting body.
- **Read a submission.** In a `ready-to-submit` instance launched with the ATS fixture server, open `$BASE_URL/apps/app-discord-data-eng`, click `Submit` in **Application context**, and wait for the application to read `submitted`. Open dropdown `Submission`: it reads **Confirmed**, link `View screenshot` opens `/api/applications/app-discord-data-eng/submit-runs/<runId>/screenshot.png`, and list `Fill report` shows every field `verified` with its value.
- **Switch sections and toggle trace.** Inside **Application sections**, click **Resume** to reach `/apps/app-notion-staff-pe/resume` and verify **Diff Against Base Resume** and **LaTeX Source** render. Click **Trace** in **Application context** so `aria-expanded` becomes `true` and the `tailor_resume` and `draft_answers` steps appear.

## Gotchas

- `app-datadog-rust-kernel` (status `filtered`) and `app-airbnb-staff-infra` (status `rejected`) in `active-autopilot` have `tailoredResume: null` and `fields: []`. Visiting `/resume` or `/answers` for those IDs renders empty states rather than a resume diff or answer form.
- Unknown SPA paths under `/apps/...` still return HTTP `200` with `index.html` because the Hono server falls back to the client router for non-`/api/*` GET requests. Verify 404 behavior against `/api/applications/<unknown-id>` or by observing the **Unable to load application** alert in the browser.
- The **Trace** drawer starts collapsed (`aria-expanded="false"`) on page load. Expand it before asserting stage names or error banners such as the Greenhouse hCaptcha failure on `app-stripe-staff-fe`.
