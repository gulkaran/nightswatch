# Resume tailoring and PDF validation

Nightswatch adapts a structured base resume to a posting, renders it with a locked LaTeX template and validates the PDF. The Tailored Resume page shows the diff and PDF. Use the [Resume Composer](./resume-composer.md) for a small edit or conversational undo. A successful full re-tailor starts a new conversation.

## Sub-features

- `tailor-api-guards` enforces HTTP `404` on unknown applications, HTTP `409` on read-only applications (such as `submitted`), and HTTP `400` on invalid request payloads (`POST /api/applications/<id>/tailor`).
- `tailor-pdf-serve` serves the persisted tailored PDF from `GET /api/applications/<id>/resume.pdf` with `Content-Type: application/pdf`, `Cache-Control: private, max-age=300` when `?v=` is present (`no-store` without `?v=`), and HTTP `404` when no PDF exists on disk.
- `tailor-resume-live` shows a preparing state on `/apps/<id>/resume` while Prepare is queued or running, refreshes application detail automatically when a `succeeded` tailor trace arrives (without requiring a page refresh), issues zero idle `/tailor/trace` polls, and renders the PDF tab in one fetch with zero aborts and an in-memory cache across Diff/PDF tab switches.
- `tailor-edit-mcp` exposes the single `apply_resume_edits` JSON-RPC 2.0 tool from `apps/server/dist/resume/edit-mcp.js` to compile `resume.tex` with Tectonic and check `pageCount === 1`, `fillPct >= 95%`, margins, and text overlap.
- `tailor-cli-runner` runs `pnpm run tailor -- <job-url-or-application-id>` against an isolated `NIGHTSWATCH_DATA_DIR`, auto-ingesting supported ATS URLs when needed, persisting `tailored_resumes` and `trace_steps`, and printing PDF path, metrics, tool trace, diff hunks with reasoning, and skipped hard skills.

## How to get to it (user POV)

- Open `/apps/<id>/resume` and use **Tailor resume** or **Re-tailor**. Switch between **Diff** and **PDF**.
- Call `POST /api/applications/<id>/tailor` and `GET /api/applications/<id>/resume.pdf` against a running Nightswatch server.
- Run `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data" pnpm run tailor -- <job-url-or-application-id> [--resume <path>] [--provider claude|codex|agy] [--model <id>] [--prompt-file <path>] [--keep-tmp]`.
- Probe the compiled MCP server directly via `NIGHTSWATCH_RUN_DIR="$RUN_DIR" node apps/server/dist/resume/edit-mcp.js`.

## Driving it with control-nightswatch

Preconditions:

- Build the workspace with `pnpm run build`.
- Launch an isolated `active-autopilot` instance with `control-nightswatch.mjs launch --scenario active-autopilot --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0` with `ok: true` and `schemaVersion >= 3`.
- `$BASE_URL` holds the `baseUrl` value from `"$RUN_DIR/state.json"`.

- **Reject unknown application.** Post to a missing application ID. Run `curl -sS -w "\nHTTP %{http_code}\n" -X POST -H "Content-Type: application/json" -d '{}' "$BASE_URL/api/applications/nonexistent/tailor" | tee "$EVIDENCE_DIR/tailor-404.txt"`. The server returns HTTP `404` with `{"error":"Application not found"}`.
- **Enforce read-only guard on submitted application.** Post to seeded submitted application `app-vercel-design-eng`. Run `curl -sS -w "\nHTTP %{http_code}\n" -X POST -H "Content-Type: application/json" -d '{}' "$BASE_URL/api/applications/app-vercel-design-eng/tailor" | tee "$EVIDENCE_DIR/tailor-409.txt"`. The server returns HTTP `409` with `status: "submitted"`.
- **Reject invalid provider payload.** Post an unsupported provider to editable application `app-linear-senior-pe`. Run `curl -sS -w "\nHTTP %{http_code}\n" -X POST -H "Content-Type: application/json" -d '{"provider":"invalid-cli"}' "$BASE_URL/api/applications/app-linear-senior-pe/tailor" | tee "$EVIDENCE_DIR/tailor-400.txt"`. The server returns HTTP `400` with Zod validation issues.
- **Verify missing PDF returns 404 and versioned PDF caching.** Request the PDF endpoint before tailoring has written a file to disk. Run `curl -sS -w "\nHTTP %{http_code}\n" "$BASE_URL/api/applications/app-linear-senior-pe/resume.pdf" | tee "$EVIDENCE_DIR/resume-pdf-404.txt"`. The server returns HTTP `404`. On a seeded tailored application (`app-stripe-staff-fe` in `active-autopilot`, or `app-ramp-senior-fe` in `manual-review`), confirm `GET /api/applications/<id>/resume.pdf` returns `Cache-Control: no-store` while `GET /api/applications/<id>/resume.pdf?v=test` returns `Cache-Control: private, max-age=300`.
- **Verify PDF preview single fetch and idle trace silence.** In a browser on `manual-review`, open `$BASE_URL/apps/app-ramp-senior-fe/resume`, click tab **PDF**, wait for `img[alt^="Tailored resume page 1"]`, and confirm exactly `1` request to `/resume.pdf` and `0` aborted PDF requests. Switch **Diff** then **PDF** and confirm `0` new `/resume.pdf` requests. Wait 2.5 seconds on idle `/resume` and confirm `0` `/tailor/trace` polls.
- **Probe built `edit-mcp` stdio server.** Send `initialize` and `tools/list` JSON-RPC messages to the compiled server. Run `printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"verify","version":"1.0"}}}\n{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}\n' | NIGHTSWATCH_RUN_DIR="$RUN_DIR" node apps/server/dist/resume/edit-mcp.js | tee "$EVIDENCE_DIR/edit-mcp-probe.jsonl"`. Stdout prints two JSON-RPC responses advertising only `apply_resume_edits`.
- **Run full live tailoring (when Tectonic and an authenticated CLI provider are available).** Run `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data" pnpm run tailor -- app-linear-senior-pe --provider codex | tee "$EVIDENCE_DIR/tailor-live.txt"`, then confirm `GET $BASE_URL/api/applications/app-linear-senior-pe/resume.pdf` returns HTTP `200` with `Content-Type: application/pdf` and `GET $BASE_URL/api/applications/app-linear-senior-pe` includes a `tailor_resume` trace step and updated `tailoredResume.diffHunks`.

## Gotchas

- Always pass `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data"` when running `pnpm run tailor` so it targets the isolated verification database and writes PDFs under `$RUN_DIR/data/resumes/`.
- Full live tailoring requires an authenticated subscription CLI (`claude`, `codex`, or `agy`) plus Tectonic (`NIGHTSWATCH_TECTONIC_BIN`, `PATH`, or network access to auto-download Tectonic into `<dataDir>/bin/tectonic`). When those external prerequisites are unavailable, report the full live tailoring step as `verified-unreachable` with the missing prerequisite and rely on the HTTP guard checks, `edit-mcp` stdio probe, and `apps/server/src/resume/*.test.ts` Vitest coverage.
