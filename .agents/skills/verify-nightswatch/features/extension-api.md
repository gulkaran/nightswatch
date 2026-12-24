# Extension pairing and the engine API

The browser extension talks to Nightswatch through the engine API under `/api/extension/`. You pair a browser from **Automation > Connections > Browser extension**. The section shows a one-time code, valid for 10 minutes, and the extension trades it for its own long-lived token. SQLite stores only the token's SHA-256 hash, and you can revoke each paired browser from the same section. With its token, the extension checks that its pairing still holds. It matches the tab it is on to a stored posting. It drafts answers for form fields the page shows but Prepare never captured. It downloads the tailored resume PDF. It marks the application submitted with the value each field held. Every engine route except pairing needs the extension token, even in `local` auth mode. Only a `chrome-extension://` origin gets CORS headers. A request from any web page origin is refused with HTTP `403`.

## Sub-features

- `ext-pair-code`: `POST /api/connections/extensions/pairing-code` returns `{code, expiresAt}` with HTTP `201`. The code looks like `ABCD-EFGH`, expires 10 minutes after it is issued, and replaces any code issued before it. It sits behind the normal web auth.
- `ext-pair`: `POST /api/extension/pair` with `{"code","deviceName"}` returns `{token, extension}` with HTTP `201`. The code is case-insensitive and works once. A wrong, used, or expired code returns HTTP `401`.
- `ext-list-revoke`: `GET /api/connections/extensions` lists `{id, deviceName, pairedAt, lastUsedAt}` and never includes the token. `DELETE /api/connections/extensions/<id>` deletes the token and returns the remaining list. An unknown id returns HTTP `404`.
- `ext-guard`: the guard checks every `/api/extension/*` request in this order.
  - An `Origin` that isn't a Chrome extension (or isn't the one pinned by `NIGHTSWATCH_EXTENSION_ID`) gets HTTP `403` with no `Access-Control-Allow-Origin`. This includes the app's own origin.
  - An `OPTIONS` preflight from an extension gets HTTP `204` with the CORS headers.
  - A missing token gets HTTP `401` `Pair the extension first`. An unknown or revoked token gets HTTP `401` `This extension token isn't paired`.
  - A request without an `Origin` header, such as curl, passes the origin check and still needs the token.
- `ext-status`: `GET /api/extension/status` returns `{extension: {id, deviceName, pairedAt, lastUsedAt}}` with HTTP `200` for a paired token and updates `lastUsedAt`. After Settings revokes the browser, it returns HTTP `401` `This extension token isn't paired`. The extension's options page polls it for its live connection status.
- `ext-match`: `POST /api/extension/match` with `{"tabUrl","frameUrls","applicationId"?}` tries the tab URL first, then each frame, through the ATS URL parsers. Passing optional `applicationId` enables same-origin recovery on generic URLs and receipt tie-breaking. It returns one of three results.
  - `prepared` returns the posting (including `companyLogoUrl`), the application (status, typed `fields` with answers, and `resumePath`), `resume`, `resumeSource` (`"tailored" | "base" | null`), `companyLogos`, and the candidate `profile`. An application counts as prepared when it is `needs_input` or read-only.
  - `not_prepared` returns the posting, its `applicationId`, and its `prepareStatus`, which are null when the posting has no application yet.
  - `unknown` is returned for anything else.
  - A careers page carrying only `?gh_jid=<id>` matches a Greenhouse posting with that job id on any board. So does the `.../embed/job_app?for=<board>&token=<id>` iframe.
  - A Workday apply URL matches its posting on the same host and site by the last path segment (`<Title>_<JRid>`). It can have any locale, any location segment, and a trailing `/apply/...`.
  - A SmartRecruiters OneClick publication URL (`jobs.smartrecruiters.com` or `careers.smartrecruiters.com`, `/oneclick-ui/company/<company>/publication/<uuid>`, with optional `/apply` or `/confirmation`) resolves its publication UUID to the canonical numeric posting ID via SmartRecruiters' public JSON API when SQLite holds SmartRecruiters postings, caches resolved IDs per fetch implementation, rejects cross-tenant mismatches, and returns `unknown` on 404 or network errors.
- `ext-resolve` uses the same page fields as draft. POST them to `/api/extension/applications/<id>/resolve-profile` and confirm that `pendingAiKeys` contains only unresolved non-sensitive questions, deterministic profile fields are `ready` (including canonical `https://www.linkedin.com/...` URLs, `Confirm your email`, `Country code`, `Province or Territory`, `Field of Study` minor stripping and aliases, `Skills` `multi_choice` search prompts, `previousEmployerAnswer` `Not Applicable` and spaceless company matching, and `workExperience-*--startDate`/`endDate` ISO dates), and the provider probe logs no calls.
- `ext-revise` sends `instruction`, `currentText`, and optional `fieldLabel` to `POST /api/extension/applications/<id>/fields/<fieldKey>/revise`. Verify the saved answer and both turns through the application detail and the same field's `GET .../chat`. Another field must have its own history.
- `ext-draft`: `POST /api/extension/applications/<id>/draft` with `{"fields": FormField[]}` upserts the fields as `source: "page"`. It runs `draftAnswers` and records a `draft_answers` trace step only when at least one requested field still has `origin === null`, emits `application.updated`, and returns those fields in request order.
  - Profile labels such as `Preferred first name` are answered from the profile with no model call.
  - Sending the same fields again makes no provider call.
  - A field whose `source` isn't `page` returns HTTP `400`.
  - A read-only application returns HTTP `409`. An application with no profile also returns `409`.
  - A provider error returns `503` (not installed), `504` (timeout), or `502` (failed).
- `ext-resume`: `GET /api/extension/applications/<id>/resume.pdf` serves the tailored PDF (`inline; filename="<basename>"`, such as `Alex-Rivera-Resume.pdf`) with the token, or returns HTTP `404`.
- `ext-profile-and-aux`: `GET /api/extension/profile` returns `{profile, resume, resumeSource, companyLogos}` with HTTP `200`. `POST /api/extension/postings/<id>/prepare` queues Prepare (`202` queued, `200` unchanged, `404`, `409`). `GET /api/extension/logos/<domain>` serves company logos under extension auth (`200`, `400`, `404`).
- `ext-unsubmit`: `POST /api/extension/applications/<id>/unsubmit` restores a `submitted` application to `needs_input`, clears `submittedAt`, `confirmationUrl`, and `submittedValue`, emits `application.updated`, and returns HTTP `200` (`404` unknown, `409` not submitted). The same shared form routes (`resolve-profile`, `draft`, `fields/<fieldKey>/chat`, `fields/<fieldKey>/revise`, `submitted`, `unsubmit`) also mount under `/api/applications/<id>/browser/*` for the desktop and iOS embedded browsers. See [Embedded browser](./embedded-browser.md).
- `ext-submitted`: `POST /api/extension/applications/<id>/submitted` with `{"reports": FillReport[]}` stores each field's `observed` value as its `submittedValue`. A field that appears in several reports keeps the value of the last report that renders it. A `missing` entry, a stored field that report's page doesn't render, never overwrites a value an earlier step sent. A reported field the application doesn't store is added with `source: "page"` and no answer.
  - The application moves to `submitted`, which locks its fields and resume, and `application.updated` is emitted.
  - A dismissed posting is restored, and `postings.dismissal_changed` is emitted with `dismissedAt: null`.
  - Repeating the call on a submitted application returns HTTP `200`. A retry can fill a missing confirmation URL while preserving the submitted values and timestamp.
  - Any status other than `needs_input` or `submitted` returns HTTP `409`. An unknown id returns `404`.
- `ext-direct`: through a loopback proxy, the code, pair and status responses include the direct `engineUrl`. See the [connection and confirmation fixtures](./extension.md#connection-and-confirmation-fixtures) for the browser check.
- `ext-receipt`: a submitted request accepts `reports: []` and an optional `confirmationUrl`. SQLite stores its normalized URL without tracking parameters or fragments. A tab without a posting ID can match the stored receipt.
- `ext-settings`: the **Browser extension** section in **Automation > Connections** shows the code, polls the list every 2 seconds while the code is showing, and hides the code once a new browser pairs or the code expires. Each paired browser gets a row reading `Paired <when>. Last used <when>.` with a **Revoke** button.

## How to get to it (user POV)

- Open **Automation > Connections** from the sidebar. In **Browser extension**, click **Pair extension**. The code shows in `output` `Pairing code` with buttons **Copy pairing code** and **New code**. Each paired browser has a button named `Revoke <deviceName>`.
- The extension in `apps/extension` calls these routes. Its recipe is `./extension.md`. Drive the routes directly with curl and an `Origin: chrome-extension://<32 letters a-p>` header.

## Driving it with control-nightswatch

Preconditions:

- Run `pnpm run build`, then launch `manual-review` with `control-nightswatch.mjs launch --scenario manual-review --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0` with `schemaVersion >= 20`.
- Set `ORIGIN=chrome-extension://abcdefghijklmnopabcdefghijklmnop`. Leave `NIGHTSWATCH_EXTENSION_ID` unset so any extension id is accepted.
- Playwright drives the Settings steps. It isn't a workspace dependency, so load it from a directory that has it, as `form-driver-live.mjs` does.

The `manual-review` seed holds these applications:

- `app-ramp-senior-fe` is Greenhouse posting `6210` on board `ramp`, with reason `unresolved_fields`.
- `app-acme-senior-swe` is the Workday posting `https://acme.wd5.myworkdayjobs.com/External_Careers/job/San-Francisco-CA/Senior-Software-Engineer_JR2041`, with reason `extension_required` (**Finish in your browser**). It has no fields until the extension captures them.
- Notion Ashby posting `8822` has no application.
- `db:seed` writes a one-page PDF for every seeded tailored resume.

Steps:

- **Show a code in Settings.** In the browser, open **Automation > Connections** and click **Pair extension**. Read the code from `output` `Pairing code`, and save a screenshot plus `ariaSnapshot()` of the `main` region.
- **Pair.** Run `curl -sS -i -X POST -H "Origin: $ORIGIN" -H "Content-Type: application/json" -d '{"code":"<code>","deviceName":"Chrome on verify"}' "$BASE_URL/api/extension/pair"`.
  - The response is HTTP `201` with `token` (`nwx_...`) and an `access-control-allow-origin` header that echoes `$ORIGIN`.
  - Within 2 seconds, the open Settings page hides the code and shows a row with button `Revoke Chrome on verify`.
  - Sending the same code again returns HTTP `401`.
- **Check the pairing.** Run `curl -sS -i -H "Origin: $ORIGIN" -H "Authorization: Bearer $TOKEN" "$BASE_URL/api/extension/status"`. The response is HTTP `200` with `deviceName: "Chrome on verify"` and a non-null `lastUsedAt`. Without the header it is HTTP `401`.
- **Match tabs.** POST each body to `/api/extension/match` with `-H "Authorization: Bearer $TOKEN"`.
  - `{"tabUrl":"https://ramp.com/careers/open-roles?gh_jid=6210"}` and `{"tabUrl":"https://ramp.com/careers","frameUrls":["https://job-boards.greenhouse.io/embed/job_app?for=ramp&token=6210"]}` both return `match: "prepared"` for `app-ramp-senior-fe`, with `resumePath` set and the seeded `profile`.
  - `{"tabUrl":"https://acme.wd5.myworkdayjobs.com/en-US/External_Careers/job/Canada-Toronto/Senior-Software-Engineer_JR2041/apply/applyManually"}` returns `prepared` for `app-acme-senior-swe`.
  - `https://jobs.ashbyhq.com/notion/8822/application` returns `not_prepared` with `applicationId: null`.
  - `https://boards.greenhouse.io/ramp/jobs/9999999` returns `unknown`.
- **Resolve without drafting (fresh manual-review).** Launch with the [provider probe](../SKILL.md#count-provider-attempts), confirm all three paths, and pair. Under `sse-probe`, POST the following body to `/api/extension/applications/app-acme-senior-swe/resolve-profile` with the extension headers.
  ```json
  {"fields":[
    {"key":"first","label":"First name","kind":"text","required":true,"source":"page","options":null},
    {"key":"salary","label":"Desired salary","kind":"text","required":true,"source":"page","options":null},
    {"key":"privacy","label":"I have read the privacy policy","kind":"boolean","required":true,"source":"page","options":null},
    {"key":"marketing","label":"I agree to receive marketing emails","kind":"boolean","required":false,"source":"page","options":null},
    {"key":"why","label":"Why Acme Robotics?","kind":"textarea","required":true,"source":"page","options":null}
  ]}
  ```
  - Expect HTTP 200, `ready` profile answers `Alex`, `250000` (midpoint of $220k–$280k), `true`, `false`, then an unresolved essay. Require `pendingAiKeys: ["why"]`, an `application.updated` frame, matching fields in `GET /api/applications/app-acme-senior-swe`, and an empty `calls.log` even after repeating the POST.
- **Revise one question.** With a working provider or an isolated CLI double that returns structured responses, POST `{"instruction":"Make this more specific","currentText":"I build fleet tools."}` to `/api/extension/applications/app-acme-senior-swe/fields/why/revise` under `sse-probe`. Expect `application.updated` and a ready AI answer whose value matches the response text. GET the same field's `/chat` and check the user instruction and assistant text in order. Repeat with another instruction and expect four turns. Require empty `/fields/first/chat`, the latest answer in application detail and a matching `value_json` in `application_fields`. Check `SELECT field_key,role,content FROM chat_messages WHERE application_id='app-acme-senior-swe' AND field_key IS NOT NULL ORDER BY rowid` on the isolated database. The default fail-closed probe cannot produce successful revisions.
- **Compare the two Answers states.** On a separate `ready-to-submit` seed with a working provider or structured CLI double, pair and repeat resolution for `app-palantir-abp` with the label `Why Palantir?`. Open `/apps/app-palantir-abp/answers`. Require `Alex`, `250000`, privacy **Yes**, marketing **No** and one required unresolved question. Revise `why` with the paired token. Reload and verify the saved text replaces the empty editor, **Submit** appears, and Mission Control shows **Ready for your review**. Check both pages for console errors and obsolete **Needs review** or **Mark reviewed** controls. Leave **Submit** untouched.
- **Draft gap fields.** Under `sse-probe --timeout-ms 300000 --max-events 4 --trigger-cmd "<curl>"`, POST `{"fields":[{"key":"wd-preferred-first-name","label":"Preferred first name","kind":"text","required":false,"source":"page","options":null},{"key":"wd-why-acme","label":"Why do you want to build fleet software at Acme Robotics?","kind":"textarea","required":true,"source":"page","options":null}]}` to `/api/extension/applications/app-acme-senior-swe/draft`.
  - The first field comes back `ready` with `origin: "profile"`. The second comes back `ready` with `origin: "ai"`.
  - The probe captures `application.updated` for `app-acme-senior-swe`.
  - `GET /api/applications/app-acme-senior-swe` shows both fields with `source: "page"` and a new `draft_answers` trace step that names the routed provider.
  - Sending the same request again returns in milliseconds, and the trace step count stays the same.
  - With the provider CLIs on `PATH` this is a real model call (the default `draft_answers` route is codex). Label the evidence with the provider that ran it.
- **Fetch the PDF.** Run `curl -sS -D - -H "Origin: $ORIGIN" -H "Authorization: Bearer $TOKEN" -o resume.pdf "$BASE_URL/api/extension/applications/app-acme-senior-swe/resume.pdf"`. The response is `application/pdf` and `file resume.pdf` reports a PDF.
- **Mark submitted.** Under `sse-probe`, POST `{"reports":[...]}` to `/api/extension/applications/app-acme-senior-swe/submitted`. Build the reports from the application's `fields`, add a page-only field such as `wd-pronouns`, and give `wd-why-acme` a different `observed` in the last report. End with a review-step report that lists every field as `missing` with `observed: null`.
  - The probe captures `application.updated` with `status: "submitted"`.
  - The re-read of `GET /api/applications/app-acme-senior-swe` shows `readOnly: true`, the last rendered value for `wd-why-acme` despite the review step, and `wd-pronouns` stored as a page field.
  - `GET /api/mission-control` lists the app under `submitted`, and Mission Control drops it from **Needs Your Action**.
  - `PATCH .../fields/wd-why-acme` now returns HTTP `409`. Repeating the submit returns `200` with the same `submittedAt`.
- **Show the guard.** Run each request and check the result.
  - `-H "Origin: https://careers.example.com"` with a valid token returns HTTP `403` with no `access-control-allow-origin`, on both `POST` and `OPTIONS`. `-H "Origin: $BASE_URL"` returns `403` too.
  - With no `Authorization` header, the response is HTTP `401` `Pair the extension first`, even though the instance runs in `local` auth mode.
  - In the browser, a page on `http://localhost:<port>` that calls `fetch("http://127.0.0.1:<port>/api/extension/match")` fails with `TypeError: Failed to fetch`.
- **Revoke.** In Settings, click `Revoke Chrome on verify`. The row disappears, `GET /api/connections/extensions` returns `{"extensions":[]}`, and the old token gets HTTP `401` `This extension token isn't paired` on status, match, and the PDF.

## Gotchas

- The engine routes skip the instance's own auth middleware. In `--auth-mode token`, the instance token does not open `/api/extension/*`, and the extension token does not open any other route.
- A curl request with no `Origin` header is allowed through the origin check, so always send `Origin: $ORIGIN` when you want to prove the CORS headers. Chrome always sends `Origin` on an extension's cross-origin fetch.
- `NIGHTSWATCH_EXTENSION_ID` pins one extension id (32 letters `a` to `p`). When it is set, every other `chrome-extension://` origin gets `403`.
- Issuing a new code spends the old one. Two browsers pairing at once need two codes in turn.
- Workday matching needs the same host and site (`acme.wd5.myworkdayjobs.com/External_Careers`), ignores the locale and location segment, and compares only `<Title>_<JRid>`. Another tenant with the same job slug returns `unknown`. The `/details/` URL shape is not parsed yet.
- The `application.updated` frame from a draft carries the application's existing `updatedAt`, because drafting changes fields, not the application row.
- The draft and submitted routes accept at most 100 fields and 50 reports per request.
