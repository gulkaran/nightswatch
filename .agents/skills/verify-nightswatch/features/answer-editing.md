# Answer editing

The Answers view at `/apps/<id>/answers` shows every captured form field with a typed editor. Valid edits save automatically. Editable applications are `needs_input` and `working`. Submitted, interviewing, and closed applications are read-only and show what each field held at submit time.

## Sub-features

- `answers-list` loads `fields` from `GET /api/applications/<id>`. Each row pairs a `field` (key, label, kind, required, source, options) with an `answer` (`status`, `value`, `origin`) and a `submittedValue`.
- `answers-editors` renders one editor per field kind:
  - text and textarea inputs.
  - a select for `single_choice`, holding option ids.
  - checkboxes in a fieldset for `multi_choice`.
  - three inputs for a search field: `<label>: text to search`, `<label>: options to accept`, and `<label>: fallback option`.
  - **Yes** and **No** for `boolean`.
  - a `<label>: region` select plus a phone input that validates against the region.
  - a date input.
  - an asset select for `file`.
- `answers-save` saves with `PATCH /api/applications/<id>/fields/<fieldKey>` and a body of `{"value": <AnswerValue> | null}`.
  - The saved answer has `origin: "user"`.
  - The server recomputes `needsInputReason` and emits `application.updated` over `/api/events`.
- `answers-review` labels a `needs_review` draft's button **Mark reviewed** while it is unedited. Clicking it saves the draft unchanged as the user's answer.
- `answers-validate` blocks autosave for a value the field can't hold. For example, `Not a CA phone number` appears under a phone set to region `CA`. Over HTTP, a value of the wrong kind or an option id the field doesn't offer returns HTTP `400`.
- `answers-reset` discards pending typing when you press Escape.
- `answers-readonly` shows each answer as plain text with no editors. `Submitted as <value>` appears only when the page held something different from the answer. The API returns HTTP `409` for a read-only application.

## How to get to it (user POV)

- Open an application from Mission Control or the sidebar and click **Answers** in the **Application sections** navigation rail.
- Navigate directly to `/apps/<id>/answers`.

## Driving it with control-nightswatch

Preconditions:

- Launch an isolated `manual-review` instance with `control-nightswatch.mjs launch --scenario manual-review --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0` with `ok: true`.
- `$BASE_URL` holds the `baseUrl` value from `"$RUN_DIR/state.json"`.

Steps:

- **Read editable fields.** Run `curl -fsS "$BASE_URL/api/applications/app-ramp-senior-fe"`.
  - `readOnly` is `false` and `application.needsInputReason` is `"unresolved_fields"`.
  - `ramp-senior-fe-why` is a `textarea` with `status: "needs_review"`.
  - `ramp-senior-fe-start` holds `{"kind":"text","text":"30 days from offer acceptance"}`.
  - `ramp-senior-fe-salary` is required and `unresolved`.
- **Reject a value of the wrong kind.** Run `curl -sS -w "\n%{http_code}\n" -X PATCH -H "Content-Type: application/json" -d '{"value":{"kind":"choice","optionIds":["1"]}}' "$BASE_URL/api/applications/app-ramp-senior-fe/fields/ramp-senior-fe-salary"`. It returns HTTP `400`.
- **Fill an unresolved field and capture the SSE event.** Run `node .agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs sse-probe --run-dir "$RUN_DIR" --timeout-ms 4000 --trigger-cmd 'curl -fsS -X PATCH -H "Content-Type: application/json" -d "{\"value\":{\"kind\":\"text\",\"text\":\"\$240k base\"}}" "$NIGHTSWATCH_BASE_URL/api/applications/app-ramp-senior-fe/fields/ramp-senior-fe-salary"' > "$EVIDENCE_DIR/field-edit.json"`.
  - `trigger.stdout` holds the `ApplicationField` with `answer: {status: "ready", value: {kind: "text", text: "$240k base"}, origin: "user"}`.
  - An `application.updated` frame names `app-ramp-senior-fe`.
- **Confirm persistence and the reason.** Re-read the detail. The salary answer persisted, and `needsInputReason` is now `"review_before_submit"`. Sending `{"value":null}` puts the field back to `unresolved` and the reason back to `"unresolved_fields"`.
- **Verify read-only enforcement.** Run `curl -sS -w "\n%{http_code}\n" -X PATCH -H "Content-Type: application/json" -d '{"value":{"kind":"text","text":"https://example.com"}}' "$BASE_URL/api/applications/app-vercel-design-eng/fields/question_27182801"`. It returns HTTP `409` with `status: "submitted"`. The field keeps `submittedValue` equal to its answer.
- **Test overlapping edits.** Run `node .agents/skills/verify-nightswatch/scripts/web-live.mjs "$RUN_DIR" "$EVIDENCE_DIR/answers" answers` on a fresh instance. The driver holds the first request while you type and checks the latest answer after reload.
- **Drive the editors in the browser.** Open `$BASE_URL/apps/app-ramp-senior-fe/answers`.
  - The header shows badges `3 fields`, `1 to review`, and `1 required unresolved`.
  - Type into the input with `aria-label="What are your salary expectations?"`. Wait for **Saved** without leaving the field. Reload and check the value.
  - The why-essay card's button reads **Mark reviewed**. Clicking it saves the answer with `origin: "user"`.
  - Open `$BASE_URL/apps/app-vercel-design-eng/answers`. The page shows a **Read-only** badge and the text `No` under `Do you require relocation assistance?`. No editor or **Save** button renders.

## Gotchas

- `PATCH /api/applications/<id>/fields/<fieldKey>` returns only the `ApplicationField`, not the full `ApplicationDetail`.
- Field keys are the platform's ids (`question_68699585`, `veteran_status`) when one exists. Otherwise they are a stable hash, `f_<16 hex>`. URL-encode keys such as `question_68699583[]`.
- A choice value holds option ids, never labels. Read the ids from `field.options.options`.
- Read-only enforcement applies to `submitted`, `screening`, `interviewing`, `post_interview`, `offer`, `rejected`, and `withdrawn` applications.
- In the browser, autosave refreshes the application detail and Mission Control. Wait for **Saved** before you check that the answer persisted.
