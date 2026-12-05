# Answer editing

Answer editing lets you review and update prefilled application answers at `/apps/<id>/answers` on editable applications (`needs_input` and `working`) while blocking edits on submitted, interviewing, and closed applications.

## Sub-features

- `answers-list` loads all stored questions, field types, required flags, and current values for an application.
- `answers-save` persists an updated answer through `PATCH /api/applications/<id>/answers/<answerId>` and emits `application.updated` over `/api/events`.
- `answers-reset` reverts unsaved local edits in the browser back to the last saved answer.
- `answers-readonly` locks form controls in the UI and returns HTTP `409` from the API when an application is read-only.

## How to get to it (user POV)

- Open an application from Mission Control or the sidebar and click **Answers** in the **Application sections** navigation rail.
- Navigate directly to `/apps/<id>/answers`.

## Driving it with control-nightswatch

Preconditions:

- Launch an isolated `manual-review` instance with `control-nightswatch.mjs launch --scenario manual-review --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0` with `ok: true`.
- `$BASE_URL` holds the `baseUrl` value from `"$RUN_DIR/state.json"`.

- **Read editable answers.** Fetch `app-notion-staff-pe` before editing. Run `curl -fsS "$BASE_URL/api/applications/app-notion-staff-pe"`. Confirm `readOnly: false` and `answers` contains `ans-notion-staff-pe-1` (`why_company`) and `ans-notion-staff-pe-2` (`earliest_start`, initial value `"30 days from offer acceptance"`).
- **Save an edited answer and capture the SSE event.** Update `ans-notion-staff-pe-2` while probing `/api/events`. Run `node .agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs sse-probe --run-dir "$RUN_DIR" --timeout-ms 4000 --trigger-cmd 'curl -fsS -X PATCH -H "Content-Type: application/json" -d "{\"answer\":\"Two weeks from offer acceptance\"}" "$NIGHTSWATCH_BASE_URL/api/applications/app-notion-staff-pe/answers/ans-notion-staff-pe-2"' > "$EVIDENCE_DIR/answer-edit.json"`. The output shows `ok: true`, `trigger.exitCode: 0`, the updated answer JSON in `trigger.stdout`, and an `application.updated` SSE frame with `applicationId: "app-notion-staff-pe"`.
- **Confirm persistence.** Re-read the application detail. Run `curl -fsS "$BASE_URL/api/applications/app-notion-staff-pe"`. The `ans-notion-staff-pe-2` record holds `"Two weeks from offer acceptance"`.
- **Verify read-only enforcement.** Attempt to edit `ans-vercel-1` on `app-vercel-design-eng` (status `submitted`). Run `curl -sS -w "\n%{http_code}\n" -X PATCH -H "Content-Type: application/json" -d '{"answer":"https://example.com"}' "$BASE_URL/api/applications/app-vercel-design-eng/answers/ans-vercel-1"`. The server returns HTTP `409` with `status: "submitted"`.
- **Drive answer controls in the browser.** Open `$BASE_URL/apps/app-notion-staff-pe/answers`. Target the input with `aria-label="What is your earliest available start date?"`, edit its text, confirm **Reset** and **Save** become active, click **Save**, and verify the **Saved** badge appears. Open `$BASE_URL/apps/app-vercel-design-eng/answers` and verify the **Read-only** badge appears, inputs are disabled, and no **Save** button renders.

## Gotchas

- `PATCH /api/applications/<id>/answers/<answerId>` returns only the updated `ApplicationAnswer` object, not the full `ApplicationDetail` wrapper.
- Read-only enforcement applies to `submitted`, `screening`, `interviewing`, `post_interview`, `offer`, `rejected`, `withdrawn`, and `dismissed` applications. Only `working`, `needs_input`, and `filtered` applications allow writes (and `filtered` fixtures ship with zero answers).
- In the browser, clicking **Save** invalidates React Query caches for both the application detail and Mission Control. Wait for the **Saved** badge or reload the page before asserting persisted text.
