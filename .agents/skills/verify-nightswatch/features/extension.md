# Browser extension

The Chrome extension (`apps/extension`, Manifest V3) finishes an application in the person's own browser. It is a thin client with no AI and no database. It pairs with Nightswatch from its options page, matches the open tab to a prepared application, and fills the form through the Form Driver. Every field scrolls into view and is outlined as it fills, so the walk doubles as a review. A field nobody answered is outlined in amber and never guessed. The embedded panel shows missing fields and a tailored PDF preview. The extension never presses Submit.

## Sub-features

- `xt-board` verifies a live posting with an isolated synthetic application, a guarded browser and a JSON scorecard.
- `xt-pair`: the options page takes **Nightswatch address**, **Pairing code**, and **This browser's name**. **Pair** trades the code for a token, kept in `chrome.storage.local`. The status line `#connection-status` polls `GET /api/extension/status` every 3 seconds and reads `Connected to <address> as <name>.`, or says the token was revoked, refused (HTTP `403`, wrong extension id), or unreachable. **Forget this pairing** drops the token.
- `xt-status`: `GET /api/extension/status` returns `{extension: {id, deviceName, pairedAt, lastUsedAt}}` for a paired token and HTTP `401` once Settings revokes it.
- `xt-match` sends the posting and frame URLs to `/api/extension/match`. Verify the company, job title, available location, salary and age, then **Prepare Application** or **Autofill**.
- `xt-frames`: a content script runs in every frame (`all_frames`). Frames report to the service worker, which reads and fills them one task per tab, so a read never races a fill. Reads asked for while a task waits share one read.
- `xt-checklist` shows only missing fields from the current step. An unverified file is distinct from a missing file.
- `xt-autofill`: one click disables **Autofill**, shows **Autofilling…** with an inline `.spinner` and `aria-busy="true"`, and walks the frames. Blue marks the current field, green a verified fill and amber a field needing attention.
- `xt-draft`: during Autofill, unanswered page-only fields go to `POST /api/extension/applications/<id>/draft`. Workday dropdowns open first so the drafter sees their options. Unresolved questions stay amber.
- `xt-progressive` fills profile answers and attaches the PDF before drafting, including deterministic resume-bullet fills for Workday `roleDescription` fields even when Workday pre-populated a truncated parse. Other pre-filled page fields that remain unresolved by profile skip AI drafting and stay preserved as user values. The panel counts pending answers and each pending text question has a spinning ring around the crow, excluding `role="spinbutton"` controls.
- `xt-inline` opens the edit history on an AI answer. Send an instruction with **↑** or Enter. **Undo** restores the previous page text while the engine retains the revision.
- `xt-attach`: **Autofill** sets the tailored PDF on the file input through a `DataTransfer`. If the page ignores that, the service worker saves the PDF with `chrome.downloads` and sets it through `chrome.debugger` `DOM.setFileInputFiles`, which fires trusted events. If that fails too, the panel opens the PDF in a new tab on click. It never replaces a file the field already holds, and it recognizes the same application's carried-over filename chip across multi-step Workday flows (`autofillWithResume` to `My Experience`) as verified.
- `xt-multistep`: when the number of form controls in a frame changes, the frame announces it and the panel reads again. Each step's report is kept in `chrome.storage.session`. A report replaces an earlier one only when the fields one shows contain the other's, and a step that shows no fields adds nothing.
- `xt-submitted`: **Mark as Submitted** asks `Did you press the employer's Submit button?`, then **Yes, mark as submitted** posts every kept report. The panel shows a green **Submitted** check and the app shows the application under Submitted with each field's submitted value.
- `xt-reconnect` verifies direct loopback pairing and a **Reconnecting to Nightswatch…** banner after two missed status checks. The prepared application stays on screen.
- `xt-receipt` verifies automatic detection after a submit click, the stored confirmation URL, and the green **Submitted** check after reloading or opening the receipt in a new tab.

## How to get to it (user POV)

- Load `apps/extension/dist` unpacked in Chrome (`chrome://extensions`, Developer mode, **Load unpacked**). The options page opens from the extension's details, or from the panel's pairing prompt.
- In Nightswatch, open **Automation > Connections > Browser extension** and click **Pair extension**. Click **Copy Nightswatch address**. Paste the address into the options page, enter the code and press **Pair**.
- Visit a supported posting. Verify the embedded panel opens automatically and that the toolbar reopens it after dismissal.

## Driving it with control-nightswatch

Preconditions:

- Run `pnpm run build`. It builds `apps/extension/dist` last. The driver refuses to start without `dist/manifest.json`.
- Playwright and a Chromium that still honors `--load-extension` are needed. Branded Google Chrome 137 and later ignore that flag, so pass Playwright's cached Chromium with `--executable "$HOME/Library/Caches/ms-playwright/chromium-<n>/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"`, and Playwright's module directory with `--playwright <dir>`.
- Launch from a database with a real profile and a real posting for the board under test: `control-nightswatch.mjs launch --from-db apps/server/data/nightswatch.sqlite --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`. Pause the daemon with `PATCH /api/runtime`, copy `apps/server/data/bin/tectonic` into `$RUN_DIR/data/bin/`, and route `extract_keywords` and `tailor_resume` to an installed provider.
- Prepare one posting with `POST /api/postings/<id>/prepare` and poll `GET /api/applications/<appId>` until `prepare.status` is `succeeded`. The run spends model usage. Back up `$RUN_DIR/data/nightswatch.sqlite` with `sqlite3 .backup` before any step that submits, and keep the tailored PDF: `stop` removes the run directory and the database stores the PDF's absolute path.

Steps (`L=.agents/skills/verify-nightswatch/scripts/extension-live.mjs`; every run pairs a fresh browser profile from Settings, then opens the panel bound to the tab on the posting):

- **Full flow on Greenhouse.** Run `node $L --run-dir "$RUN_DIR" --url https://job-boards.greenhouse.io/discord/jobs/8942144002 --evidence-dir "$EVIDENCE_DIR/greenhouse" --steps autofill,submit --playwright <dir> --executable <chromium>`.
  - `01` to `03` show the code in Settings, `Connected to ...` on the options page, and the `Revoke <name>` row.
  - `04-panel-matched` shows the tailored PDF and missing fields.
  - After Autofill, check the attachment status and remaining fields.
  - `summary.json` shows `sinkReceived` with the resume's bytes, `blockedRequests: []`, and `submitEventsCancelled: 0`.
  - `submitted-sse.json` holds `application.updated` with `status: "submitted"`, and `submitted-application.json` is the read-back with `submittedValue` set.
- **Debugger fallback.** Use `--reject-dom-files --steps autofill` and check the sink for the trusted upload.
- **Download fallback.** Use `--upload block --steps autofill` and verify the PDF opens for manual download.
- **Embedded form.** Run with `--url "https://discord.com/careers?gh_jid=8942144002" --embed "https://job-boards.greenhouse.io/embed/job_app?for=discord&token=8942144002" --steps autofill`. The tab is a loopback careers page, the match comes from the iframe, and the one report's `frameUrl` is the embed.
- **Workday up to sign-in.** Ingest a real Workday posting with `POST /api/jobs/ingest-url` and Prepare it (`extension_required`). Run with the posting URL, `--click "Apply,Apply Manually" --headed`. The page stops at **Create Account**, and the panel reads `No application form on this page yet. Open the application, signing in if the site asks, and this panel finds the form.` with every button disabled. Never create an account.
- **Workday steps on the constructed page.** Instead of preparing a real posting, launch manual-review and use its already prepared Acme application. Route `draft_answers` to a provider with quota. The seed has no phone. Expect Phone Number to stay unresolved and Phone Device Type to list Home, Mobile and Work without necessarily choosing one. For a positive fill, supply both facts before drafting on a fresh instance:

```bash
PROFILE=$(curl -fsS "$BASE_URL/api/settings" | jq -c '.profile | .phone="+1 415 555 0134" | .summary+=" My phone is a mobile phone."')
curl -fsS -X PATCH -H 'Content-Type: application/json' -d "$PROFILE" "$BASE_URL/api/settings/profile"
node "$L" --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR/workday" \
  --url https://acme.wd5.myworkdayjobs.com/External_Careers/job/San-Francisco-CA/Senior-Software-Engineer_JR2041/apply/applyManually \
  --fixture packages/form-driver/test/fixtures/workday-constructed-apply.html \
  --steps autofill,next,autofill,next,autofill,next,submit \
  --playwright apps/server/node_modules/playwright-core --executable "$CHROMIUM"
```

  Set `CHROMIUM` to the cached executable above. Check `submitted-application.json` for Country and Phone Device Type as choices with option IDs, and `primaryQuestionnaire--q3` with Yes/No options and profile answer `{"kind":"choice","optionIds":["No"]}`. Check the attachment on step two, `verified` for q3 in `fill-reports-after-autofill-3.json`, and three steps in `submitted-request-reports.json`.

- **Workday 5-step Canvas Kit fixture (`autofillWithResume` through Voluntary Disclosures).** Launch a fresh `manual-review` instance under `provider-probe.sh` with `board-provider.mjs` copied as `codex` so zero model quota is spent. Patch the profile with a Canadian address (`Ontario`), phone `+16475128096`, `Computer Science, Minor in Business` education, skills, `https://linkedin.com/in/alexrivera`, and `demographics.hispanicLatino: "no"`, then drive all five steps of `workday-homedepot-apply.html`:

```bash
S=.agents/skills/verify-nightswatch/scripts
"$S/provider-probe.sh" "$EVIDENCE_DIR/probe"
cp "$S/board-provider.mjs" "$EVIDENCE_DIR/probe/codex"
PATH="$EVIDENCE_DIR/probe:$PATH" node "$S/control-nightswatch.mjs" launch --scenario manual-review --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"
node "$S/control-nightswatch.mjs" doctor --run-dir "$RUN_DIR" > "$EVIDENCE_DIR/doctor.json"
BASE_URL="$(node -e 'console.log(JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")).baseUrl)' "$RUN_DIR/state.json")"
PROFILE=$(curl -fsS "$BASE_URL/api/settings" | jq -c '.profile | .location="Kleinburg, ON, Canada" | .phone="+16475128096" | .linkedin="https://linkedin.com/in/alexrivera" | .address={line1:"5 John Henry St",line2:"",city:"Kleinburg",region:"Ontario",postalCode:"L4H 4W1",country:"Canada",county:""} | .education=[{id:"edu-1",school:"McMaster University",degree:"Bachelors",field:"Computer Science, Minor in Business",startDate:"Sep 2021",endDate:"Apr 2026",gpa:"3.9"}] | .skills=["Python","TypeScript","Go","PostgreSQL"] | .demographics=(.demographics + {gender:"male",hispanicLatino:"no"})')
curl -fsS -X PATCH -H 'Content-Type: application/json' -d "$PROFILE" "$BASE_URL/api/settings/profile" > /dev/null
node "$S/extension-live.mjs" --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR/workday-canvas" \
  --url https://acme.wd5.myworkdayjobs.com/External_Careers/job/San-Francisco-CA/Senior-Software-Engineer_JR2041/apply/autofillWithResume \
  --fixture packages/form-driver/test/fixtures/workday-homedepot-apply.html \
  --steps autofill,next,autofill,next,autofill,next,autofill,next,autofill,submit \
  --playwright apps/server/node_modules/playwright-core --executable "$CHROMIUM"
```

  Check `fill-reports-after-autofill.json` (`resumeUpload` verified), `autofill-2` (`phoneNumber--phoneNumber` observed as `6475128096`, `address--countryRegion` as `Ontario`, `source--source` as `LinkedIn`), `autofill-3` (`workExperience-11--startDate`/`endDate` as `date` with zero `Month`/`Year` fields, `workExperience-11--roleDescription` and `workExperience-12--roleDescription` filled deterministically from the tailored or base resume bullets without AI drafting or crow badges, `education-52--fieldOfStudy` as `Computer and Information Science`, `skills--skills` with multiple chips, `socialNetworkAccounts--linkedInAccount` as `https://www.linkedin.com/in/alexrivera`, and `resumeAttachments--attachments` carried over as `verified`), `autofill-4` (rich-text questions extracted with full labels and zero `Select One` options), and `autofill-5` (`personalInfoUS--gender` `Male`, `personalInfoUS--hispanicOrLatino` `No`, `termsAndConditions--acceptTermsAndAgreements` `true`).

- **Check the Workday prompt.** On a fresh Acme seed, run the constructed command above with `--steps autofill` to capture step one. Save `{"value":{"kind":"search_choice","query":"LinkedIn","accept":["LinkedIn Jobs"]}}` with `PATCH /api/applications/app-acme-senior-swe/fields/source--source`. Repeat with `--steps autofill` on the same instance. Require the **LinkedIn Jobs** chip and a verified observation for `source--source`. The page handler requires native `keyCode` 13 from the extension.

### Live board sweep

Use this standalone recipe for any supported source. It replaces the database copy and Prepare steps above. Run `pnpm run build` once from the repository root and use Node 24. Set `CHROMIUM` to Chrome for Testing if necessary. Each invocation creates its own Chrome profile, loopback port, migrated `onboarded` snapshot, paused daemon, prepared posting, test PDF and CLI doubles. The disposable profile includes phone `+14155550199` and LinkedIn `https://linkedin.com/in/alexrivera`. The script checks all three provider paths before it pairs through the options page.

```bash
S=.agents/skills/verify-nightswatch/scripts
node --test "$S/board-guard.test.mjs"
node "$S/verify-board.mjs" --source "$SOURCE" --url "$POSTING_URL" \
  --out-dir "$EVIDENCE_DIR" --title "$TITLE" --company "$COMPANY" \
  --external-id "$EXTERNAL_ID" --board-token "$BOARD_TOKEN" --timeout-ms 45000
```

Only `--source`, `--url` and `--out-dir` are required. Pass the original HTTPS posting URL. For the local sweep, choose one row from the flat array in `/tmp/nightswatch-board-sweep/targets.json` and pass its `source`, `url`, `title`, `company`, `externalId` and `boardToken` verbatim. Give each parallel worker a new output directory outside the repository. The timeout covers the live drive. Launch, pairing, evidence capture and teardown take additional time.

- **Entry.** The driver dismisses cookie dialogs and follows one posting entry action, including “I’m interested” and “Apply for this job online”. It can select “Apply Manually” or acknowledge the “Before you apply” dialog. It reloads a matching posting once if the application is unavailable or the form appears without its launcher. Check `audit.json` for the reload reason. It never signs in, solves a challenge or submits an application.
- **Safety.** The driver cancels submit events and submit clicks, disables native form submission, blocks page service workers and closes WebSockets. External GET, HEAD and OPTIONS requests load the page. POST reads require an explicit GraphQL query in JSON. Every GraphQL batch member must pass and read redirects are refused. Other writes abort or receive a local response. Never retry with the guard removed.
- **Uploads.** Greenhouse’s S3 multipart POST goes to a loopback HTTPS sink for real upload progress and a 201 XML receipt. Check `audit.json` for `sinkReceived` and nonzero bytes. Other uploads receive a generic local receipt. Resume parsers receive an empty JSON object. GraphQL mutations abort, including file assignments. No resume bytes go to an employer.
- **Evidence.** Check `doctor.json`, `audit.json` (pairing, Autofill, request decisions, local application status and teardown), `page.png`, `panel.yml` when present and `scorecard.json`. A completed run can still report an absent form, a login wall, a CAPTCHA or unverified answers. A nonzero exit means the drive or setup failed. Check any evidence already written.
- **Interpretation.** The scorecard compares the extension’s reports with a final read of non-file answers after Autofill. A unique matching DOM value can confirm an answer that was unavailable during parsing. Only the extension can verify file identity. Controls detected without a report are unresolved. Failure snippets retain structural markup up to 600 characters, including pre-fill markup if a widget vanished. A verified resume means local attachment. `uploadRequestObserved` records a mocked upload. The provider double supplies fixed text and leaves unknown choices unresolved. `aiFields.count` counts persisted AI answers. `overlayButtonCount` counts top-document badges and `hostMutations` counts child-list changes inside forms during Autofill, including the employer’s own rendering.

### Gem and other generic boards

- **Prove the tenant match.** Use a prepared, editable Gem application with a previously unseen question and a configured `draft_answers` provider. Get `TOKEN` from [extension pairing](./extension-api.md). Set `GEM_URL=https://jobs.gem.com/<boardToken>/<externalId>` using the actual posting. Check the isolated copy with `sqlite3 -readonly "$RUN_DIR/data/nightswatch.sqlite" "SELECT id, external_id, url FROM job_postings WHERE source='gem'"`. Require `${boardToken.toLowerCase()}:${externalId}` with the job ID's case intact.

```bash
for url in "$GEM_URL" "$GEM_URL/apply" "https://jobs.gem.com/unused-tenant/${GEM_URL##*/}"; do
  curl -fsS -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
    -d "$(jq -nc --arg tabUrl "$url" '{tabUrl:$tabUrl}')" "$BASE_URL/api/extension/match"
done | jq -s . > "$EVIDENCE_DIR/gem-matches.json"
```

  Both real URLs must return `prepared` with the same expected `posting.id` and `application.id`. The unused tenant must return `unknown`. Repeat the positive and wrong-tenant checks with source-specific URLs for Rippling, SmartRecruiters, Workable, Oracle, iCIMS, Jobvite and JazzHR when checking those adapters.

- **Exercise a Gem-style page.** Save the [generic test markup](./form-driver.md#generic-board-checklist) as `$EVIDENCE_DIR/gem.html`. Set `APP_ID` to the matched application ID. Capture the baseline and run one click.

```bash
curl -fsS "$BASE_URL/api/applications/$APP_ID" > "$EVIDENCE_DIR/before.json"
node "$L" --run-dir "$RUN_DIR" --url "$GEM_URL/apply" --fixture "$EVIDENCE_DIR/gem.html" \
  --steps autofill --evidence-dir "$EVIDENCE_DIR/gem" --executable "$CHROMIUM" \
  --playwright apps/server/node_modules/playwright-core
curl -fsS "$BASE_URL/api/applications/$APP_ID" > "$EVIDENCE_DIR/after.json"
```

- **Verify the result.** Check the panel and report for readable sibling labels, one Yes/No question and no `generic:field_N` labels or **Draft missing answers** button. The driver requires the busy spinner and waits for it and progress to clear. Require a successful `draftResponses` entry for this application in `gem/summary.json`, a newly persisted answer in `after.json`, and zero cancelled submits. Compare the typed `observed` values in `gem/fill-reports-after-autofill.json` to the actual text and selected radio in `gem/05-page-autofill.png`. Follow the [DOM checks](./form-driver.md#generic-board-checklist) for ambiguous results.
- **Report coverage accurately.** Repeat without `--fixture` for live SPA coverage. If the write guard blocks Gem's GraphQL POST and the form cannot load, record the live check as blocked and keep the fixture evidence separate.

### Generic application fixture

Use a fresh `generic-apply` seed for each mode. Atlas is a constructed Gem page with a prepared PDF, no saved answers and a Toronto, ON profile. Set `CHROMIUM` to Chrome for Testing as above. Run from the repository root after launch and doctor.

```bash
node .agents/skills/verify-nightswatch/scripts/generic-apply.mjs "$RUN_DIR" "$EVIDENCE_DIR" "$CHROMIUM" change
```

- **Change and drop.** Run `keep` and `change` for a delayed filename chip with the picker retained and cleared respectively. Run `drop` for a synthetic drop after an ignored change.
- **Debugger and refusal.** Run `debugger`, then `reject`. Look for a trusted change on the marked input after both synthetic paths. Only the first shows **✓ Attached**. The refused PDF must read back as `mismatch` with a null observation.
- **Read the form.** Compare the six fields in each report with the open shadow root in `page.aria.yml` and the fixture event log in `summary.json`. Expect the Yes pill selected and the optional password empty. The plain Places input selects Toronto, ON, Canada. The unlinked portaled combobox selects Toronto, ON, Canada in `drop` and Toronto, Ontario, Canada in `debugger`. Require an option click and a verified typed observation in both cases.

### Progressive Autofill and inline chat

Use the local Atlas fixture and Chrome for Testing. Run once with `MODE=change` and again with `MODE=debugger`, using new run and evidence directories each time. The CLI double holds the server's draft open until the driver captures phase one. No model quota or live employer is needed.

```bash
S=.agents/skills/verify-nightswatch/scripts
mkdir -p "$EVIDENCE_DIR"
"$S/provider-probe.sh" "$EVIDENCE_DIR/probe"
cp "$S/atlas-provider.mjs" "$EVIDENCE_DIR/probe/codex"
PATH="$EVIDENCE_DIR/probe:$PATH" node "$S/control-nightswatch.mjs" launch --scenario generic-apply --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"
node "$S/control-nightswatch.mjs" doctor --run-dir "$RUN_DIR" > "$EVIDENCE_DIR/doctor.json"
node "$S/extension-inline.mjs" "$RUN_DIR" "$CHROMIUM" "$MODE"
```

- **Autofill.** Compare `01-drafting.png`, `phase.json` and `pending.json`. Require profile values, salary, consent, a declined EEO choice, the attached PDF and one spinning ring around the crow on **Why Atlas?**. Debugger mode requires a trusted file change after the ignored change and drop.
- **Edit.** After drafting, replace the answer manually, click the crow and send an instruction with **↑**. Compare `exchanges.json` with the edited text, the green outline in `03-revised.png` and the two chat turns. The driver inspects the closed root through Chrome and checks for child-list changes throughout the host form.
- **Undo and reload.** Require the manual text after Undo. Reload the blank fixture, click the crow, and compare the history with `after.json` and the read-only rows in `sqlite.json`. Stop the instance even on failure.

### Connection and confirmation fixtures

Start with a fresh `manual-review` seed and a passing doctor. This standalone path needs no live postings, provider, or Prepare run. Set `CHROMIUM` as above and run the driver from the repository root.

```bash
node .agents/skills/verify-nightswatch/scripts/extension-receipts.mjs "$RUN_DIR" "$EVIDENCE_DIR/receipts" "$CHROMIUM"
```

- **Pair through a proxy.** Verify the Settings address and clipboard equal the direct server address. Enter the proxy URL on the options page. Require a successful direct status probe and `chrome.storage.local.connection.engineUrl` equal to the server URL.
- **Lose and recover connectivity.** The driver returns HTTP 503 and then simulates failed connections in separate runs of two status polls. Check the banner, original resume canvas, Autofill and manual action, then the same view after recovery.
- **Confirm automatically.** The Ramp fixture navigates to a generic thank-you URL without a job ID. The Notion fixture replaces the application with receipt text and a survey at a path without a confirmation keyword. Require a green check on both, on a full reload and in a fresh tab.
- **Confirm manually.** Acme opens on an already completed page with no form. Press **Mark as Submitted**, then **Yes, mark as submitted**. Require `reports: []` in the request and the same green check.
- **Read the evidence.** Compare the submission requests and responses, application read-backs, and `events.json` with the read-only SQLite rows and timings in `summary.json`. The driver serves constructed board documents and blocks external board requests. Never use these submit actions on live employers.

### SmartRecruiters OneClick fixture

SmartRecruiters redirects from canonical numeric posting URLs (`/<company>/<numericId>-<slug>`) to OneClick publication UUID URLs (`/oneclick-ui/company/<company>/publication/<uuid>?dcr_ci=<company>`). Automated Chromium hits DataDome (`geo.captcha-delivery.com`) on live `oneclick-ui` pages, so `verify-board.mjs` proves navigation, live UUID matching (`matchResult: "prepared"`), and DataDome detection (`captchaPresent: true`), while the standalone fixture driver proves full `spl-*` Shadow DOM Autofill end to end.

```bash
node .agents/skills/verify-nightswatch/scripts/smartrecruiters-oneclick.mjs \
  --out-dir "$EVIDENCE_DIR"
```

- **Verify UUID resolution and deduplication.** Read `api-checks.json`. Require `match.status: "prepared"` for the OneClick UUID URL against the stored numeric posting (`bet3651:744000168771535`), `wrongTenant.match: "unknown"` for another company token, and `ingest.status: 200` with `ingest.created: false` when re-ingesting the OneClick URL through `POST /api/jobs/ingest-url`.
- **Verify `spl-*` Shadow DOM Autofill.** Inspect `extension/05-page-autofill.png`, `extension/fill-reports-after-autofill.json`, and `passed.json`. Require all 14 fields `verified`: `confirm-email-input` filled deterministically with the profile email, `spl-form-element_10` (`City`) selected from the slotted `spl-autocomplete` menu, `spl-form-element_12` (`Country code`) read through `<slot name="triggerPrefix">` as `+1`, `spl-form-element_5` (`Phone number`) written as 10 national digits (`4155550199`), `spl-dropzone-file-input-1` (`Resume *`) attached and verified (`✓ Attached`), and `spl-dropzone-file-input-2` (`Easy Apply`) left untouched (`null`).
- **Verify submission.** Inspect `extension/06-panel-submit.png` and `extension/submitted-application.json` for `status: "submitted"`.

## Gotchas

- Never press the employer's submit button. The driver aborts every non-GET request except Greenhouse's S3 upload, which it reroutes to a loopback HTTPS sink. It cancels any `submit` event. `next` presses `Continue` or `Save and Continue` and runs only with `--fixture`.
- Greenhouse's uploader waits for the XHR upload progress to reach 100%, so a `route.fulfill` stub never lands. The sink needs `--ignore-certificate-errors` and Chrome's local network access checks turned off, which the driver adds. The uploader also needs about 4 seconds after load before it takes a file.
- Playwright saves downloads under random names, and the debugger hands the page the saved file's name. The driver resets download handling to Chrome's own, into the run's profile folder, so the employer would see `<First>-<Last>-Resume.pdf`.
- The driver operates the extension frame inside the posting.
- Workday's job pages show a Cloudflare check that headless Chromium doesn't pass. Use `--headed` there.
- Live SmartRecruiters OneClick pages (`/oneclick-ui/company/.../publication/...`) sit behind DataDome (`geo.captcha-delivery.com`), which blocks Playwright Chromium when non-GET requests are aborted. Use `verify-board.mjs` to prove live posting-to-OneClick UUID matching and DataDome detection, and `scripts/smartrecruiters-oneclick.mjs` to prove `spl-*` Shadow DOM autofill without bypassing DataDome.
- `workday-constructed-apply.html` is constructed from notes taken signed in on an earlier tenant, while `workday-homedepot-apply.html` is a sanitized 5-step Canvas Kit fixture derived from live signed-in DOM inspection of `homedepot.wd5.myworkdayjobs.com`. Live Workday employer tenants still sit behind candidate sign-in, so automated runs use these fixtures and live tenant changes require a signed-in browser check without submitting.
- The draft route's answers come from the routed model. Expect it to leave a field unresolved when the profile can't answer it, such as "How did you hear about us?".
- The debugger fallback shows Chrome's "started debugging this browser" bar for a moment. DevTools open on the same tab blocks it with `Close DevTools on this tab, then try again`.
