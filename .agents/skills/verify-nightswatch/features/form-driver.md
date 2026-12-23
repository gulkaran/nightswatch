# Form Driver

The Form Driver (`packages/form-driver`) fills an application form in a real page through the DOM alone. It reads the frame's form into typed fields, pairs them with the schema Prepare stored, writes each answer through an `Actuator`, and reads every field back into a `FillReport`. The report gives each field a status of `verified`, `mismatch`, `missing`, or `unresolved`, plus the typed value the page holds. It never clicks submit itself. The extension imports it in its content script. The Submit Runner injects its browser bundle, `packages/form-driver/dist/form-driver.iife.js`, which sets `globalThis.NightswatchFormDriver`, and drives it through the serializable entry points in `remote.ts`.

## Sub-features

- `fd-extract`: `extract(doc, layout)` reads only the board's form root.
  - `layoutForSource(source)` selects a recorded layout or `GENERIC_BOARD_LAYOUT`. Generic forms can derive keys from labels found beside ancestor wrappers and group nameless radios by question.
  - A job-alert form, or a control owned by one through `form=`, is never read.
  - A frame without the form returns `null`.
  - A lone text-like control is named by its own label before any group around it. Radios and checkboxes take their group's label.
  - Workday's form root is the step on screen (`applyFlow*Page` other than `applyFlowPage`). Its sign-in step is not one, so its email and password are never read.
  - Workday's `controlKey` prioritizes `[data-fkit-id]` before `name` and `id`, keeping repeated `workExperience-*` and `webAddress-*` cards distinct.
  - For `button[aria-haspopup="listbox"]`, `ownLabel` ignores placeholder `aria-label` values (including trailing `Required`) and values matching the button's current text, so Workday rich-text `<fieldset><legend>` questions win before and after selection. `hasRequiredMark` also recognizes `<abbr title="required">` and `.requiredAsterisk`.
  - Workday `skills--skills` prompts extract as `multi_choice` search prompts.
- `fd-reconcile`: `reconcile(schema, pageFields)` pairs fields by key, then by a label that is unique on both sides.
  - Generic layouts also match unique, compatible aliases for stored `source: "profile"` fields, including resume uploads.
  - A pair only forms when the page's widget can hold the stored kind.
  - A paired field is required when either side requires it.
  - A page-only field is a gap. A stored field the page doesn't render is absent.
  - A stored field whose answer the page's widget can't hold (for example a stored phone answer on a plain text box) becomes a gap, and `fill()` sends it to the `draft` hook again in the page's shape.
- `fd-widgets`: an adapter for each widget writes a typed value and reads one back. The widgets are native inputs, textareas, selects, radio and checkbox groups, button groups, react-select comboboxes, search typeaheads, intl-tel-input phones, dates, Workday composite `date_sections` spinbuttons (`dateInputWrapper`), file uploads (including Greenhouse's uploader and Workday's `resumeUpload` and `attachments-FileUpload` uploaders), Ashby Yes and No buttons, Workday dropdowns that are a `button[aria-haspopup="listbox"]`, and Workday prompts that search on Enter and keep each pick as a `selectedItem` chip.
  - An uploader's field counts only the file name the uploader shows. A file left on its input that the page never took reads as empty. Workday's `resumeUpload` field stays extractable and verifiable even after Workday removes its `<input type="file">` post-upload.
  - A plain phone text input beside a sibling `+1` country-code picker or chip (such as Workday `Canada (+1)` or SmartRecruiters `spl-phone-field` across Shadow DOM) writes 10 national digits (`6475128096`) and verifies by national digits.
  - Slotted Shadow DOM controls (`isRendered`, `textWithout`, `optionText`) walk `assignedSlot` to respect hidden shadow wrappers (`display: none`) and read flattened `<slot>` text without splitting Lit comment-delimited tokens such as `+<!--lit-->1`.
  - Workday dropdowns strip placeholder `"Select One"` from static offered options.
  - A prompt counts only its chips. Text typed into its search box is not an answer. Workday prompt options are scoped to `[data-automation-id="activeListContainer"] [data-automation-id="promptOption"]` so other fields' chips never match. Single-choice prompts accept Enter auto-commit (`Field of Study`), `multi_choice` prompts loop across `accept` values with parenthetical label matching (`Python` matching `Python (Programming Language)`), and dismissal sends an outside click on `document.body` when `Escape` leaves the popup open.
  - Pressed keys carry the legacy `keyCode` and `which`, because Workday's prompts act on Enter only when `keyCode` is 13.
- `fd-verify`: values are compared as typed values, never as display text and never by containment.
  - A Canadian phone reads back as `{"region":"CA"}` even though the widget shows `+1`.
  - A school answer of `accept: ["McMaster"]` never takes "McMaster University".
- `fd-typeahead`: the driver types the query and waits for the listbox to settle, with a timeout. It then takes an option whose normalized label is in `accept`, falls back to `fallbackOptionLabel`, and otherwise reports `unresolved`.
- `fd-stable`: `fill()` repeats while writes reveal new fields, up to `maxPasses` (default 5). Gaps go to the `draft` hook. `passes` and `stable` are in the report. A promise the `onStep` hook returns holds the walk until it settles, which is how the extension paces its visible walk.
- `fd-check`: `check(plan)` reports the form against the plan without writing anything, with `passes: 0`. The extension's side panel reads pages with it.
- `fd-confirm`: `isConfirmed(doc, layout)` checks the board's recorded confirmation markers.
  - Greenhouse uses the `/confirmation` route.
  - Lever uses `/thanks` and `[data-qa="msg-submit-success"]`.
  - Ashby uses `.ashby-application-form-success-container`.
  - Workable uses its success sentence.
  - Workday has no recorded marker, so it never reads as confirmed.
- `fd-blockers`: `detectBlocker(doc)` reports a rendered hCaptcha, reCAPTCHA (not its invisible badge), Cloudflare Turnstile, or DataDome (`captcha-delivery.com` frame or full-page restriction when no form controls render) challenge as `captcha`, and a sign-in or account form as `login_wall`. It checks only what is rendered, so callers check again after a submit click.
- `fd-remote`: `probeForm`, `fillThroughBridge`, and `probeConfirmation` let a driver outside the page (the Submit Runner) read the form, fill it, and read the confirmation with serializable values only. Trusted clicks, keys, and file uploads go through page global `__nightswatchBridge`, and gaps are drafted through `__nightswatchDraft`.

## How to get to it (user POV)

- The extension's **Autofill** runs it, drafts gaps and attaches the resume in one click. See `./extension.md`. The Submit Runner calls it on automatic boards. See `./submit-runner.md`.
- Developers drive it with `scripts/form-driver-live.mjs` against a real posting. The script reads its plan from a launched instance's `GET /api/applications/<id>` or from a plan file.

## Driving it with control-nightswatch

Preconditions:

- Run `pnpm run build`. Check that `packages/form-driver/dist/form-driver.iife.js` exists.
- Playwright and Google Chrome are installed. Playwright is not a workspace dependency. Pass its module directory with `--playwright <dir>` or `NIGHTSWATCH_PLAYWRIGHT`. For example, `npx -y playwright@latest --version` leaves it under `~/.npm/_npx/<hash>/node_modules/playwright`.
- Launch an `onboarded` instance with a `PATH` that leaves out the provider CLIs, so Prepare spends no model usage: `PATH=/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin node .agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs launch --scenario onboarded --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0`, and `GET /api/providers` reports every provider with `installed: false`.

Steps:

- **Capture a real schema.** Ingest a live Greenhouse posting with `curl -fsS -X POST -H "Content-Type: application/json" -d '{"url":"https://job-boards.greenhouse.io/discord/jobs/8942144002"}' "$BASE_URL/api/jobs/ingest-url"`, then queue it with `curl -fsS -X POST "$BASE_URL/api/postings/<postingId>/prepare"`.
  - Poll `GET /api/applications/<appId>` until `prepare.status` is `failed`.
  - `capture_form` is `succeeded` and `extract_keywords` failed for lack of a CLI.
  - `fields` holds the captured schema with every answer `unresolved`.
- **Fill the live page.** Write an answers file such as `{"first_name":{"kind":"text","text":"Ada"},"phone":{"kind":"phone","e164":"+14165550134","region":"CA"},...}` keyed by the captured field keys. Then run `node .agents/skills/verify-nightswatch/scripts/form-driver-live.mjs --url <posting URL> --board greenhouse --run-dir "$RUN_DIR" --application <appId> --answers answers.json --resume <file.pdf> --evidence-dir "$EVIDENCE_DIR/live" --playwright <dir>`.
  - `summary.json` shows `submitEventsCancelled: 0` and `confirmed: false`.
  - `blockedRequests` lists only aborted non-GET requests, such as the resume's S3 upload.
  - `fill-report.json` holds one entry for each field.
  - `fill.png` shows the filled form.
- **Check typed verification.** In `fill-report.json`, check these fields:
  - `phone` is `verified` with `observed: {"kind":"phone","e164":"+14165550134","region":"CA"}`, while the screenshot shows the Canadian flag and `+1`.
  - Choice fields are `verified` with the stored Greenhouse option ids.
  - A `null` answer on a blank optional field is `verified` with `observed: null`.
  - `candidate-location` is captured from the API's `location` as a search choice, so it pairs with the page's typeahead by key and is never a gap.
- **Check the typeahead and fallback.** First run with `"f_9f9c02162a6ae191":{"kind":"search_choice","query":"McMaster","accept":["McMaster University"],"fallbackOptionLabel":"Other"}`. Then run again with an unlisted school.
  - The first run observes `McMaster University`. The second run observes `Other`. Both are `verified`.
  - A gap that the answers file covers, such as `gdpr_demographic_data_consent_given`, is answered through the `draft` hook and shows in `drafted`.
- **Clean up.** Run `control-nightswatch.mjs stop --run-dir "$RUN_DIR"`.

- **Exercise the conditional school question in Chrome.** Start [the ATS fixture server](./submit-runner.md) and export `NIGHTSWATCH_PLAYWRIGHT` per [Local Playwright drivers](../SKILL.md#local-playwright-drivers). Only the opt-in saved Greenhouse page adds this synthetic question. Discord itself has no such follow-up.

```bash
E="$EVIDENCE_DIR"
F="$FIXTURE"
S=.agents/skills/verify-nightswatch/scripts
jq '{fields: map({field:.,answer:{status:"unresolved",value:null,origin:null}})}' packages/form-driver/test/fixtures/greenhouse-discord-8942144002.schema.json > "$E/plan.json"
echo '{"f_9f9c02162a6ae191":{"kind":"search_choice","query":"Wilfrid Polytechnic","accept":["Wilfrid Polytechnic"],"fallbackOptionLabel":"Other"},"question_70000001":{"kind":"text","text":"Wilfrid Polytechnic"}}' > "$E/answers.json"
node "$S/form-driver-live.mjs" --board greenhouse --url "$F/__fixture/page/greenhouse?school=other" --plan "$E/plan.json" --answers "$E/answers.json" --evidence-dir "$E/school" --channel chrome
```

  Expect two stable passes in `school/summary.json`. In `school/fill-report.json`, the school reads back `Other` and the newly revealed `question_70000001` reads back `Wilfrid Polytechnic`, both `verified`.

### Generic board checklist

- **Use the extension path.** `form-driver-live.mjs` looks up `BOARD_LAYOUTS` directly. For Gem, follow [the tenant match and Autofill recipe](./extension.md#gem-and-other-generic-boards) with a provider available. Verify `POST /api/extension/match` resolves the lowercased tenant prefix plus the original job ID and rejects a different tenant. Use a profile with a known first name and explicit work authorization.
- **Build the fixture.** Copy the Gem-style markup from the extraction regression test into the evidence directory.

```bash
sed -n '/it("reads Gem-style sibling span labels/,/const form = extract/p' packages/form-driver/test/extract.test.ts |
  sed -n '/<main>/,/<\/main>/p' > "$EVIDENCE_DIR/gem.html"
test -s "$EVIDENCE_DIR/gem.html"
```

- **Inspect extraction.** Require First name, Resume and Why this role? from sibling spans outside the input wrappers without `label[for]`. The required authorization question must be one `single_choice` with Yes and No, even though neither radio has a name. Reject `generic:field_N` labels, two separate radio fields or an option used as the question.
- **Check aliases.** On a second run change First name to Given name and Resume to Upload Resume (PDF, DOCX). Verify they still pair to the stored profile keys. A cover letter, duplicate candidate labels or a custom question must never receive the resume or profile answer through alias matching.
- **Check the DOM.** One **Autofill** click must show the busy spinner, draft the new question and return to idle. Compare the page screenshot and the report's typed read-back against the known name, drafted textarea text and exactly one checked radio matching the profile. Require `verified` with non-null `observed` for each expected fill. If the screenshot is unclear, inspect `input.value`, `textarea.value`, radio `.checked` and `input.files` in the guarded browser before teardown. A persisted answer alone cannot prove a DOM write. Leave unknown facts unresolved.

## Gotchas

- Never let the page submit. The script aborts every request other than GET, HEAD, and OPTIONS, and it cancels any `submit` event. Keep both guards when you extend it.
- The script blocks Greenhouse's S3 upload, so the resume reports `mismatch` with `The upload didn't finish within 6000 ms`. This is expected. The jsdom suite covers the landed upload with markup taken from Greenhouse's client bundle.
- Greenhouse hides intl-tel-input's own country button. The driver picks the country in the board's `#country` picker by the option's flag, not by its `Canada +1` text.
- The fixtures in `packages/form-driver/test/fixtures/` are real saved pages with their scripts removed. `test/widgets.ts` emulates react-select, intl-tel-input, the Greenhouse uploader and the Ashby buttons. The fixture server displays filenames on Ashby, Lever and Workable after a change event delivers a nonempty file. It also adds the opt-in "Other" follow-up question.
- Ashby and Workable confirmation markers come from their client bundles, not from real submissions.
- Two Workday fixtures live in `packages/form-driver/test/fixtures/` and run in `test/workday.test.ts` with `runScripts: "dangerously"`. `workday-constructed-apply.html` is constructed from notes taken signed in on `nvidia.wd5.myworkdayjobs.com`. `workday-homedepot-apply.html` is a sanitized 5-step Canvas Kit fixture derived from live signed-in inspection of `homedepot.wd5.myworkdayjobs.com` (`applyFlowAutoFillPage`, `applyFlowMyInfoPage`, `applyFlowMyExpPage`, `applyFlowPrimaryQuestionsPage`, `applyFlowVoluntaryDisclosuresPage`). `smartrecruiters-oneclick-apply.html` is a sanitized SmartRecruiters OneClick `spl-*` Shadow DOM fixture derived from live DOM inspection of `jobs.smartrecruiters.com/oneclick-ui/...` and is driven by `scripts/smartrecruiters-oneclick.mjs`.
- `pnpm --filter @nightswatch/form-driver run test` takes about 20 seconds, because jsdom resolves styles slowly on Lever's 3,301-option select.
