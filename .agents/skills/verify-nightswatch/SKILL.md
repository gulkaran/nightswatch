---
name: verify-nightswatch
description: "Verify the Nightswatch macOS Electron app, web UI, HTTP API, SSE stream, and SQLite persistence against an isolated running instance of the built server. Use before marking backend, database, or frontend work complete, or when reproducing a UI or API regression."
---

# Verify Nightswatch

Use this skill to launch an isolated Nightswatch server, check its health, drive real user paths across the web UI and HTTP API, record proof artifacts, and clean up without removing evidence.

Read [the feature verification map](./features/README.md) before driving a specific flow.

## Launch

Build the workspace before starting a verification instance when source files changed:

```bash
pnpm run build
```

Start an isolated instance with the bundled control script. Replace `manual-review` with `fresh`, `onboarded`, `active-autopilot`, `ready-to-submit`, or `generic-apply` to match the scenario you need:

```bash
RUN_DIR="/tmp/nightswatch-verify-$(date +%s)"
EVIDENCE_DIR="$PWD/artifacts/verify-$(date +%s)"

node .agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs launch \
	--scenario manual-review \
	--run-dir "$RUN_DIR" \
	--evidence-dir "$EVIDENCE_DIR"
```

The `launch` command performs five steps in order:

1. Allocates a free loopback port on `127.0.0.1` unless you pass `--port <port>`.
2. Runs `pnpm run db:seed -- <scenario>` with `NIGHTSWATCH_DATA_DIR` set to `<run-dir>/data`. That command applies Drizzle SQL migrations, creates FTS5 triggers, and loads the typed fixture.
3. Starts `node apps/server/dist/index.js` as a detached process with `NIGHTSWATCH_WEB_DIST` pointed at `apps/web/dist` and logs redirected to `<run-dir>/server.log`.
4. Polls `GET /api/health` until HTTP `200` returns `status: "ok"` and `schemaVersion >= 2`, and checks that `GET /` returns HTTP `200` HTML containing `<div id="root">`.
5. Writes `<run-dir>/state.json` and prints the JSON state to stdout.

To verify against a real database, such as the developer's own `apps/server/data/nightswatch.sqlite`, pass `--from-db <path>` instead of `--scenario`. The script copies a consistent snapshot of that file into `<run-dir>/data` with read-only `VACUUM INTO` (so concurrent WAL writes do not restart the copy) and never writes the source. The server applies pending migrations and one-time compaction to the copy at startup. Model routes you change on that instance stay in the copy.

You can run several verification instances side by side because each launch uses its own loopback port and data directory. Never drive a server that another session started.

To verify token authentication mode, pass `--auth-mode token` and an optional `--token <value>`. When you omit `--token`, the server generates `<run-dir>/data/instance.token` with mode `0600`.

To drive the Submit Runner without reaching an employer, start `scripts/ats-fixture-server.mjs` and pass the `urlMap` it prints as `--submit-url-map '<json>'`. The server then opens the fixture's saved pages in place of the boards' own and refuses any write to a host other than loopback. `launch` drops an inherited `NIGHTSWATCH_SUBMIT_URL_MAP`, so an instance without the flag opens real postings. See `./features/submit-runner.md`.

## Doctor

Run the read-only health check immediately after launch and whenever an endpoint or page behaves unexpectedly:

```bash
node .agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs doctor --run-dir "$RUN_DIR"
```

The `doctor` command exits `0` only when all four checks pass:

- The PID in `<run-dir>/state.json` is alive.
- `GET /api/health` returns HTTP `200` with `status: "ok"` and `schemaVersion >= 2`.
- `GET /` returns HTTP `200` HTML containing `<div id="root">`.
- `GET /api/events` delivers an initial `connected` SSE frame within 3 seconds.

If any check fails, inspect `<run-dir>/server.log`, stop the broken instance with `stop`, and fix the cause before driving features.

## Drive

Read the base URL from `<run-dir>/state.json` before issuing HTTP requests or opening a browser:

```bash
BASE_URL="$(node -e 'console.log(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).baseUrl)' "$RUN_DIR/state.json")"
```

Drive Nightswatch through its real user routes and API endpoints. Do not call internal database functions or test-only shortcuts during verification.

### macOS desktop

Use [the desktop recipe](features/desktop.md) on a Mac with Chrome. Run this block in a subshell after the workspace build. It creates a fresh Remote seed and checks Chrome, Electron and the packaged Local app.

```bash
(
  set -e
  S=.agents/skills/verify-nightswatch/scripts
  RUN_DIR="$(mktemp -d)"
  EVIDENCE_DIR="$PWD/artifacts/desktop-$(date +%s)"
  node "$S/control-nightswatch.mjs" launch --scenario manual-review --auth-mode token \
    --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"
  trap 'node "$S/control-nightswatch.mjs" stop --run-dir "$RUN_DIR"' EXIT
  node "$S/control-nightswatch.mjs" doctor --run-dir "$RUN_DIR" > "$EVIDENCE_DIR/doctor.json"
  node "$S/desktop-live.mjs" "$RUN_DIR" "$EVIDENCE_DIR/desktop"
  node "$S/desktop-browser-live.mjs" --out-dir "$EVIDENCE_DIR/desktop-browser"
  pnpm run desktop:pack
  node apps/desktop/scripts/smoke-package.mjs "$EVIDENCE_DIR/package"
)
```

Report native banner delivery separately from the simulated click. The update check simulates release events and install handoff. See [Embedded desktop browser](./features/embedded-browser.md) for the standalone `desktop-browser-live.mjs` recipe.

### iOS app

Use [the iOS recipe](features/ios.md) on a Mac with Xcode Simulator and Maestro. Run this block in a subshell after the workspace build. It starts a fresh token-protected `manual-review` seed and signs the Simulator build ad-hoc without a paid Apple Developer account. It then pairs over a one-time code and verifies Discover, Paste job URL, Dismiss and Undo persistence, automatic and assisted board guards, tabs, appearance switching, and device revocation.

```bash
(
  set -e
  S=.agents/skills/verify-nightswatch/scripts
  RUN_DIR="$(mktemp -d)"
  EVIDENCE_DIR="$PWD/artifacts/ios-$(date +%s)"
  node "$S/control-nightswatch.mjs" launch --scenario manual-review --auth-mode token \
    --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"
  trap 'node "$S/control-nightswatch.mjs" stop --run-dir "$RUN_DIR"' EXIT
  node "$S/control-nightswatch.mjs" doctor --run-dir "$RUN_DIR" > "$EVIDENCE_DIR/doctor.json"
  node "$S/ios-live.mjs" "$RUN_DIR" "$EVIDENCE_DIR/ios"
)
```

Pass `--skip-build` to reuse a cached `Nightswatch.app` when native dependencies and `apps/mobile/modules/` have not changed, or `--rebuild` to force a fresh `prebuild:ios`, `pod install`, and `xcodebuild`.

To verify the experimental `Beta` iOS in-app `WKWebView` browser against a loopback Greenhouse fixture on a fresh token-protected `manual-review` seed, run:

```bash
node "$S/ios-browser-live.mjs" "$RUN_DIR" "$EVIDENCE_DIR/ios-browser"
```

### Local Playwright drivers

Use the installed server dependency from the repository root:

```bash
S=.agents/skills/verify-nightswatch/scripts
export NIGHTSWATCH_PLAYWRIGHT="$PWD/apps/server/node_modules/playwright-core"
W="$S/web-live.mjs"
node "$W" "$RUN_DIR" "$EVIDENCE_DIR/settings" settings General "Auto Prepare"
node "$W" "$RUN_DIR" "$EVIDENCE_DIR/connections" settings Connections
node "$W" "$RUN_DIR" "$EVIDENCE_DIR/base-resume" base-resume
node "$W" "$RUN_DIR" "$EVIDENCE_DIR/raven" raven-prompt
node "$W" "$RUN_DIR" "$EVIDENCE_DIR/findings" findings "Product Engineer, Notion AI"
node "$W" "$RUN_DIR" "$EVIDENCE_DIR/canvas" canvas app-ramp-senior-fe
node "$W" "$RUN_DIR" "$EVIDENCE_DIR/answers" answers
node "$W" "$RUN_DIR" "$EVIDENCE_DIR/dismiss" dismiss "Product Engineer, Notion AI"
node "$W" "$RUN_DIR" "$EVIDENCE_DIR/prepare" prepare "<exact title>"
node "$W" "$RUN_DIR" "$EVIDENCE_DIR/submit" submit "Data Engineer"
```

Choose one command per check. The first opens and cancels the warning with Auto Prepare initially off. The next six use manual-review. The Raven command checks a single autosave and resets the default prompt. Use a fresh finding for Prepare. Prepare can spend quota. Submit only runs on ready-to-submit with the Greenhouse loopback map from [Submit Runner](features/submit-runner.md). The driver records screenshots, ARIA snapshots and mutation responses. Re-read the application or findings after a mutation.

Cached npx Playwright 1.66 may lack the matching Chromium build. The web driver launches installed Chrome with `channel: "chrome"`. Use `--channel chrome` for form-driver-live and `--executable` pointing to a cached Chromium for extension-live. See [the extension recipe](features/extension.md).

### Count provider attempts

Before launching a disposable instance, run `"$S/provider-probe.sh" "$EVIDENCE_DIR/probe"` with a new directory. Prefix the launch command with `PATH="$EVIDENCE_DIR/probe:$PATH"`. Confirm all three `GET /api/providers` resolved paths point there. The doubles answer version, login status and model list probes locally, log every other invocation to `$EVIDENCE_DIR/probe/calls.log` and exit with failure. No prompts are saved. See [Prepare](features/prepare.md) for the positive control.

### Scope a scan

A full seed includes the checked-in snapshot and can poll thousands of boards. For a scoped live scan, launch a disposable ready-to-submit instance with the daemon already paused. A running daemon begins polling at startup. Keep one active board and check the count before the POST. This changes the catalog until teardown.

```bash
curl -fsS -X PATCH -H 'Content-Type: application/json' -d '{"daemonState":"paused"}' "$BASE_URL/api/runtime"
curl -fsS -X PATCH -H 'Content-Type: application/json' -d '{"autoPrepare":false,"autoSubmit":false}' "$BASE_URL/api/settings"
curl -fsS "$BASE_URL/api/boards" | jq -r '.boards[] | select(.status=="active" and .id!="board-lever-palantir") | .id | @uri' |
while read -r id; do
  curl -fsS -X PATCH -H 'Content-Type: application/json' -d '{"status":"paused"}' "$BASE_URL/api/boards/$id" || exit 1
done
curl -fsS "$BASE_URL/api/boards?status=active" | jq -e '.total==1 and .boards[0].id=="board-lever-palantir"' &&
  curl -fsS -X POST "$BASE_URL/api/scan"
```

Expect `boardsPolled: 1` when Palantir is healthy and outside cooldown.

### Web UI routes and accessible handles

Open `$BASE_URL` in a browser or preview session and target stable ARIA roles and labels:

- The sidebar links **Mission Control** (`/`), a collapsible **Needs your action** list when expanded, **Submitted** (`/submitted`), **Gmail**, **Interview Prep** (**DSA** at `/prep/dsa`, **System Design** at `/prep/system-design`), then the **Candidate** (**Profile**, **Job Discovery**), **Agents** (**Providers**, **Usage** at `/agents/usage`, **Evaluations** at `/agents/evaluations`), and **Automation** (**Schedules & Night Mode**, **Connections**) groups. Each group page is its own route, such as `/automation/connections`. The **Settings** button in the sidebar dock opens dialog `Settings` with navigation `Settings sections` holding only **General**, **Appearance**, and **Notifications**.
- **Candidate > Profile** opens `/candidate/profile` with **Base resume** above **Contact & links**. Use button `Replace PDF` (or `Upload PDF`), hidden file input `Upload base resume PDF`, the collapsible `.pdf` button (`aria-expanded`) to toggle the inline PDF preview (`Base resume page 1`), and button `Retry` after a failed conversion. **Documents & stories** lists only supporting documents and stories. See [Profile base resume](features/profile-base-resume.md).
- **Connections** holds the **Job boards** section with searchbox `Search boards`, field `Add a board`, button `Harvest boards`, and row buttons named `<Action> <Company>`.
- **General** holds the **Applications** section with switches `Auto Prepare` and `Auto Submit`. Turning `Auto Prepare` on opens alertdialog `Turn on Auto Prepare?` with buttons `Cancel` and `Turn on Auto Prepare`.
- **Connections** also holds the **Company logos** section with field `logo.dev publishable key`, buttons `Save` and `Clear`, and a **Using logo.dev** or **Using Hunter (free)** badge.
- **Connections** also holds the **Browser extension** section with button `Pair extension`, then output `Nightswatch address` with button `Copy Nightswatch address`, output `Pairing code` with buttons `Copy pairing code` and `New code`, and a row button `Revoke <deviceName>` for each paired browser.
- **Connections > Linq (iMessage)** offers **Already have an account** and **New to Linq**. **Notifications** holds six switches and recent alerts. **Providers > Model routing** includes **Raven Assistant**; its row button expands the stage prompt editor (textbox `<Stage> system prompt`) beside its model picker. See [Linq, Raven and notifications](features/linq.md).
- **Gmail** opens `/gmail`. Use **Connect Gmail** or **Sync now**, category filter buttons (**All**, **Interview**, **Assessment**, **Offer**, **Rejection**, **Confirmation**, **Other**, **Hidden**), searchbox `Search emails`, row action `Edit <subject>`, **Save**, **Hide**, and **Unhide**. Submitted applications have a **Linked emails** link. See [Gmail](features/gmail.md).
- **Interview Prep** opens `/prep/dsa` and `/prep/system-design` with **New Page**, **Import Problem** (DSA), and `/prep/<pageId>` pages supporting rich Markdown editing and Excalidraw diagrams. See [Interview Prep](features/interview-prep.md).
- **Agents > Evaluations** opens `/agents/evaluations` with **New dataset**, **Compare models**, and **Evaluation runs**, **Blind Arena**, and **Model leaderboard** tabs. See [Evaluations](features/evaluations.md).
- `/` opens Mission Control. Use button `Toggle sidebar`, region `Paste job URL`, button `Scan now`, and button `Pause daemon` or `Resume daemon`. Under **Needs Your Action**, a hovered row shows button `Submit <title>` on an automatic board ready to submit, or link `Open posting <title>` on an assisted board or a blocked submit. Under **Recent Findings**, open a row for **Prepare Application** or use `Dismiss <title>` on the row. A dismissal opens a status toast with buttons `Undo` and `Close`.
- `/apps/<id>` opens the Application Canvas on the Job Posting section. A closed posting shows a `Posting closed` badge in the header, and a dismissed one a `Dismissed` badge. A deleted posting shows `This posting is no longer available`. Use navigation `Breadcrumb`, navigation `Application sections` links (`Job Posting`, `Resume`, `Answers`), button `Prepare` or `Prepare again`, and button starting with `Trace` followed by its duration. **Application context** also holds link `Open original posting`, button `Submit` while the application is ready to submit on an automatic board, and, after a submit run, dropdown `Submission` with the outcome, link `View screenshot`, and list `Fill report`.
- `/apps/<id>/resume` opens Tailored Resume with **Diff**, **PDF** and the [Resume Composer](features/resume-composer.md).
- `/apps/<id>/answers` opens the Application Answers form with one typed editor per field. Target each editor by its `aria-label` matching the question text (choice fields are selects, multi-choice fields are fieldsets of checkboxes, phone fields add a `<label>: region` select), then wait for `Saved`. In the macOS Electron app, **Open browser** splits the view with region `Embedded browser` (**Autofill** and **Mark submitted**).

### Browser extension

`pnpm run build` writes the unpacked extension to `apps/extension/dist`. Drive it with `scripts/extension-live.mjs` (see `./features/extension.md`):

- The options page (`chrome-extension://<id>/options.html`) has fields `Nightswatch address`, `Pairing code`, and `This browser's name`, buttons `Pair` and `Forget this pairing`, and status `#connection-status`.
- The embedded Nightswatch frame shows **Prepare Application** or **Autofill**. Verify **Autofilling…** with its inline spinner, automatic drafting, DOM values, missing fields, the PDF preview, and **Mark as Submitted**.

For a [live board sweep](features/extension.md#live-board-sweep), build once, then run one worker per posting with a distinct output directory. The worker manages launch, doctor, pairing, Autofill and teardown. It uses a synthetic onboarded profile and local provider doubles. Set `CHROMIUM` if Chrome for Testing is outside the Playwright cache.

```bash
node .agents/skills/verify-nightswatch/scripts/verify-board.mjs \
  --source "$SOURCE" --url "$POSTING_URL" --out-dir "$EVIDENCE_DIR"
```

Run `node --test .agents/skills/verify-nightswatch/scripts/board-guard.test.mjs` after changing request handling. Read `scorecard.json`, `page.png` and `audit.json`. Check local upload receipts and compare final answers with the page. Stop at authentication or CAPTCHA. Never relax the write guard to get past a blocked call.

For [generic applications](features/extension.md#generic-application-fixture), use a fresh `generic-apply` instance per mode. Run `node .agents/skills/verify-nightswatch/scripts/generic-apply.mjs "$RUN_DIR" "$EVIDENCE_DIR" "$CHROMIUM" change` and repeat with `keep`, `drop`, `debugger` and `reject`. Each uses the unpacked extension and a local shadow DOM fixture.

For [progressive Autofill and inline chat](features/extension.md#progressive-autofill-and-inline-chat), set up the Atlas probe before launching a fresh `generic-apply` server, then run `node .agents/skills/verify-nightswatch/scripts/extension-inline.mjs "$RUN_DIR" "$CHROMIUM" change`. Repeat on a fresh instance with `debugger`.

For [proxy pairing, reconnects and receipt reloads](features/extension.md#connection-and-confirmation-fixtures), use a fresh isolated `manual-review` seed. Set `CHROMIUM` to the Chrome for Testing executable. This driver only submits local fixtures.

```bash
node .agents/skills/verify-nightswatch/scripts/extension-receipts.mjs "$RUN_DIR" "$EVIDENCE_DIR/receipts" "$CHROMIUM"
```

For [SmartRecruiters OneClick UUID matching and Shadow DOM autofill](features/extension.md#smartrecruiters-oneclick-fixture), build once and run the standalone script with a new output directory. It seeds a canonical numeric SmartRecruiters posting, checks live UUID matching and `POST /api/jobs/ingest-url` deduplication, then drives the unpacked extension against the sanitized `spl-*` fixture.

```bash
node .agents/skills/verify-nightswatch/scripts/smartrecruiters-oneclick.mjs --out-dir "$EVIDENCE_DIR"
```

### HTTP API and SSE stream

Use `curl` for HTTP reads and mutations, and use `control-nightswatch.mjs sse-probe` to capture live SSE frames triggered by a mutation:

- `POST /api/connections/linq/test` verifies an active line. The same prefix serves `POST /pairing-code`, `GET /raven.vcf` and `POST /send-test`. Check pairing changes with `linq.updated` and re-read `GET /api/settings`. Read alert history with `GET /api/notifications`.
- `GET $BASE_URL/api/gmail` returns recruiting emails and submitted applications. `POST /api/gmail/sync` reads the inbox. `POST /api/gmail/<id>/review` links or dismisses a message. Watch for `gmail.updated` and, when a stage changes, `application.updated`.
- `GET $BASE_URL/api/mission-control` returns daemon state, `logoVersion`, the `needsInput`, `working`, and `submitted` application lists (each summary carries `postingUrl` and `submitStatus`, the status of its latest submit run), and every open, undismissed, filter-passing posting in `findings`, each with a `match` score, breakdown, and matched and missing skills, best score first.
- `POST $BASE_URL/api/postings/<id>/application` returns `{applicationId, detail}` in one round-trip, creating the application on first call (HTTP `201`, then `200`), lazy-hydrating missing descriptions from the ATS when reachable, and emitting no `application.updated` SSE event on a view-only open.
- `POST $BASE_URL/api/postings/<id>/prepare` queues the posting for Prepare (form capture, keywords, tailoring, answer drafting) and returns `{applicationId, prepare}` with HTTP `202`. It returns `200` when the job is already queued, running, or done, and `409` for a dismissed posting or a read-only application.
- `POST $BASE_URL/api/postings/<id>/dismiss` and `POST $BASE_URL/api/companies/dismiss` (`{"company":"<name>"}`) dismiss postings and return their `postingIds`. A submitted application returns HTTP `409`. `POST $BASE_URL/api/postings/restore` (`{"postingIds":[...]}`) undoes a dismissal. Each emits `postings.dismissal_changed`.
- `PATCH $BASE_URL/api/runtime` updates `daemonState` and emits a `daemon.state_changed` SSE event.
- `GET $BASE_URL/api/applications?bucket=<bucket>&q=<query>` lists filtered applications.
- `GET $BASE_URL/api/applications/<id>` returns the full application detail, keyword spans, tailored resume, typed form `fields`, the `prepare` job, the latest `submitRun` with its outcome and fill report, trace steps, and `readOnly` flag.
- `POST $BASE_URL/api/applications/<id>/submit` queues a Submit Runner run (HTTP `202`), returns the live run with `200` while one is queued or running, and returns `409` for an assisted board or an application whose next action isn't Submit. `GET $BASE_URL/api/applications/<id>/submit-runs/<runId>/screenshot.png` serves the run's screenshot. `GET $BASE_URL/api/submit/outcomes` counts each board's finished runs by outcome. See `./features/submit-runner.md`.
- `GET $BASE_URL/api/applications/<id>/tailor/trace` returns `{trace}` (HTTP `200` for existing applications, `404` for unknown) without loading full application detail.
- `POST $BASE_URL/api/applications/<id>/tailor` runs agentic Tectonic resume tailoring, persists `tailored_resumes` and `trace_steps`, emits `application.updated`, and returns HTTP `409` on read-only applications.
- `POST $BASE_URL/api/applications/<id>/resume/chat` takes `expectedUpdatedAt` from `tailoredResume.updatedAt` and returns the committed turn and resume. See [Resume Composer](features/resume-composer.md).
- `GET $BASE_URL/api/applications/<id>/resume.pdf` serves the persisted tailored PDF (`application/pdf`) with `Cache-Control: private, max-age=300` when `?v=` is present (`no-store` without `?v=`), or HTTP `404` when absent.
- `POST $BASE_URL/api/applications/<id>/resume/reveal` shows that PDF in Finder and returns HTTP `204`, HTTP `404` when absent, or HTTP `403` unless `GET /api/health` reports `revealFiles: true` (server on macOS, loopback TCP peer).
- `PATCH $BASE_URL/api/applications/<id>/fields/<fieldKey>` saves `{"value": <AnswerValue> | null}` as the user's answer, recomputes `needsInputReason`, emits an `application.updated` SSE event, and returns HTTP `400` for a value the field can't hold and `409` on read-only applications.
- `GET $BASE_URL/api/knowledge/search?q=<query>` queries the SQLite FTS5 `knowledge_docs_fts` index.
- `GET $BASE_URL/api/providers` reports installed subscription CLI providers (`codex`, `claude`, `agy`).
- `GET $BASE_URL/api/boards?q=<text>&status=<status>&limit=<n>` lists the SQLite board catalog with health and a `total` match count. `POST $BASE_URL/api/boards` adds a board from a source and token or from a `url`, and `PATCH $BASE_URL/api/boards/<id>` sets `status` to `active`, `paused`, or `retired`.
- `GET $BASE_URL/api/boards/summary` reports per-source board counts and the latest harvest run. `POST $BASE_URL/api/boards/harvest` starts a background Common Crawl harvest (HTTP `202`, or `409` while one runs).
- `POST $BASE_URL/api/scan` polls active boards that are not cooling down and reports `boardsPolled`, `boardsCoolingDown`, `unreadableCount`, and `boardErrors`. It then closes, reopens, and deletes postings and reports `closedCount`, `reopenedCount`, and `deletedCount`. While Auto Prepare is on, `queuedPrepareIds` lists the new applications it queued for Prepare.
- `PATCH $BASE_URL/api/settings` updates app settings, including `deleteClosedPostingsAfterDays` (1 to 365) and the `autoPrepare` and `autoSubmit` booleans. `GET $BASE_URL/api/settings` also reports `baseResume` (with its `.pdf` title), `baseResumePdfAvailable`, and `resumeConversion`.
- `POST $BASE_URL/api/settings/base-resume` accepts a multipart `.pdf` upload in `file`, starts `resume_conversion` with `force: true` (HTTP `202` with `{doc, conversion}`), emits `onboarding.agent_updated`, and returns HTTP `400` for non-PDF uploads or HTTP `409` while conversion is already running. See `./features/profile-base-resume.md`.
- `PUT $BASE_URL/api/connections/secrets/logo_dev` saves or clears (`{"value":null}`) the logo.dev key, empties the logo cache, and returns only `connectionSecrets` booleans. `GET $BASE_URL/api/settings` reports the same booleans.
- `POST $BASE_URL/api/connections/extensions/pairing-code` issues a 10-minute one-time pairing code (HTTP `201`). `GET $BASE_URL/api/connections/extensions` lists paired browsers without their tokens, and `DELETE $BASE_URL/api/connections/extensions/<id>` revokes one.
- `/api/extension/*` is the browser extension's engine API: `pair`, `status`, `match`, `applications/<id>/resolve-profile`, `applications/<id>/draft`, `applications/<id>/fields/<fieldKey>/revise` and `.../chat`, `applications/<id>/resume.pdf`, and `applications/<id>/submitted`. Every route but `pair` needs `Authorization: Bearer <extension token>` in every auth mode. Any `Origin` other than `chrome-extension://<id>` gets HTTP `403`. See `./features/extension-api.md`.
- `POST /api/connections/mobile/pairing-code` issues a 10-minute one-time iOS pairing code (HTTP `201`). `GET /api/connections/mobile` lists paired mobile devices without their tokens, and `DELETE /api/connections/mobile/<id>` revokes one. `POST /api/mobile/pair` trades the code for a bearer token (`nwm_...`, HTTP `201`), and `GET /api/mobile/status` checks a paired mobile token. `GET /api/health` includes `mobileApiVersion`. See `./features/ios.md`.
- `GET $BASE_URL/api/logos/<domain>` serves a company logo from logo.dev, Hunter, or the site favicon, returns HTTP `404` with `Cache-Control: private, max-age=300` on remembered misses (`no-store` on unreachable or stale `?v=`), and HTTP `400` for an unsafe domain.
- `POST $BASE_URL/api/jobs/ingest-url` ingests a single posting URL from any source in `SOURCE_REGISTRY`, runs deterministic filtering, emits `application.updated`, and returns HTTP `400` for unsupported URLs.
- `POST $BASE_URL/api/onboarding/agents/start` launches background `resume_conversion` and `resume_research` onboarding agents, persists run state in `onboarding_agent_runs`, emits `onboarding.agent_updated` SSE events, and returns HTTP `400` before a resume is uploaded.
- `GET $BASE_URL/api/onboarding/agents` returns the persisted onboarding conversion and research agent run snapshots.
- `GET $BASE_URL/api/onboarding/resume.pdf` serves the compiled LaTeX base resume PDF (`application/pdf`) or HTTP `404` when absent.
- `/api/applications/<id>/browser/*` serves the embedded desktop and iOS browser engine API under normal web, cookie, or mobile bearer auth: `GET context`, `POST resolve-profile`, `POST draft`, `GET fields/<fieldKey>/chat`, `POST fields/<fieldKey>/revise`, `POST submitted`, and `POST unsubmit`. See `./features/embedded-browser.md`.
- `GET $BASE_URL/api/prep/tracks/<dsa|system_design>` lists a track's root document and pages; `GET /api/prep/catalog` returns curated DSA problems; `POST /api/prep/pages`, `GET /api/prep/pages/<id>`, `PATCH /api/prep/pages/<id>`, `DELETE /api/prep/pages/<id>`, `POST /api/prep/import/leetcode`, and `/api/prep/pages/<id>/diagrams` manage prep pages and diagrams and emit `prep.updated`. See `./features/interview-prep.md`.
- `GET $BASE_URL/api/evals/dashboard` returns workspace grade, stage cards, datasets, runs, comparisons, and leaderboard; `POST /api/evals/datasets`, `GET/DELETE /api/evals/datasets/<id>`, `POST /api/evals/datasets/<id>/run`, `GET /api/evals/runs/<id>`, and `/api/evals/comparisons` (`vote`, `reveal`, `apply`) manage evaluations and emit `eval.updated`. See `./features/evaluations.md`.
- `GET $BASE_URL/api/events` streams `connected`, `gmail.updated`, `linq.updated`, `daemon.state_changed`, `application.updated`, `postings.updated` (only on visible finding/application changes or first-sync completion), `postings.dismissal_changed`, `tailor.trace_updated`, `resume_chat.progress`, `onboarding.agent_updated`, `eval.updated`, `prep.updated`, and `heartbeat` events.

Seeded application IDs and full step-by-step recipes live in `./features/`.

## Evidence

Save every proof artifact inside `$EVIDENCE_DIR` (outside `$RUN_DIR`) so teardown keeps the files intact.

Follow these proof standards on every verification run:

- Exercise the real user path through the built server and web bundle. Never substitute unit tests or direct SQL writes for a runtime check.
- Capture both the action and the resulting state. Omit secrets and active pairing codes from all evidence, including command lines and screenshots. For mutations, record the request payload, the response body, the live SSE frame when emitted, and a second read-only request that proves SQLite persistence.
- Capture `doctor` JSON output at the start of the run to record the server version, auth mode, and schema version.
- For UI checks, save an ARIA snapshot or rendered HTML check plus screenshots where a browser is available.
- Record the scenario name and feature ID with the artifacts. If a precondition is missing in the seed data, report a failure instead of weakening the check.

## Cleanup

Always stop the instance you launched, even when a check fails:

```bash
node .agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs stop --run-dir "$RUN_DIR"
```

The `stop` command sends `SIGTERM` only to the PID recorded in `<run-dir>/state.json`, waits up to 3 seconds before escalating to `SIGKILL`, and removes `<run-dir>`. It never kills processes by name and never deletes `evidenceDir`.

After `stop` exits `0`, confirm that `<run-dir>` no longer exists and that your proof files remain in `$EVIDENCE_DIR`.

## Helpers

All lifecycle and SSE commands live in `.agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs` (Node 24 ESM, zero external dependencies):

- `launch (--scenario <fresh|onboarded|active-autopilot|manual-review|ready-to-submit|generic-apply> | --from-db <path>) [--port <port>] [--run-dir <dir>] [--evidence-dir <dir>] [--auth-mode <local|token>] [--token <token>] [--submit-url-map <json>]` seeds an isolated SQLite database, starts the built server, verifies `/api/health` and `/`, and writes `<run-dir>/state.json`.
- `doctor --run-dir <dir>` checks PID liveness, `/api/health`, `/` HTML root mount, and `/api/events` initial `connected` frame.
- `sse-probe --run-dir <dir> [--timeout-ms 4000] [--trigger-cmd "<cmd>"] [--max-events <n>]` subscribes to `/api/events`, runs `--trigger-cmd` after `connected` arrives (with `NIGHTSWATCH_BASE_URL` and `NIGHTSWATCH_RUN_DIR` exported), and prints all captured SSE frames as JSON.
- `stop --run-dir <dir>` terminates the recorded PID, removes `<run-dir>`, and confirms `evidenceDir` remains on disk.

`.agents/skills/verify-nightswatch/scripts/extension-live.mjs` loads the unpacked `apps/extension/dist` into Chromium with a fresh profile, pairs it through **Settings** and the options page, opens the posting, and presses the side panel's buttons in order. It never submits. It aborts every request except GET, HEAD, and OPTIONS, reroutes Greenhouse's S3 resume upload to a loopback HTTPS sink, and cancels any `submit` event.

`.agents/skills/verify-nightswatch/scripts/smartrecruiters-oneclick.mjs` seeds a canonical numeric SmartRecruiters posting, starts an isolated server under local provider doubles, verifies live publication UUID matching (`POST /api/extension/match`) and OneClick URL deduplication (`POST /api/jobs/ingest-url`), and drives `extension-live.mjs` against `packages/form-driver/test/fixtures/smartrecruiters-oneclick-apply.html` with `--steps autofill,submit`. Pass `--out-dir <dir>` and optional `--board-token`, `--posting-id`, `--publication-id`, `--company`, `--title`, or `--executable`.

- `--run-dir <dir> --url <page> --evidence-dir <dir> [--steps autofill,next,submit] [--click <name>,...] [--upload sink|block] [--reject-dom-files] [--embed <iframe url>] [--fixture <page.html>] [--playwright <dir>] [--executable <chromium>] [--headed]` writes numbered panel and page screenshots with ARIA snapshots, `fill-reports-after-<step>.json`, `summary.json` (timings, sink receipts, blocked requests, cancelled submits), and for `submit` the sent reports, the SSE frame, and the re-read application. `next` presses `Continue` or `Save and Continue` and runs only with `--fixture`. Branded Chrome 137 and later ignore `--load-extension`, so pass Playwright's cached Chromium as `--executable`. See `./features/extension.md`.

`.agents/skills/verify-nightswatch/scripts/form-driver-live.mjs` drives the Form Driver bundle on a real application page in headless Chrome. It indexes recorded layouts directly. For Gem and other generic layouts use [the extension checklist](features/extension.md#gem-and-other-generic-boards). It never submits. It aborts every request except GET, HEAD, and OPTIONS, and it cancels any `submit` event.

- `--url <page> --board <greenhouse|lever|ashby|workable> (--plan <plan.json> | --run-dir <dir> --application <id>) --evidence-dir <dir> [--answers <answers.json>] [--resume <file.pdf>] [--playwright <dir>] [--channel <chrome|chromium>]` injects `packages/form-driver/dist/form-driver.iife.js` and runs `extract` and `fill`. It writes `fill-report.json`, `extracted.json`, `plan.json`, `summary.json` (pass count, status counts, blocked requests, cancelled submits), and a full-page `fill.png`. Playwright comes from `--playwright` or `NIGHTSWATCH_PLAYWRIGHT`, because the `playwright` package is not a workspace dependency (the server depends only on `playwright-core`).

Run `node .agents/skills/verify-nightswatch/scripts/gmail-fixture.mjs` to serve a loopback IMAP inbox. It prints `{pid, host, port, email, password}` and logs commands except login to stderr. Follow [Gmail](features/gmail.md) to configure the disposable instance and stop the mailbox.

`.agents/skills/verify-nightswatch/scripts/ats-fixture-server.mjs` serves saved real Greenhouse, Lever, Ashby, and Workable application pages on loopback with their widgets played by `packages/form-driver/test/saved-page.ts`. Their submit buttons post here and then show each board's real confirmation.

- `[--port <port>] [--state <file>] [--evidence-dir <dir>]` prints `{pid, baseUrl, urlMap}`. `POST /__fixture/variant` with `{"board":"<board>","variant":"confirm|captcha|no_confirmation"}` switches a board's page. `GET /__fixture/submissions` lists the POSTs received, which also append to `<evidence-dir>/submissions.jsonl`. `GET /__fixture/page/<board>?variant=<variant>` serves a standalone page for `extension-live.mjs --fixture`.

`pnpm run submit:dry-run -- <applicationId>` runs the Submit Runner up to the submit click against `NIGHTSWATCH_DATA_DIR`, refusing every request but GET, HEAD, and OPTIONS, and prints the gate result, `sawCaptcha`, `sawSignIn`, the fill statuses, and a screenshot path. It writes nothing to the database.

`.agents/skills/verify-nightswatch/scripts/desktop-browser-live.mjs --out-dir <dir>` launches an isolated token-protected `manual-review` server, starts `ats-fixture-server.mjs`, connects the built Electron app, and verifies embedded autofill, Settings modal snapshot occlusion, and Mark submitted SQLite persistence with composite `WebContentsView` screenshots.

`.agents/skills/verify-nightswatch/scripts/ios-browser-live.mjs <run-dir> <evidence-dir> [--udid <udid>] [--port <port>] [--skip-build] [--rebuild]` drives the experimental iOS `WKWebView` in-app browser against an isolated token-protected `manual-review` server and `ats-fixture-server.mjs`, verifying the `Beta` card, native view mount, loopback Greenhouse Autofill, and Mark submitted SQLite persistence.
