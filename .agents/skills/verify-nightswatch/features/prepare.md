# Prepare

Prepare gets one posting ready to submit. It extracts keywords and tailors the resume. On boards with a form API, it also captures the form and drafts typed answers. Jobs come from the **Prepare** buttons and, while Auto Prepare is on, from every new filter-passing posting a poll finds. A durable `prepare_jobs` queue runs at most two jobs at once and survives restarts. A prepared application moves to **Needs Your Action** with one of these reasons:

- `review_before_submit` for boards with a form API.
- `extension_required` for boards without a form API when Auto Submit does not take over.
- `unresolved_fields` when a required field has no answer.

Prepare never submits anything.

## Sub-features

- `prepare-enqueue`: `POST /api/postings/<id>/prepare` creates the application if needed and queues it.
  - Returns HTTP `202` with `prepare.status: "queued"`.
  - Returns HTTP `200` unchanged while the job is queued, running, or succeeded.
  - Returns HTTP `409` for a dismissed posting or a read-only application, and `404` for an unknown posting.
- `prepare-queue`: runs at most two jobs at once, oldest `queued_at` first.
  - A dismissed posting's job stays `queued` and waits until the posting is restored.
  - A job that was `running` at shutdown goes back to `queued` on startup.
  - A `failed` job queues again on the next Prepare.
- `prepare-stages` writes one trace step for each stage:
  - `capture_form` on boards with form APIs.
  - `extract_keywords`, `skipped` when the posting already has keyword spans.
  - `tailor_resume`, `skipped` when a tailored PDF exists.
  - `draft_answers` on boards with form APIs, without company research.
- `prepare-capture-form` decides where the form comes from:
  - Greenhouse is read with `?questions=true` plus the shared degree and discipline lists.
  - Ashby is read through its public GraphQL `ApiJobPosting`.
  - Workable is read through `/api/v1/jobs/<shortcode>/form`.
  - All three give fields `source: "api"` with the platform's option ids.
  - Lever and assisted boards skip capture and drafting. Expect no fields until the page is read.
- `prepare-draft-answers` runs three passes, profile rules first:
  1. Profile rules answer contact, links, location, education, EEO (the decline option), work authorization, and sponsorship.
  2. A sensitive gate stops EEO, government ID, authorization, sponsorship, and residence questions from ever reaching the model. The profile answers them, or they stay `unresolved`.
  3. One model call drafts the rest. It is limited to each choice field's option ids and may reply `unresolved`. Every valid answer, including an essay, is ready.
- `prepare-auto`: a poll after first sync queues each new passing posting while Auto Prepare is on and reports them in `queuedPrepareIds`. With Auto Prepare off, nothing is queued.
- `prepare-ui` shows the job state in three places:
  - Each **Recent Findings** row has button `Prepare <title>` and a **Queued**, **Preparing**, or **Prepare failed** badge.
  - The canvas **Application context** card has button **Prepare** or **Prepare again**, with the last error.
  - The sidebar **Working** group shows **Queued to prepare**, then the running stage (such as **Tailoring resume**), or **Prepare failed**.

## How to get to it (user POV)

- Hover a row under **Recent Findings** on `/` and click **Prepare <title>**.
- Open `/apps/<id>` and click **Prepare** (or **Prepare again** after a failure) in the context card.
- Turn on **Auto Prepare** in **Settings > General** and click **Scan now**.
- Call `POST /api/postings/<id>/prepare`.

## Driving it with control-nightswatch

Preconditions:

- Build the workspace with `pnpm run build`.
- Launch with `--from-db` on a database whose findings include real Greenhouse postings. Seeded postings carry made-up job ids, so their `capture_form` step fails against the real ATS.
- Set `NIGHTSWATCH_TECTONIC_BIN` when Tectonic is not on `PATH`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0` with `schemaVersion >= 19`.
- `GET /api/providers` shows an authenticated CLI for the `extract_keywords`, `tailor_resume`, and `draft_answers` routes in `GET /api/settings` `modelRoutes`. Move a stage to a provider with quota left with `curl -fsS -X PUT -H "Content-Type: application/json" -d '{"provider":"codex","model":"<model>","thinkingLevel":"medium"}' "$BASE_URL/api/settings/model-routes/tailor_resume"`.

Steps:

- **Queue from the UI.** Open `$BASE_URL/`, hover a Greenhouse finding, and click **Prepare <title>**.
  - The `POST /api/postings/<id>/prepare` response is HTTP `202` with `{applicationId, prepare: {status: "queued", attempts: 0}}`.
  - The row badge reads **Queued**, then **Preparing**.
  - `GET /api/mission-control` lists the application in `working` with `prepareStatus` set to `queued` or `running`.
- **Queue over HTTP with SSE.** Run `node .agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs sse-probe --run-dir "$RUN_DIR" --timeout-ms 8000 --trigger-cmd 'curl -fsS -X POST "$NIGHTSWATCH_BASE_URL/api/postings/<postingId>/prepare"' > "$EVIDENCE_DIR/prepare-sse.json"`.
  - The output holds `application.updated` frames with `status: "working"`.
  - Posting again while the job runs returns HTTP `200` with the same job.
- **Follow the run.** Run a second `sse-probe` with no trigger and `--timeout-ms 420000`. It captures `tailor.trace_updated` frames, and then an `application.updated` frame with `status: "needs_input"` when the job settles.
  - Poll `GET /api/applications/<appId>` until `prepare.status` is `succeeded` or `failed`.
  - A success on a board with a form API has trace steps `capture_form`, `extract_keywords`, `tailor_resume`, and `draft_answers`, and a `needsInputReason`.
  - `GET /api/applications/<appId>/resume.pdf` returns `application/pdf`.
- **Compare form sources (separate seeds).** Use the launch and doctor steps for each seed. Compare new trace IDs with the pre-run detail, since seeded applications already have traces.
  - On fresh `manual-review`, POST `/api/postings/job-acme-senior-swe/prepare` before sending page fields. Require HTTP 202, then a successful `app-acme-senior-swe` detail with `extension_required`, empty fields, and no new capture or draft step.
  - On fresh `ready-to-submit`, clear the Discord essay via `PATCH /api/applications/app-discord-data-eng/fields/question_39233357002` with `{"value":null}`. Confirm it is unresolved. POST `/api/postings/job-discord-data-eng/prepare`. Use the live Greenhouse API while available or replay the saved `apps/server/src/prepare/testdata/greenhouse-discord-*.json` responses at the fetch boundary. Use an authenticated provider or a structured CLI double for drafting. Expect successful capture and draft steps, API fields and a new ready AI essay. With the saved responses, Discipline expands from 9 to 72 options. The seed also retains one page-only consent field. Before and after Prepare, require `sqlite3 -readonly "$RUN_DIR/data/nightswatch.sqlite" 'SELECT count(*) FROM company_briefs'` to return zero. Do this before extension revision, which can fetch a brief.
- **Check the typed answers.** Read `fields` in the detail.
  - Choice answers are `{"kind":"choice","optionIds":[...]}` using ids from `field.options.options`.
  - Greenhouse conditional follow-ups such as `If located in the US, in what city and state do you reside?` are fields of their own.
  - `School` is a search field answered with `search_choice` and `fallbackOptionLabel: "Other"`. `Degree` and `Discipline` carry Greenhouse education ids.
  - Compliance questions (`VeteranStatus`, `Race`, `Gender`) pick the decline option with `origin: "profile"`.
  - No authorization, sponsorship, or EEO field ever has `origin: "ai"`.
- **Recover from a failure.** A failed job has `prepare.status: "failed"` and `prepare.error`, and the application stays `working`.
  - The context card shows **Prepare again** above the error.
  - Clicking it, or posting again, returns HTTP `202` with `attempts` one higher.
  - Finished stages come back `skipped`, so only the failed work reruns.
- **Show the Auto Prepare gate.** These steps spend no model usage.
  - Launch a second `--from-db` instance with a `PATH` that leaves out the provider CLIs, for example `PATH=/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin`. `GET /api/providers` then reports every provider with `installed: false`.
  - If `select first_sync_completed from runtime_state` prints `0`, run `POST /api/scan` once. It only indexes (`isFirstSync: true`, `queuedPrepareIds: []`).
  - Label this step as precondition setup in the evidence. Delete three passed postings that have no application for one board, so the next poll finds them again: `sqlite3 "$RUN_DIR/data/nightswatch.sqlite" "delete from job_postings where id in (select p.id from job_postings p left join applications a on a.job_posting_id = p.id where a.id is null and p.filter_verdict = 'passed' and p.closed_at is null and p.dismissed_at is null and p.board_id = '<board>' limit 3)"`.
  - With `autoPrepare: false`, `POST /api/scan` reports `discoveredCount: 3`, `passedCount: 3`, `createdApplicationIds: []`, and `queuedPrepareIds: []`. `select count(*) from prepare_jobs` prints `0`.
  - Delete three postings from another board, then run `PATCH /api/settings` with `{"autoPrepare":true}`. Scan again with the scan as an `sse-probe` trigger.
  - `queuedPrepareIds` lists three ids, and the probe shows an `application.updated` frame for each.
  - `GET /api/mission-control`, read right after, shows two of the ids with `prepareStatus: "running"` and one with `"queued"`. All three then fail at `extract_keywords` with `CLI binary "<provider>" is not installed`, and the sidebar reads **Prepare failed**.

- **Observe the first provider invocation.** Launch ready-to-submit with the [provider probe](../SKILL.md#count-provider-attempts) and both automation switches off. Ingest a new live Greenhouse posting that passes filters, for example `curl -fsS -X POST -H 'Content-Type: application/json' -d '{"url":"https://job-boards.greenhouse.io/brex/jobs/8815495002"}' "$BASE_URL/api/jobs/ingest-url"`. Check `GET /api/mission-control` for its title and null prepare status. Require `test ! -s "$EVIDENCE_DIR/probe/calls.log"` before Prepare. Run the [web driver](../SKILL.md#local-playwright-drivers) with `prepare "Senior Software Engineer, Backend (Product Engineering)" "Brex, 1 role"`, substituting the current title and company label. Require HTTP 202, then a nonempty log and a failed `extract_keywords` step with the probe error in the application detail. Retries can add lines. A prefilled seed can reuse all stages and makes a poor positive control.

## Gotchas

- Prepare spends real subscription usage. On a live Greenhouse posting, codex took 2.5 to 4 minutes to tailor and about 11 seconds to draft answers.
- A provider over quota fails its stage, and the job is marked `failed`. Reroute the stage and click **Prepare again**. Work that already finished is reused.
- Seeds hold no `prepare_jobs` rows, so launching a scenario never starts model work.
- The queue does not follow the daemon state. Pausing the daemon stops polls, not Prepare jobs that are already queued.
- `needsInputReason` updates after every field edit. Resolving the last required field turns `unresolved_fields` into the board's own reason.
- Never click submit on a real employer's form. Prepare stops at `needs_input`, and nothing reaches the employer.
