# Nightswatch system architecture

Nightswatch splits runtime responsibilities into two parts. The Engine (`apps/server`) owns all state, background polling, SQLite persistence, and child processes. The UI (`apps/web`) is a pure client that communicates with the Engine over HTTP and Server-Sent Events (SSE) and has no direct database or filesystem access.

## Monorepo layout and package boundaries

The workspace uses `pnpm` workspaces, TypeScript 5.8, and Biome 1.9.

- `packages/shared` (`@nightswatch/shared`) exports Zod schemas, TypeScript domain types (`src/domain.ts`), HTTP request and response contracts (`src/api.ts`), and SSE event contracts (`src/events.ts`). Both server and client validate payloads against this package.
- `apps/server` (`@nightswatch/server`) runs as a single Node 24 process built with Hono, `better-sqlite3`, Drizzle ORM, Playwright Chromium, and Tectonic. In production and Docker, it serves the built static `apps/web/dist` bundle on the same port as `/api/*`.
- `apps/web` (`@nightswatch/web`) is a Vite single-page app built with React 19, TanStack Router, TanStack Query, Tailwind CSS v4, and shadcn/ui. Biome blocks imports from `@nightswatch/server` or `apps/server` via `noRestrictedImports`.
- `apps/desktop` (planned in Phase 6) wraps `apps/web` in a thin macOS Electron shell without duplicating application logic.

## SQLite schema and FTS5 sync

Nightswatch uses a fresh SQLite schema defined in `apps/server/src/db/schema.ts` and managed by SQL migrations in `apps/server/drizzle`. It does not migrate v1 databases.

The core tables cover daemon state, candidate knowledge, and every application artifact.

- `runtime_state` stores onboarding status, active `operating_mode`, `daemon_state`, and `last_visited_at`.
- `candidate_profiles` stores the candidate profile and serialized target roles.
- `knowledge_docs` stores `base_resume`, `story`, `uploaded_doc`, and `portfolio_snapshot` records.
- `job_postings` stores ATS postings keyed uniquely by `(ats, external_id)`, along with `filter_verdict`, `filter_reason`, and serialized `keyword_spans_json`.
- `applications` links each posting to its current `status`, `needs_input_reason`, and submission timestamp.
- `tailored_resumes` stores a 1-to-1 tailored LaTeX source, compiled `pdf_path`, and serialized `diff_hunks_json` per application.
- `application_answers` stores filled form fields uniquely keyed by `(application_id, field_key)`.
- `trace_steps` records per-stage execution history (`stage`, `status`, `provider`, `model`, `duration_ms`, `retries`, `error`, and timestamps).
- `chat_messages` stores messages scoped by `(application_id, section)` across the three section threads (`job_posting`, `resume`, `answers`).

Candidate knowledge retrieval replaces embedding search (`@huggingface/transformers`, `sqlite-vec`, and `sharp`) with SQLite FTS5 and structured SQL reads. Migration `apps/server/drizzle/0001_fts5_knowledge.sql` defines the external-content virtual table `knowledge_docs_fts` backed by `knowledge_docs` (`content_rowid='rowid'`) over `title` and `content`. Three triggers keep the index synchronized automatically (`knowledge_docs_ai` on insert, `knowledge_docs_ad` on delete, and `knowledge_docs_au` on update).

## Autopilot pipeline

Each application moves through six ordered stages defined by `PipelineStageSchema` in `packages/shared/src/domain.ts`.

1. `discover` polls the built-in Greenhouse, Ashby, and Lever board catalog on the configured interval (default 15 minutes) or ingests a single pasted board URL. The first sync indexes postings without queueing them.
2. `filter` evaluates deterministic rules against the candidate profile and discovery settings, assigning a `passed` or `skipped` verdict with an exact reason and no LLM call.
3. `extract_keywords` runs a configured fast AI model as a dedicated trace step to produce exact character-offset `KeywordSpan` entries (`matched`, `missing`, and `stretch`) on the posting description.
4. `tailor_resume` runs an agentic tool-calling loop over candidate knowledge docs and `template.tex`. It compiles the tailored LaTeX into a PDF with Tectonic (XeTeX) and saves structured `ResumeDiffHunk` records.
5. `autofill` drives the ATS form in Playwright Chromium, saves every filled `ApplicationAnswer`, and resolves email verification codes through Gmail IMAP when required. It pauses in `needs_input` on unresolvable blockers or in `approve_before_submit` mode.
6. `submit` submits the completed form, sets the application status to `submitted`, and locks resume and answer edits via `isApplicationReadOnly`.

Every stage writes a `trace_steps` row with provider, model, duration, retry count, and any error string.

## HTTP and SSE API

`apps/server` exposes JSON endpoints under `/api/*` and a real-time SSE stream validated against `@nightswatch/shared`.

- Health and status checks run through `GET /api/health` (`HealthResponseSchema`), which reports `status`, `service`, `version`, `authMode`, `schemaVersion`, and `uptimeSeconds`.
- Read and mutation endpoints serve Mission Control snapshots (`MissionControlResponseSchema`), application detail views (`ApplicationDetailSchema`), operating mode and daemon state updates (`UpdateOperatingModeRequestSchema`), and inline answer updates (`UpdateAnswerRequestSchema`).
- The SSE stream emits `SseEventSchema` payloads (`connected`, `heartbeat`, `application.updated`, and `daemon.state_changed`).

Authentication is controlled by `NIGHTSWATCH_AUTH_MODE` in `apps/server/src/config.ts`.

- In `token` mode (default in Docker), the server requires a single instance token provided by `NIGHTSWATCH_TOKEN` or auto-generated once into `<dataDir>/instance.token` with `0600` permissions. Browsers authenticate via an `HttpOnly` cookie, and Electron or API clients pass an `Authorization: Bearer` header.
- In `local` mode (default for loopback development), the server binds to `127.0.0.1` without requiring a token.

## Seed and checkpoint workflow

Development and automated tests avoid binary database fixtures in git.

- Typed seed scripts in `apps/server/src/db/fixtures/` build realistic states by executing real Drizzle migrations first. Run `pnpm run db:seed -- <scenario>` with `fresh`, `onboarded`, `active-autopilot`, or `manual-review`.
- Local session snapshots use `pnpm run db:checkpoint -- save <name>`, `restore <name>`, and `list`, storing copies under `<dataDir>/checkpoints`.
- Unit and integration tests in Vitest run against in-memory SQLite (`NIGHTSWATCH_DB_PATH=:memory:`) with recorded JSON fixtures for external ATS and LLM responses.

## Remote and Local deployment models

One codebase supports both homelab and local desktop operation.

- **Remote deployment (homelab Docker Compose).** The container built from `Dockerfile` runs `node apps/server/dist/index.js` on `0.0.0.0:3000`, serves `apps/web/dist` from `NIGHTSWATCH_WEB_DIST`, and persists all state under `./data:/data`. Users connect over LAN or Tailscale from any browser, an installed PWA, or the macOS Electron app in Remote mode.
- **Local deployment (macOS Electron or direct checkout).** The host runs `apps/server` bound to `127.0.0.1` and discovers CLI binaries already on the host `PATH`. On wake, it catches up on missed postings and runs autopilot while active.

## Persistent `/data/bin` CLI strategy in Docker

The `Dockerfile` builds on `node:24-bookworm-slim` and pre-installs Playwright Chromium (in `/ms-playwright`) and the architecture-matched Tectonic binary (in `/usr/local/bin/tectonic`). It intentionally excludes `codex`, `claude`, and `agy` CLIs from the image.

Instead, the container configures persistent paths inside the `/data` volume.

- `PATH` prepends `/data/bin` so user-installed CLI binaries persist across container restarts and image upgrades.
- `XDG_CONFIG_HOME=/data/config`, `XDG_DATA_HOME=/data/share`, and `XDG_CACHE_HOME=/data/cache` keep OAuth tokens, CLI settings, and caches inside `/data`.
- Users install, authenticate, and upgrade only the subscription CLIs they use without rebuilding the Docker image.
