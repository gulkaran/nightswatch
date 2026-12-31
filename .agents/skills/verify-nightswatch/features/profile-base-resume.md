# Profile base resume

**Candidate > Profile** opens with a **Base resume** card directly above **Contact & links**. It displays the saved base resume as its `.pdf` file (never the internal `.json` storage name), collapses and expands on click to render the compiled PDF preview from `GET /api/onboarding/resume.pdf`, and lets the user upload or drop a replacement PDF via `POST /api/settings/base-resume` to run `resume_conversion` again with live `onboarding.agent_updated` progress and retry controls. **Documents & stories** lists only supporting documents and stories without a duplicate Base resume attachment chip.

## Sub-features

- `profile-base-resume-layout` renders **Base resume** as the first section on `/candidate/profile` above **Contact & links**, displays the PDF badge and `.pdf` filename (never `.json`), and omits the Base resume attachment chip from **Documents & stories**.
- `profile-base-resume-preview` starts collapsed (`aria-expanded="false"`) when ready and expands on click to render `GET /api/onboarding/resume.pdf` through `ResumePdfPreview` (`img[alt="Base resume page 1"]`).
- `profile-base-resume-replace` accepts a multipart `.pdf` upload at `POST /api/settings/base-resume` (HTTP `202` with `{ doc, conversion }`), rejects non-PDF uploads with HTTP `400` and concurrent uploads while converting with HTTP `409`, emits `onboarding.agent_updated` over SSE, and persists the converted `.pdf` title and `baseResumePdfAvailable` state on `GET /api/settings`.
- `profile-base-resume-retry` expands failed conversion runs with step diagnostics, a `Model for resume conversion` picker, and a **Retry** button calling `POST /api/onboarding/agents/start` with `kinds: ["resume_conversion"]` and `force: true`.

## How to get to it (user POV)

- Open `/candidate/profile` from the sidebar under **Candidate > Profile**.
- Confirm **Base resume** sits above **Contact & links**, displays `<name>.pdf` with a PDF badge, and starts collapsed.
- Click the resume row to expand the inline PDF preview, then click again to collapse it.
- Click **Replace PDF** (or drop a `.pdf` file onto the card) to upload a new PDF and trigger conversion; inspect live steps or retry controls if conversion fails.
- Scroll to **Documents & stories** and confirm no Base resume attachment chip appears there.

## Driving it with control-nightswatch

Preconditions:

- Build the workspace with `pnpm run build`.
- Create isolated fail-closed provider doubles with `.agents/skills/verify-nightswatch/scripts/provider-probe.sh "$EVIDENCE_DIR/probe"` before launch so re-upload conversion attempts never spend live quota.
- Launch an isolated `manual-review` instance with `PATH="$EVIDENCE_DIR/probe:$PATH" node .agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs launch --scenario manual-review --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0` with `ok: true` and `schemaVersion >= 48`.
- `$BASE_URL` holds the `baseUrl` value from `"$RUN_DIR/state.json"`.

- **Inspect seeded settings and base PDF.** Run `curl -fsS "$BASE_URL/api/settings" | tee "$EVIDENCE_DIR/settings-before.json" | jq '{title: .baseResume.title, pdf: .baseResumePdfAvailable, conversion: .resumeConversion}'` and `curl -sS -o /dev/null -w "HTTP %{http_code} %{content_type}\n" "$BASE_URL/api/onboarding/resume.pdf" | tee "$EVIDENCE_DIR/base-resume-pdf-head.txt"`. Confirm `title` is `Alex_Rivera_Resume.pdf`, `pdf` is `true`, and `/api/onboarding/resume.pdf` returns HTTP `200` `application/pdf`.
- **Reject non-PDF uploads.** Run `printf 'plain text' > "$RUN_DIR/bad.txt" && curl -sS -w "\nHTTP %{http_code}\n" -X POST -F "file=@$RUN_DIR/bad.txt;type=text/plain" "$BASE_URL/api/settings/base-resume" | tee "$EVIDENCE_DIR/non-pdf-400.txt"`. The server returns HTTP `400`.
- **Drive the Profile UI, PDF preview, and re-upload.** Run `node .agents/skills/verify-nightswatch/scripts/web-live.mjs "$RUN_DIR" "$EVIDENCE_DIR/base-resume" base-resume`. Confirm exit `0` and inspect `collapsed.png`, `expanded.png`, `expanded-dark.png`, `after-upload.png`, `upload.json` (HTTP `202`), and `settings-after.json` (confirming SQLite persisted the new `.pdf` title and conversion run).
- **Capture live SSE on replacement.** On a fresh `manual-review` instance under the probe PATH, run `sse-probe` triggering `POST /api/settings/base-resume` with a valid PDF and confirm an `onboarding.agent_updated` event with `kind: "resume_conversion"` arrives alongside a logged invocation in `"$EVIDENCE_DIR/probe/calls.log"`.

## Gotchas

- `POST /api/settings/base-resume` starts conversion immediately with `force: true` and returns HTTP `202`; under `provider-probe.sh`, the CLI double exits `1` so conversion transitions cleanly to `failed` with **Retry** visible while preserving the prior `ResumeDocument` in `knowledge_docs`.
- Running `web-live.mjs base-resume` mutates the disposable instance's `onboarding_resume_sources` and `onboarding_agent_runs`; always run it against a fresh disposable `manual-review` instance and stop the instance afterward.
