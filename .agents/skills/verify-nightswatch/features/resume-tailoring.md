# Resume tailoring and PDF validation

Nightswatch tailors a candidate's base LaTeX resume for an application using a single uninterrupted headless CLI run (`claude`, `codex`, or `agy`) with a 10-minute default timeout, canonical `<dataDir>/knowledge/` files mounted via `--add-dir`, a 1-tool `resume_validate` stdio MCP server backed by Tectonic and pure-Node `pdfjs-dist` geometry checks, deterministic LaTeX diff hunks paired with agent reasoning, persisted PDFs at `GET /api/applications/<id>/resume.pdf`, and a dedicated `pnpm run tailor` test runner.

## Sub-features

- `tailor-api-guards` enforces HTTP `404` on unknown applications, HTTP `409` on read-only applications (such as `submitted`), and HTTP `400` on invalid request payloads (`POST /api/applications/<id>/tailor`).
- `tailor-pdf-serve` serves the persisted tailored PDF from `GET /api/applications/<id>/resume.pdf` with `Content-Type: application/pdf` and returns HTTP `404` when no PDF exists on disk.
- `tailor-validate-mcp` exposes the single `resume_validate` JSON-RPC 2.0 tool from `apps/server/dist/resume/validate-mcp.js` to compile `resume.tex` with Tectonic and check `pageCount === 1`, `fillPct >= 95%`, margins, and text overlap.
- `tailor-cli-runner` runs `pnpm run tailor -- <job-url-or-application-id>` against an isolated `NIGHTSWATCH_DATA_DIR`, auto-ingesting supported ATS URLs when needed, persisting `tailored_resumes` and `trace_steps`, and printing PDF path, metrics, tool trace, diff hunks with reasoning, and skipped hard skills.

## How to get to it (user POV)

- Call `POST /api/applications/<id>/tailor` and `GET /api/applications/<id>/resume.pdf` against a running Nightswatch server.
- Run `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data" pnpm run tailor -- <job-url-or-application-id> [--resume <path>] [--provider claude|codex|agy] [--model <id>] [--prompt-file <path>] [--keep-tmp]`.
- Probe the compiled MCP server directly via `NIGHTSWATCH_RUN_DIR="$RUN_DIR" node apps/server/dist/resume/validate-mcp.js`.

## Driving it with control-nightswatch

Preconditions:

- Build the workspace with `pnpm run build`.
- Launch an isolated `active-autopilot` instance with `control-nightswatch.mjs launch --scenario active-autopilot --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0` with `ok: true` and `schemaVersion >= 3`.
- `$BASE_URL` holds the `baseUrl` value from `"$RUN_DIR/state.json"`.

- **Reject unknown application.** Post to a missing application ID. Run `curl -sS -w "\nHTTP %{http_code}\n" -X POST -H "Content-Type: application/json" -d '{}' "$BASE_URL/api/applications/nonexistent/tailor" | tee "$EVIDENCE_DIR/tailor-404.txt"`. The server returns HTTP `404` with `{"error":"Application not found"}`.
- **Enforce read-only guard on submitted application.** Post to seeded submitted application `app-vercel-design-eng`. Run `curl -sS -w "\nHTTP %{http_code}\n" -X POST -H "Content-Type: application/json" -d '{}' "$BASE_URL/api/applications/app-vercel-design-eng/tailor" | tee "$EVIDENCE_DIR/tailor-409.txt"`. The server returns HTTP `409` with `status: "submitted"`.
- **Reject invalid provider payload.** Post an unsupported provider to editable application `app-linear-senior-pe`. Run `curl -sS -w "\nHTTP %{http_code}\n" -X POST -H "Content-Type: application/json" -d '{"provider":"invalid-cli"}' "$BASE_URL/api/applications/app-linear-senior-pe/tailor" | tee "$EVIDENCE_DIR/tailor-400.txt"`. The server returns HTTP `400` with Zod validation issues.
- **Verify missing PDF returns 404.** Request the PDF endpoint before tailoring has written a file to disk. Run `curl -sS -w "\nHTTP %{http_code}\n" "$BASE_URL/api/applications/app-linear-senior-pe/resume.pdf" | tee "$EVIDENCE_DIR/resume-pdf-404.txt"`. The server returns HTTP `404`.
- **Probe built `validate-mcp` stdio server.** Send `initialize` and `tools/list` JSON-RPC messages to the compiled server. Run `printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"verify","version":"1.0"}}}\n{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}\n' | NIGHTSWATCH_RUN_DIR="$RUN_DIR" node apps/server/dist/resume/validate-mcp.js | tee "$EVIDENCE_DIR/validate-mcp-probe.jsonl"`. Stdout prints two JSON-RPC responses advertising only `resume_validate`.
- **Run full live tailoring (when Tectonic and an authenticated CLI provider are available).** Run `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data" pnpm run tailor -- app-linear-senior-pe --provider codex | tee "$EVIDENCE_DIR/tailor-live.txt"`, then confirm `GET $BASE_URL/api/applications/app-linear-senior-pe/resume.pdf` returns HTTP `200` with `Content-Type: application/pdf` and `GET $BASE_URL/api/applications/app-linear-senior-pe` includes a `tailor_resume` trace step and updated `tailoredResume.diffHunks`.

## Gotchas

- Always pass `NIGHTSWATCH_DATA_DIR="$RUN_DIR/data"` when running `pnpm run tailor` so it targets the isolated verification database and writes PDFs under `$RUN_DIR/data/resumes/`.
- Full live tailoring requires an authenticated subscription CLI (`claude`, `codex`, or `agy`) plus Tectonic (`NIGHTSWATCH_TECTONIC_BIN`, `PATH`, or network access to auto-download Tectonic into `<dataDir>/bin/tectonic`). When those external prerequisites are unavailable, report the full live tailoring step as `verified-unreachable` with the missing prerequisite and rely on the HTTP guard checks, `validate-mcp` stdio probe, and `apps/server/src/resume/*.test.ts` Vitest coverage.
