# Nightswatch verification map

This directory holds the maintained verification recipes for user-facing Nightswatch behavior. Read this index first, then follow the matching feature file.

## Baseline preconditions

- Build the workspace with `pnpm run build` so `apps/server/dist/index.js` and `apps/web/dist/index.html` match the current commit.
- Launch an isolated server with `control-nightswatch.mjs launch` using a disposable `--run-dir` under `/tmp` and an `--evidence-dir` under `artifacts/`.
- Pick the seed scenario named in the feature file (`fresh`, `onboarded`, `active-autopilot`, `manual-review`, `ready-to-submit`, or `generic-apply`).
- Run `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` and require exit code `0` with `ok: true` and `schemaVersion >= 2`.
- Never drive a server process that this verification run did not start.

## Driving conventions

- Start every recipe from a freshly seeded scenario unless its preconditions say otherwise.
- In browser sessions, target ARIA roles, accessible names, and real route paths instead of CSS classes or DOM positions.
- Keep quoted labels, endpoints, application IDs, and flags literal.
- Capture live SSE frames with `control-nightswatch.mjs sse-probe` instead of backgrounding raw `curl` streams.
- Stop the server with `control-nightswatch.mjs stop --run-dir "$RUN_DIR"` after every run, including failed runs. Never remove proof files in `--evidence-dir`.

## Proof and skip reporting

- Record both the user action and the resulting state.
- For state mutations, include a second read-only request that confirms persistence in SQLite.
- For real-time updates, capture the emitted SSE event alongside the triggering HTTP response.
- Include the scenario name, feature ID, and entry point in the verification summary.
- Report any blocked path with the exact command attempted and the unmet precondition.
- Never report a skipped entry point as verified because another path passed.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses four H2 sections in this order:

1. `Sub-features` lists short IDs with one sentence for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with control-nightswatch` starts with `Preconditions:` and uses labeled bullets that pair each action with an exact command and observable result.
4. `Gotchas` lists pitfalls that can waste time or invalidate proof.

## Features

- [macOS desktop](./desktop.md) covers Remote token auth, packaged Local, Dock attention, notifications and sidebar updates.
- [Embedded desktop browser](./embedded-browser.md) covers `/api/applications/<id>/browser/*`, the Electron `WebContentsView` inside Answers, cross-frame Form Driver autofill, snapshot modal occlusion, **Mark submitted**, and `scripts/desktop-browser-live.mjs`.
- [iOS app](./ios.md) covers ad-hoc Simulator builds, Keychain pairing, Discover and Undo persistence, automatic and assisted board guards, the experimental `Beta` `WKWebView` in-app browser (`scripts/ios-browser-live.mjs`), native tabs, appearance switching, and device revocation with `scripts/ios-live.mjs`.
- [Linq, Raven and notifications](./linq.md) covers iMessage setup, contact download, private pairing, assistant routing and prompts, preferences and Gmail alert history.
- [Gmail recruiting feed](./gmail.md) covers selective IMAP sync, automatic stage updates, category filtering, linked emails, editing, hiding, and unhiding with a local mailbox.
- [Interview Prep](./interview-prep.md) covers `/prep/dsa`, `/prep/system-design`, `/prep/<pageId>`, `/api/prep/*` page and diagram CRUD, FTS5 search, catalog lookup, and `prep.updated` SSE updates.
- [Evaluations](./evaluations.md) covers `/agents/evaluations`, `/api/evals/dashboard`, dataset CRUD, evaluation runs, Blind Arena comparisons, leaderboard, and `eval.updated` SSE updates.
- [Mission Control](./mission-control.md) covers daemon pause and resume, live SSE updates, sidebar navigation, and onboarding state.
- [Experience limit](./experience-limit.md) covers profile and onboarding defaults, the Job Discovery slider, the filter trace and re-evaluation in Findings.
- [Dismiss and Dismiss company](./dismiss.md) covers `POST /api/postings/<id>/dismiss`, `POST /api/companies/dismiss`, `POST /api/postings/restore`, the `postings.dismissal_changed` SSE event, HTTP `409` for submitted applications, individual **Recent Findings** dismiss buttons, the undo toast, and the **Dismissed** canvas badge.
- [Auto Prepare and Auto Submit](./auto-prepare-submit.md) covers the **Settings > General** **Applications** switches, the Auto Prepare warning dialog, `PATCH /api/settings` persistence, the poll gate, and the Auto Submit hand-off to the Submit Runner.
- [Submit Runner](./submit-runner.md) covers headless Chrome submission on Greenhouse, Lever, Ashby, and Workable, the five submit gates, the `submit_runs` queue and its outcomes, `POST /api/applications/<id>/submit`, the **Submit** and **Open posting** actions, the canvas **Submission** report and screenshot, `GET /api/submit/outcomes`, `pnpm run submit:dry-run`, and `scripts/ats-fixture-server.mjs`, which serves saved board pages with CAPTCHA and no-confirmation variants.
- [Application canvas](./application-canvas.md) covers breadcrumb navigation, section switching across Job Posting, Resume, and Answers, keyword highlights, and the pipeline trace panel.
- [Prepare](./prepare.md) covers `POST /api/postings/<id>/prepare`, the durable two-job `prepare_jobs` queue, the `capture_form`, `extract_keywords`, `tailor_resume`, and `draft_answers` trace steps, typed answers with platform option ids, the prepared `needsInputReason` values, the **Prepare** buttons, and the live Auto Prepare gate.
- [Form Driver](./form-driver.md) covers [generic React form labels, nameless radios and profile aliases](./form-driver.md#generic-board-checklist), `extract`, `reconcile`, the widget adapters (including Workday's list buttons and prompts), typed fill verification, typeahead settling with an `Other` fallback, fill-until-stable, `check`, and `scripts/form-driver-live.mjs`, which fills a real Greenhouse page in headless Chrome without submitting it.
- [Extension pairing and the engine API](./extension-api.md) covers the **Automation > Connections** **Browser extension** section, the pairing code, `POST /api/extension/pair`, `GET /api/extension/status`, revocation, the origin and token guard on `/api/extension/*`, tab matching for Greenhouse `gh_jid` embeds and Workday apply URLs, profile resolution, page-field drafting, per-question revisions and chat, the extension resume PDF, and marking an application submitted from fill reports.
- [Browser extension](./extension.md) covers [guarded live board sweeps](./extension.md#live-board-sweep), [progressive Autofill, inline edits and Undo](./extension.md#progressive-autofill-and-inline-chat), [shadow forms, location portals and dropzone fallback](./extension.md#generic-application-fixture), options pairing, [tenant-scoped Gem matching](./extension.md#gem-and-other-generic-boards), frame checklists, one-click **Autofill** with spinner, automatic drafting and DOM verification, resume fallbacks, multi-step reports, [loopback migration, reconnects and receipt reloads](./extension.md#connection-and-confirmation-fixtures), **Mark as Submitted**, and guarded Chromium runs with `scripts/extension-live.mjs`.
- [Answer editing](./answer-editing.md) covers the typed field editors, `PATCH /api/applications/<id>/fields/<fieldKey>`, reason recomputation, SSE `application.updated` emission, and HTTP `400` and `409` enforcement.
- [Database scenarios and search](./database-scenarios.md) covers the answer status migration, all six typed seed scenarios, SQLite checkpoint save and restore, and FTS5 knowledge search.
- [Board catalog and board health](./board-catalog.md) covers `GET`, `POST`, and `PATCH /api/boards`, `GET /api/boards/summary`, the **Automation > Connections** **Job boards** section, active-only scan scope, failure cooldown, seen re-scans, and the Mission Control cooling-down badge.
- [Posting lifecycle and retention](./posting-lifecycle.md) covers unseen closes, reopening, board retirement and safety nets, the retention pass and its **Candidate > Job Discovery** field, the `RESTRICT` foreign key, and the **Posting closed** and **This posting is no longer available** canvas states.
- [Common Crawl board harvest](./board-harvest.md) covers `POST /api/boards/harvest`, `pnpm run boards:harvest`, the North America gate, idempotent reruns, and Common Crawl fault tolerance.
- [Pipeline ingestion and providers](./pipeline-ingestion.md) covers ATS and company board polling, first-sync discover-only indexing, single-URL ingestion (`POST /api/jobs/ingest-url`), and CLI provider health (`GET /api/providers`).
- [Resume tailoring and PDF validation](./resume-tailoring.md) covers `POST /api/applications/<id>/tailor` guards, `GET /api/applications/<id>/resume.pdf`, the `apply_resume_edits` stdio MCP server, and `pnpm run tailor`.
- [Resume Composer](./resume-composer.md) covers validated edits, provider switching, conversational undo, SQLite history, `resume_chat.progress`, conflict responses and the diff against the last edit.
- [Company logos](./company-logos.md) covers `GET /api/logos/<domain>`, the logo.dev, Hunter, and favicon fallthrough, the `company_logos` cache, `PUT /api/connections/secrets/logo_dev`, and the **Automation > Connections** **Company logos** section.
- [Onboarding resume conversion and profile research](./onboarding-agents.md) covers `POST /api/onboarding/resume`, `POST /api/onboarding/agents/start`, `GET /api/onboarding/agents`, `GET /api/onboarding/resume.pdf`, `onboarding.agent_updated` SSE streaming, and the collapsible thinking-state agent cards.
- [Profile base resume](./profile-base-resume.md) covers the top-of-Profile **Base resume** section, `.pdf` display naming, collapsible inline PDF preview (`GET /api/onboarding/resume.pdf`), PDF replacement and re-conversion (`POST /api/settings/base-resume`), retry controls, and removal of the Base resume chip from **Documents & stories**.
