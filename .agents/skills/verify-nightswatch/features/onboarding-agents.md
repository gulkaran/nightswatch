# Onboarding resume conversion and profile research

During first-run onboarding, uploading a base resume, clicking **Continue** and then **Start agents** on step 3 triggers two parallel background agents: **Convert resume to LaTeX** (reproducing the upload in the canonical `template.tex` format with Tectonic + `resume_validate` MCP verification) and **Research online profiles** (crawling GitHub, LinkedIn, and personal portfolios/blogs with SSRF protection, synthesizing quote-verified facts and contact suggestions, and indexing sources into SQLite FTS5). Both agents stream live progress over SSE (`onboarding.agent_updated`) into collapsible thinking-state cards on step 3. Setup cannot move past step 3 until both agents have succeeded or failed.

## Sub-features

- `onboard-resume-upload` persists the uploaded resume's raw text, extracted PDF hyperlinks, and SHA-256 hash via `POST /api/onboarding/resume`, clearing stale agent runs when a different resume is uploaded or the resume is deleted.
- `onboard-agents-start` launches `resume_conversion` and `resume_research` asynchronously via `POST /api/onboarding/agents/start` (HTTP `202`) on the requested `provider`, `model` and `thinkingLevel`, rejecting requests with HTTP `400` before any resume is uploaded.
- `onboard-agents-sse` broadcasts live `onboarding.agent_updated` SSE frames with searched source chips (`sources`), progressive timeline steps (`steps`), elapsed duration, and terminal status (`succeeded` or `failed`).
- `onboard-resume-pdf` serves the compiled LaTeX base resume PDF from `GET /api/onboarding/resume.pdf` with `Content-Type: application/pdf` (or HTTP `404` before conversion succeeds), and conversion saves `knowledge_docs` (`kind: "base_resume"`) under a `.pdf` title instead of `.json`.
- `onboard-agent-cards` renders two collapsible thinking-state cards (**Convert resume to LaTeX** and **Research online profiles**) showing the provider logo, model and step progress, animated `Working for <time>` / `Worked for <time>` timer, expandable searched-site chips with `+N more` / `Show less` toggles, timeline steps, an inline controls-free PDF preview (`ResumePdfPreview`) once conversion finishes, and retry controls. Once both finish, the cards shrink to one row and an open one floats its detail over the form.
- `onboard-step-gate` keeps **Continue**, **Next step** and the dashes past step 3 disabled from **Start agents** until both runs are terminal. An active run found at server start is marked `failed`, since the process that ran it is gone.

## How to get to it (user POV)

- Launch a `fresh` instance and open `/` to enter **Onboarding setup**.
- Advance from Step 1 (**Connect your providers**) to Step 2 (**Upload your resume**), upload a PDF/TXT/TEX resume, and click **Continue**.
- On Step 3 (**Prepare your profile**), pick a model and thinking level for each agent and click **Start agents**.
- Observe both collapsible agent cards while they run (**Preparing your profile**), check that **Preparing profile...** and **Next step** are disabled, expand either card to inspect searched sources and timeline steps, and watch the auto-filled **Contact** and **Links** fields appear under **Check your details** once both agents settle.

## Driving it with control-nightswatch

Preconditions:

- Build the workspace with `pnpm run build`.
- Launch an isolated `fresh` instance with `control-nightswatch.mjs launch --scenario fresh --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0` with `ok: true` and `schemaVersion >= 6`.
- `$BASE_URL` holds the `baseUrl` value from `"$RUN_DIR/state.json"`.

- **Verify guard before upload.** Post to `/api/onboarding/agents/start` before uploading a resume. Run `curl -sS -w "\nHTTP %{http_code}\n" -X POST -H "Content-Type: application/json" -d '{}' "$BASE_URL/api/onboarding/agents/start" | tee "$EVIDENCE_DIR/onboarding-agents-400.txt"`. The server returns HTTP `400`.
- **Upload a base resume.** Post a sample resume containing GitHub, LinkedIn, and portfolio links. Run `curl -fsS -X POST -H "Content-Type: application/json" -d '{"title":"Jordan_Lee_Resume.txt","content":"Jordan Lee\\njordan@example.com | San Francisco, CA\\nhttps://github.com/jordanlee | https://linkedin.com/in/jordanlee | https://jordanlee.dev\\nSenior Software Engineer building TypeScript APIs."}' "$BASE_URL/api/onboarding/resume" | tee "$EVIDENCE_DIR/onboarding-resume-upload.json"`. The response returns HTTP `200` with `doc.kind: "base_resume"`.
- **Start agents with live SSE capture.** Subscribe to `/api/events` and trigger `POST /api/onboarding/agents/start`. Run `node .agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs sse-probe --run-dir "$RUN_DIR" --timeout-ms 5000 --max-events 4 --trigger-cmd 'curl -fsS -X POST -H "Content-Type: application/json" -d "{}" "$NIGHTSWATCH_BASE_URL/api/onboarding/agents/start"' > "$EVIDENCE_DIR/onboarding-agents-sse.json"`. The probe reports `ok: true`, `connected: true`, `trigger.exitCode: 0`, and at least two `onboarding.agent_updated` events covering `resume_conversion` and `resume_research`.
- **Confirm SQLite persistence.** Re-read `GET $BASE_URL/api/onboarding/agents` and `GET $BASE_URL/api/onboarding`. Both responses return persisted `conversion` and `research` run snapshots with valid `id`, `title`, `status`, `steps`, and `resumeHash`.
- **Verify missing PDF returns 404 before conversion completes.** Run `curl -sS -w "\nHTTP %{http_code}\n" "$BASE_URL/api/onboarding/resume.pdf" | tee "$EVIDENCE_DIR/onboarding-resume-pdf-status.txt"`. Returns HTTP `404` when conversion has not yet compiled a PDF, or HTTP `200` with `Content-Type: application/pdf` once conversion succeeds.

## Gotchas

- `POST /api/onboarding/agents/start` returns HTTP `202` immediately while both agents execute asynchronously in the background; poll `GET /api/onboarding/agents` or subscribe to `/api/events` for live updates.
- When no subscription CLI (`claude`, `codex`, or `agy`) is authenticated on the host, both agents transition cleanly to `status: "failed"` with an actionable provider connection error and remain retryable via `force: true`.
