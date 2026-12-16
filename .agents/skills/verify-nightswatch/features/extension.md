# Browser extension

The Chrome extension (`apps/extension`, Manifest V3) finishes an application in the person's own browser. It is a thin client with no AI and no database. It pairs with Nightswatch from its options page, matches the open tab to a prepared application, and fills the form through the Form Driver. Every field scrolls into view and is outlined as it fills, so the walk doubles as a review. A field nobody answered is outlined in amber and never guessed. The embedded panel shows missing fields and a tailored PDF preview. The extension never presses Submit.

## Sub-features

- `xt-pair`: the options page takes **Nightswatch address**, **Pairing code**, and **This browser's name**. **Pair** trades the code for a token, kept in `chrome.storage.local`. The status line `#connection-status` polls `GET /api/extension/status` every 3 seconds and reads `Connected to <address> as <name>.`, or says the token was revoked, refused (HTTP `403`, wrong extension id), or unreachable. **Forget this pairing** drops the token.
- `xt-status`: `GET /api/extension/status` returns `{extension: {id, deviceName, pairedAt, lastUsedAt}}` for a paired token and HTTP `401` once Settings revokes it.
- `xt-match` sends the posting and frame URLs to `/api/extension/match`. Verify the company, job title, available location, salary and age, then **Prepare Application** or **Autofill**.
- `xt-frames`: a content script runs in every frame (`all_frames`). Frames report to the service worker, which reads and fills them one task per tab, so a read never races a fill. Reads asked for while a task waits share one read.
- `xt-checklist` shows only missing fields from the current step. An unverified file is distinct from a missing file.
- `xt-autofill`: **Autofill** fills every frame in turn with a visible walk: a blue outline while a field fills, green when it verifies, amber when it needs the person. The notice reads `Filled <n> of <total> fields. <k> need you, outlined in amber.`
- `xt-draft`: **Draft missing answers (<n>)** fills the step and, on the way, sends its page-only fields with no answer to `/api/extension/applications/<id>/draft`. The fill opens each Workday dropdown first, so a dropdown question reaches the drafter with the options it lists and comes back as an option id. A field the drafter leaves unresolved stays amber.
- `xt-attach`: **Autofill** sets the tailored PDF on the file input through a `DataTransfer`. If the page ignores that, the service worker saves the PDF with `chrome.downloads` and sets it through `chrome.debugger` `DOM.setFileInputFiles`, which fires trusted events. If that fails too, the panel opens the PDF in a new tab on click. It never replaces a file the field already holds.
- `xt-multistep`: when the number of form controls in a frame changes, the frame announces it and the panel reads again. Each step's report is kept in `chrome.storage.session`. A report replaces an earlier one only when the fields one shows contain the other's, and a step that shows no fields adds nothing.
- `xt-submitted`: **Mark as Submitted** asks `Did you press the employer's Submit button?`, then **Yes, mark as submitted** posts every kept report. The panel reads `Marked as submitted.` and the app shows the application under Submitted with each field's submitted value.

## How to get to it (user POV)

- Load `apps/extension/dist` unpacked in Chrome (`chrome://extensions`, Developer mode, **Load unpacked**). The options page opens from the extension's details, or from the panel's pairing prompt.
- In Nightswatch, open **Settings > Connections > Browser extension** and click **Pair extension**. Type the code on the options page and press **Pair**.
- Visit a supported posting. Verify the embedded panel opens automatically and that the toolbar reopens it after dismissal.

## Driving it with control-nightswatch

Preconditions:

- Run `pnpm run build`. It builds `apps/extension/dist` last. The driver refuses to start without `dist/manifest.json`.
- Playwright and a Chromium that still honors `--load-extension` are needed. Branded Google Chrome 137 and later ignore that flag, so pass Playwright's cached Chromium with `--executable "$HOME/Library/Caches/ms-playwright/chromium-<n>/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"`, and Playwright's module directory with `--playwright <dir>`.
- Launch from a database with a real profile and a real Greenhouse posting: `control-nightswatch.mjs launch --from-db apps/server/data/nightswatch.sqlite --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`. Pause the daemon with `PATCH /api/runtime`, copy `apps/server/data/bin/tectonic` into `$RUN_DIR/data/bin/`, and route `extract_keywords` and `tailor_resume` to an installed provider.
- Prepare one posting with `POST /api/postings/<id>/prepare` and poll `GET /api/applications/<appId>` until `prepare.status` is `succeeded`. The run spends model usage. Back up `$RUN_DIR/data/nightswatch.sqlite` with `sqlite3 .backup` before any step that submits, and keep the tailored PDF: `stop` removes the run directory and the database stores the PDF's absolute path.

Steps (`L=.agents/skills/verify-nightswatch/scripts/extension-live.mjs`; every run pairs a fresh browser profile from Settings, then opens the panel bound to the tab on the posting):

- **Full flow on Greenhouse.** Run `node $L --run-dir "$RUN_DIR" --url https://job-boards.greenhouse.io/discord/jobs/8942144002 --evidence-dir "$EVIDENCE_DIR/greenhouse" --steps autofill,draft,submit --playwright <dir> --executable <chromium>`.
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
  --steps autofill,draft,next,autofill,next,draft,next,submit \
  --playwright apps/server/node_modules/playwright-core --executable "$CHROMIUM"
```

  Set `CHROMIUM` to the cached executable above. Check `submitted-application.json` for Country and Phone Device Type as choices with option IDs, and `primaryQuestionnaire--q3` with Yes/No options and profile answer `{"kind":"choice","optionIds":["No"]}`. Check the attachment on step two, `verified` for q3 in `fill-reports-after-draft-2.json`, and three steps in `submitted-request-reports.json`.

## Gotchas

- Never press the employer's submit button. The driver aborts every non-GET request except Greenhouse's S3 upload, which it reroutes to a loopback HTTPS sink. It cancels any `submit` event. `next` presses `Save and Continue` and runs only with `--fixture`.
- Greenhouse's uploader waits for the XHR upload progress to reach 100%, so a `route.fulfill` stub never lands. The sink needs `--ignore-certificate-errors` and Chrome's local network access checks turned off, which the driver adds. The uploader also needs about 4 seconds after load before it takes a file.
- Playwright saves downloads under random names, and the debugger hands the page the saved file's name. The driver resets download handling to Chrome's own, into the run's profile folder, so the employer would see `<First>-<Last>-Resume.pdf`.
- The driver operates the extension frame inside the posting.
- Workday's job pages show a Cloudflare check that headless Chromium doesn't pass. Use `--headed` there.
- The Workday page fixture is constructed from notes taken signed in on a real tenant, not saved from a live page, because Workday's steps sit behind account creation. Treat Workday fills as unverified against a live tenant until someone dogfoods one signed in.
- The draft route's answers come from the routed model. Expect it to leave a field unresolved when the profile can't answer it, such as "How did you hear about us?".
- The debugger fallback shows Chrome's "started debugging this browser" bar for a moment. DevTools open on the same tab blocks it with `Close DevTools on this tab, then try again`.
