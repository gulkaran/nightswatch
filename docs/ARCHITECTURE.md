# Nightswatch system architecture

Nightswatch splits runtime responsibilities into two parts. The Engine (`apps/server`) owns all state, background polling, SQLite persistence, and child processes. The UI (`apps/web`) is a pure client that communicates with the Engine over HTTP and Server-Sent Events (SSE) and has no direct database or filesystem access.

## Monorepo layout and package boundaries

The workspace uses `pnpm` workspaces, TypeScript 5.8, and Biome 1.9.

- `packages/shared` (`@nightswatch/shared`) exports Zod schemas, TypeScript domain types (`src/domain.ts`), HTTP request and response contracts (`src/api.ts`), and SSE event contracts (`src/events.ts`). Both server and client validate payloads against this package.
- `packages/form-driver` (`@nightswatch/form-driver`) fills application forms through the DOM alone. `extract()` reads a frame's form into `FormField`s, `reconcile()` pairs them with the stored schema, and `fill()` writes typed answers through an `Actuator` and reads them back into a `FillReport`. Per-board layout knowledge lives in `BOARD_LAYOUTS`, recorded from real postings. The build also emits `dist/form-driver.iife.js`, which sets `globalThis.NightswatchFormDriver` for the extension and the Submit Runner to inject.
- `apps/server` (`@nightswatch/server`) runs as a single Node 24 process built with Hono, `better-sqlite3`, Drizzle ORM, Playwright Chromium, and Tectonic. In production and Docker, it serves the built static `apps/web/dist` bundle on the same port as `/api/*`.
- `apps/web` (`@nightswatch/web`) is a Vite single-page app built with React 19, TanStack Router, TanStack Query, Tailwind CSS v4, and shadcn/ui. Biome blocks imports from `@nightswatch/server` or `apps/server` via `noRestrictedImports`.
- `apps/desktop` (planned in Phase 6) wraps `apps/web` in a thin macOS Electron shell without duplicating application logic.

## SQLite schema and FTS5 sync

Nightswatch uses a fresh SQLite schema defined in `apps/server/src/db/schema.ts` and managed by SQL migrations in `apps/server/drizzle`. It does not migrate v1 databases.

The core tables cover daemon state, candidate knowledge, and every application artifact.

- `runtime_state` stores onboarding status, active `operating_mode`, `daemon_state`, and `last_visited_at`.
- `candidate_profiles` stores the candidate profile and serialized target roles.
- `knowledge_docs` stores `base_resume`, `story`, `uploaded_doc`, and `portfolio_snapshot` records.
- `boards` is the board catalog that polling reads. Each row is keyed uniquely by `(source, board_token)`, with case-insensitive tokens. Each row stores `company`, `company_logo_url`, `status` (`active`, `paused`, or `retired`), `discovery_source` (`seed`, `common_crawl`, or `manual`), and runtime health in `consecutive_failures`, `cooldown_until`, `last_polled_at`, `last_success_at`, `last_yield_at`, `last_posting_count`, `last_error`, `last_failure_kind`, `gone_failures`, and `gone_since`.
- `board_harvest_runs` records each Common Crawl harvest: `trigger` (`cli` or `settings`), `sources_json`, `dry_run`, `status` (`running`, `succeeded`, or `failed`), per-source `reports_json`, `error`, `started_at`, and `finished_at`.
- `job_postings` stores postings keyed uniquely by `(source, external_id)`, along with `filter_verdict`, `filter_reason`, serialized `keyword_spans_json`, and the ATS `published_at` when the board reports one. A passed posting also stores its Freehire skill slugs in `skill_tags_json` and the tagger version that wrote them in `skill_tags_version`. Both stay null for skipped postings. `board_id` references the `boards` row that listed the posting. It is null for a pasted URL whose board is not in the catalog. Each poll links still-listed postings that have no board yet, so rows stored before migration 0009 get their board on the next poll that lists them. `last_seen_at` records the last poll or direct fetch that showed the posting. `closed_at` and `closed_reason` are null together while the posting is open, which a `CHECK` constraint enforces.
- `job_postings_fts` is an FTS5 index of `posting_id`, `title`, and `description` for passed postings only. Insert, update, and delete triggers on `job_postings` keep it in step. It keys on `posting_id` because `VACUUM` may renumber the implicit rowid of a table with a text primary key.
- `applications` links each posting to its current `status`, `needs_input_reason`, and submission timestamp. `job_posting_id` uses `ON DELETE RESTRICT`, so a posting that still has an application cannot be deleted.
- `tailored_resumes` stores a 1-to-1 tailored LaTeX source, compiled `pdf_path`, and serialized `diff_hunks_json` per application.
- `application_fields` stores each captured form field once per `(application_id, field_key)`, in form `position` order. A row holds the field schema (`label`, `kind`, `required`, `options_json`, `schema_source`) and its answer (`status`, `value_json`, `origin`), and `submitted_value_json` records what the page held at submit time. `CHECK` constraints keep options on choice kinds only and keep the answer columns consistent with `status`. `value_json` is a typed `AnswerValue` from `packages/shared/src/form.ts`, so a choice stores the platform's option ids, never labels.
- `prepare_jobs` is the durable Prepare queue, with one row per application: `status` (`queued`, `running`, `succeeded`, or `failed`), `error`, `attempts`, `queued_at`, `started_at`, and `finished_at`.
- `trace_steps` records per-stage execution history (`stage`, `status`, `provider`, `model`, `duration_ms`, `retries`, `error`, and timestamps).
- `chat_messages` stores messages scoped by `(application_id, section)` across the three section threads (`job_posting`, `resume`, `answers`).
- `connection_secrets` stores write-only credentials keyed by `ConnectionSecretIdSchema`, which today holds only `logo_dev`. Values are plaintext, because an encryption key would sit in the same data directory. No response returns a value.
- `company_logos` caches one logo per domain in `provider`, `content_type`, and `bytes`. A remembered miss has all three null, which a `CHECK` constraint enforces.

Candidate knowledge retrieval replaces embedding search (`@huggingface/transformers`, `sqlite-vec`, and `sharp`) with SQLite FTS5 and structured SQL reads. Migration `apps/server/drizzle/0001_fts5_knowledge.sql` defines the external-content virtual table `knowledge_docs_fts` backed by `knowledge_docs` (`content_rowid='rowid'`) over `title` and `content`. Three triggers keep the index synchronized automatically (`knowledge_docs_ai` on insert, `knowledge_docs_ad` on delete, and `knowledge_docs_au` on update).

## Board catalog and sources

The `boards` table is the only list of boards that polling reads. Adding, pausing, resuming, or retiring a row changes the next poll without a code change or a restart.

- `openDatabase` inserts the starter boards from `apps/server/src/boards/starter.ts` after migrations, with `ON CONFLICT DO NOTHING`. A paused or retired starter board stays that way across restarts. Every seed scenario writes the full starter set so the next boot adds nothing.
- `SOURCE_REGISTRY` in `packages/shared/src/domain.ts` describes each source. Only Greenhouse, Ashby, Lever, and Workable have `applyCapability: "auto_apply"`. Every other source has `extension_assist`. This field describes the apply tier. It does not implement form submission.
- Multi-tenant ATS sources use a board token. Single-company sources use their source ID as the token of one starter board. They accept no manual or harvested boards.
- The adapters in `apps/server/src/ats/tenants/` share one URL parser per provider across Common Crawl, manual board creation, and **Paste Job URL**. `tenantSource` prefixes each local posting ID with the lowercase board token and a colon before storage. Two tenants can issue the same job number. A pasted job and a later poll share the same key even if the board was added after the paste.
- Workable embeds descriptions in its widget listing. Rippling, Gem, SmartRecruiters, Workday, Oracle, iCIMS, Jobvite, and JazzHR fetch details only for jobs that need them. Jobvite and JazzHR read listing links, and iCIMS follows sitemap indexes and reads the job iframe.
- Workday and Oracle use `host/site` tokens and poll one board at a time per provider. Workday splits results at 2,000 jobs by up to three facet dimensions because higher offsets repeat the first page. Only the first split runs in parallel. Oracle pages inside the REST finder and uses category, title, and location filters to recover missing IDs. Incomplete listings cannot close jobs. A 403 or 429 gets at most two retries. A requested delay over 30 seconds or persistent throttling stops new detail requests for that board.
- Each `SourceAdapter` in `apps/server/src/ats/` receives the board and a seen-set. The seen-set holds the open `external_id`s for that source with a non-empty description. A stored posting with an empty description stays out of the seen-set for 14 days after discovery, so the poll retries its detail fetch.
- An adapter returns a `BoardPollOutcome` with four parts. `postings` holds new postings and re-hydrated postings. `seenExternalIds` holds stored postings that are still listed. `unreadableExternalIds` holds postings whose detail fetch failed with a timeout, a `429`, a `5xx`, or an empty `200`. A `404` or a `410` is not unreadable, because it shows the posting is gone. `completedCleanly` is false when the listing aborted part way. An adapter that fetches one detail per posting builds its outcome with `hydrateListing` in `apps/server/src/ats/hydrate.ts`.
- `pollBoards` in `apps/server/src/ats/registry.ts` gives each source its own worker pool, sized by the adapter's `maxConcurrentBoards`. Each board's poll is aborted after the adapter's `boardTimeoutMs`, 30 seconds to an hour for ATS sources, 60 minutes for Apple, whose first poll fetches about 3,600 details, and 10 minutes for the other company sources, so a slow provider never delays boards of another provider. `pollBoards` passes each board's result to an `onAttempt` callback as soon as it lands, so a poll holds at most one outcome per worker however large the catalog grows.
- Each adapter sets `pollIntervalMs`, the least time between two polls of one board. ATS boards poll every cycle. Company boards poll at most every 2 hours (`COMPANY_POLL_INTERVAL_MS`), because a full Amazon or Google listing downloads over 100 MB. The poll skips a board whose `last_polled_at` is more recent than its interval.
- Company adapters live in `apps/server/src/ats/companies/`, and each one pre-filters to the US and Canada where its API allows.
  - Amazon pages `search.json`, split by job category, because one query stops at 10,000 results.
  - Google reads the job data embedded in each careers results page.
  - IBM pages its public site-search API.
  - Apple pages its search API and hydrates each new position's detail.
  - Uber reads its Oracle Recruiting Cloud API and hydrates each new requisition's detail. Its job pages are rate limited, and some serve another job's data.
  - Meta reads its jobsearch sitemap and parses each new posting's schema.org `JobPosting`.
  - Meta goes through `impitFetch` in `companies/transport.ts`, which sends a Chrome TLS fingerprint because Meta's edge rejects Node's own. The other company adapters use plain `fetch`.
- Every board indexes its open postings without queueing them until its first successful poll, the same way the first sync does. Later polls queue its new postings normally.

Board health follows one rule set, implemented in `apps/server/src/boards/health.ts`.

- A poll skips boards that are `paused` or `retired`, or whose `cooldown_until` is in the future.
- A failed poll increments `consecutive_failures`, records `last_error`, and records `last_failure_kind`. The kind sets the cooldown.
  - `transient` covers timeouts, network errors, `5xx`, unparseable payloads, and listings that did not complete. The first 2 failures get no cooldown. From the third, `cooldown_until` is `now + min(24h, 15m * 2^(failures - 3))`.
  - `rate_limited` is a `429`. The board cools down at once for the `Retry-After` delay, capped at 24h. Without the header the cooldown is `min(24h, 15m * 2^(failures - 1))`.
  - `gone` is a `404` or `410` on the listing. The board cools down at once for 24h. `last_failure_kind = 'gone'` marks it as a candidate for retirement.
- A successful poll resets `consecutive_failures`, clears `cooldown_until`, `last_error`, and `last_failure_kind`, and stamps `last_success_at`. It stamps `last_yield_at` when the board listed at least one posting, even if every posting was already stored or filtered out.


## Common Crawl board harvester

The harvester grows `boards` with live multi-tenant ATS boards found in Common Crawl's URL index. Common Crawl publishes monthly, so the harvester runs on demand from `pnpm run boards:harvest` or **Settings > Connections**, never inside the poll loop.

A harvest runs these steps for each source in turn.

1. `sweepCommonCrawl` in `apps/server/src/ats/harvest/commoncrawl.ts` reads the 3 newest snapshots from `https://index.commoncrawl.org/collinfo.json`. It asks each snapshot's CDX API for the page count with `showNumPages=true&pageSize=1`, then reads up to 40 pages with `fl=url`.
2. `BOARD_PROBERS` in `apps/server/src/ats/harvest/probers.ts` maps sources to crawl patterns. Path patterns query `host/*`. Subdomain patterns query `*.domain` without a path glob. For example, `*.myworkdayjobs.com` yields a tenant host and a site after the optional locale. Service files and API routes do not identify boards.
3. The harvester folds candidate tokens to lowercase to remove duplicates, then drops every token already in `boards` in any status. A harvest never reactivates a paused or retired board.
4. Each remaining candidate gets a live probe. SmartRecruiters and Oracle sample the first listing page. Workday also reads location facets. When a sitemap or HTML listing has no locations, the probe checks up to three details. These samples can miss a North American posting later in the list. Probes run 4 at a time per source and start at least 250 ms apart. A probe answers `live`, `empty`, `missing` (`404` or `410`), or `failed`.
5. A live board is kept only when at least one posting passes `isNorthAmericaPosting` in `apps/server/src/boards/north-america.ts`. A posting passes when an ATS country code is `US` or `CA`, when a location names a US or Canadian place, or when the posting is remote without naming a region outside North America.
6. The harvester names a kept board from the listing, employer metadata, or the careers page where available. The humanized token is the last resort. A kept board is inserted with `discovery_source = 'common_crawl'` and `ON CONFLICT DO NOTHING`.

Common Crawl's index answers `504` under load, so each request retries `429`, `5xx`, and network errors after 3, 10, 30, and 60 seconds. A page count or page that still fails after its retries is tried once more after every other request of the sweep has run, because the index often recovers within minutes. A page whose body is cut mid-stream keeps every complete JSON line read before the cut. A request that fails in both rounds is skipped and listed in the source report's `crawlFailures`. A source fails only when no snapshot yields a page.

The harvester records each run in `board_harvest_runs` and rewrites the run's `reports_json` after each source, so **Settings** shows progress. A Settings harvest writes its progress lines to the server log as `boards.harvest` events. At startup the server marks leftover `running` runs with `trigger = 'settings'` as failed. A CLI run interrupted with `SIGINT` or `SIGTERM` marks itself failed.

Manual boards skip the North America gate. `POST /api/boards` accepts a board URL or a source and token. When the request omits `company`, the server probes the board for its name and returns HTTP `404` when the board does not exist.

## Posting lifecycle

A posting is open while `closed_at` is null. It closes only on evidence, and a closed posting with no worked application is hard deleted after a retention window. The code lives in `apps/server/src/postings/lifecycle.ts`.

Each board poll in `runBoardPoll` does the following after it ingests new postings.

1. It stamps `last_seen_at` on every posting the listing returned. A closed posting that the listing returned reopens, so its `closed_at` and `closed_reason` are cleared. A reopened posting keeps its row, so filter and keyword stages do not run again.
2. It stamps `last_seen_at` on open postings whose detail could not be read. An unreadable posting never reopens a closed row.
3. When `pollProvesCoverage` holds, it closes the board's open postings with `last_seen_at` older than 48 hours, with `closed_reason = 'unseen'`. The poll must complete, list at least one posting, and read at least 95% of what it listed. A failed, cooled-down, or paused board is never polled, so it never sweeps.

After every board is polled, the scan runs two more passes.

- `applyBoardSafetyNets` checks each active board with `boardSafetyNetReason`:
  - `board_gone` needs 3 or more consecutive `404` or `410` answers that span at least 7 days, and another board on the same source that succeeded in the last 48 hours. The board is also retired. Any other poll result resets `gone_failures` and `gone_since`.
  - `board_unreachable` needs a failing board whose last success (or creation) is at least 30 days old.
  - `feed_empty` needs a board that answers cleanly, succeeded in the last 30 days, and has a `last_yield_at` at least 30 days old. A null `last_yield_at` never qualifies.
- `deleteExpiredPostings` deletes postings whose `closed_at` is older than `app_settings.delete_closed_postings_after_days` (default 7). An application in any status except `filtered` protects its posting. A `filtered` application records only the filter verdict, so it is deleted with its posting, along with its trace steps.

Retiring a board with `PATCH /api/boards/<id>` closes its open postings with `closed_reason = 'board_retired'`. A successful `POST /api/jobs/ingest-url` stamps and reopens the fetched posting.

`listApplications` hides a `filtered` application whose posting is closed. An application past the filter stage stays listed after its posting closes, and the application canvas shows a **Posting closed** badge. `GET /api/applications/<id>` for a deleted posting's application returns HTTP `404`, and the canvas shows **This posting is no longer available**.

`POST /api/scan` reports the passes in `reopenedCount`, `closedCount`, and `deletedCount`.

## Autopilot pipeline

Each application moves through eight ordered stages defined by `PipelineStageSchema` in `packages/shared/src/domain.ts`. Stages 3 to 6 make up Prepare. One Prepare job runs them in order for an application. Jobs come from `POST /api/postings/<id>/prepare` and, while Auto Prepare is on, from each new passing posting a poll finds. The queue in `apps/server/src/prepare/queue.ts` runs at most two jobs at once, holds a dismissed posting's job until the posting is restored, and requeues `running` jobs on startup. A succeeded job leaves the application in `needs_input` with `review_before_submit` (automatic boards), `extension_required` (assisted boards), or `unresolved_fields` (a required field has no answer).

1. `discover` polls the due boards in the SQLite `boards` catalog on the configured interval (default 15 minutes) or ingests a single pasted board URL. The first sync indexes postings without queueing them. Only new postings run through the later stages, so a re-poll of an unchanged board runs no filter.
2. `filter` evaluates deterministic rules against the candidate profile and discovery settings, assigning a `passed` or `skipped` verdict with an exact reason and no LLM call.
3. `capture_form` reads the application form into `application_fields`. Greenhouse (`?questions=true` plus the shared education lists), Ashby (public GraphQL), and Workable (form API) come from their public APIs with platform option ids. Lever publishes no questions, and assisted boards are only reachable in the browser. Both start from the standard profile fields, and the Form Driver's `extract()` will read their live page.
4. `extract_keywords` runs a configured fast AI model to produce exact character-offset `KeywordSpan` entries on the posting description and caches them in `keyword_spans_json`. Ingest never runs it. Prepare skips it when the posting already has spans.
5. `tailor_resume` runs an agentic tool-calling loop over candidate knowledge docs and `template.tex`. It compiles the tailored LaTeX into a PDF with Tectonic (XeTeX) and saves structured `ResumeDiffHunk` records. Prepare skips it when a tailored PDF exists.
6. `draft_answers` answers every field in `apps/server/src/prepare/draft-answers.ts`. Profile rules go first. A sensitive gate keeps EEO, salary, government ID, work authorization, sponsorship, and residence questions away from the model, so the profile answers them or they stay `unresolved`. One structured call to the configured model drafts the rest, limited to each choice field's option ids, and may answer `unresolved`. Essays and flagged answers become `needs_review`. `draftAnswers` takes optional `fieldKeys` to redraft named fields.
7. `fill` enters the answers into the live form.
8. `submit` submits the completed form, sets the application status to `submitted`, and locks resume and answer edits via `isApplicationReadOnly`.

Every stage writes a `trace_steps` row with provider, model, duration, retry count, and any error string.

## Findings and match scores

A finding is an open posting with a `passed` verdict. It has an application only after you open it. `POST /api/postings/<id>/application` returns the posting's application and creates it, with `discover` and `filter` trace steps, the first time.

Every finding carries a match score from 0 to 100. Scoring makes no model call.

### Skill tags

`apps/server/src/skills/tagger.ts` ports the `Parse` function of Freehire's `skilltag` package. Freehire is MIT licensed, and its notice is in `apps/server/src/skills/LICENSE.freehire`. `pnpm run skills:import` regenerates `freehire-dictionary.ts` from a pinned Freehire commit. The dictionary holds about 840 word aliases and 1,900 phrase aliases, such as `k8s` to `kubernetes` and `postgres` to `postgresql`.

The port keeps these rules:

- An uppercase acronym such as `ML` matches by case. Its lowercase form does not.
- A multi-word phrase treats hyphens, underscores, and spaces alike. A leading `.` or `-` is not a word start, so `objective-c` never tags `c`.
- An ambiguous English word such as `react` counts only beside a strong technical match. A proper-noun word must also appear capitalized somewhere in the text.
- Discipline phrases tag on their own but never corroborate an ambiguous word.

The port skips Freehire's guards for non-engineering postings: currency amounts, per-canonical phrase gates, category-scoped acronyms, cased context phrases, language-work titles, and the industrial API mask.

Ingest tags a posting when it passes the filter. `openDatabase` also calls `tagPendingPostings`, which tags every passed posting whose `skill_tags_version` differs from `SKILL_TAGGER_VERSION`. Raising that version retags every finding on the next start. Tagging costs about 0.4 ms per posting.

### Score

`listFindings` scores every finding each time Mission Control loads, so a profile edit applies on the next load. The candidate side reads the profile's skill list, the target roles, and the `base_resume` and `story` knowledge docs. Each profile skill resolves through `canonicalizeSkill`, so `Go` resolves even though prose `go` never tags.

| Signal | Points | Rule |
| --- | --- | --- |
| Skills | 40 | Matched share of the posting's skills, times `min(1, skills / 5)`. Vendors such as `openai` and the posting company's own name are excluded. |
| Relevance | 25 | Percentile rank of `bm25(job_postings_fts)` for one OR query of the candidate's distinct terms. Title matches weigh 3 times description matches. |
| Title | 20 | 1 when the title contains a target role, otherwise the best share of a role's words found in the title. |
| Freshness | 15 | Full for the first 3 days since `published_at`, then halves every day, so day 4 earns 7.5 and day 10 earns about 0.1. Ages from `discovered_at` when the board reports no date. |

Each poll also fills `published_at` on stored postings that lack it, from the dates a listing reports for postings it already knows. Hydrating sources pass the listing row's date when it has one, as Uber and Oracle do with `PostedDate`. Sources whose listing rows carry no date keep aging older postings from `discovered_at`.

On a database with 813 findings, one Mission Control load spends about 30 ms on scoring. The BM25 query takes most of it.

## Company logos

The server resolves company logos, so the browser never contacts a logo provider. The code lives in `apps/server/src/logos/`.

- `CompanyAvatar` in `apps/web` tries the posting's `companyLogoUrl` first, then `GET /api/logos/<domain>`, then the company initial. `deriveCompanyDomain` in `apps/web/src/lib/company-logo.ts` takes the domain from the posting URL or the company name.
- `LOGO_PROVIDERS` in `resolve.ts` lists the providers in order. logo.dev runs only when the `logo_dev` secret is saved. It requests `fallback=404`, so an unknown domain returns `404` instead of a generated monogram. Hunter (`logos.hunter.io`) needs no key and returns `404` for a domain it has no logo for. The last provider reads `https://<domain>/favicon.ico`.
- A provider counts only when it answers `2xx` with a raster `image/*` type and a body of 1 byte to 512 KB within 5 seconds. SVG is refused because it can carry script.
- `company_logos` keeps a found logo for 30 days and a miss for 7 days. A miss is stored only when at least one provider answered. When every request fails at the network level, nothing is stored and the next request tries again.
- Concurrent requests for one domain share one resolution.
- Saving or clearing the logo.dev key empties `company_logos` and drops resolutions already in flight, so the next request walks the new provider list. Browsers keep earlier responses for up to a day, because the route sends `Cache-Control: private, max-age=86400`.

## HTTP and SSE API

`apps/server` exposes JSON endpoints under `/api/*` and a real-time SSE stream validated against `@nightswatch/shared`.

- Health and status checks run through `GET /api/health` (`HealthResponseSchema`), which reports `status`, `service`, `version`, `authMode`, `schemaVersion`, and `uptimeSeconds`.
- `GET /api/boards` lists the catalog with health (`BoardListResponseSchema`). It accepts `q` (case-insensitive match on token or company), `status`, and `limit`, and reports `total` before `limit` applies. `GET /api/boards/summary` reports per-source counts of active, cooling down, paused, and retired boards, plus the latest harvest run (`BoardCatalogSummarySchema`). `POST /api/boards/harvest` starts a background harvest for `sources` (default all) and returns HTTP `202` with the run, or HTTP `409` while one is running. `POST /api/boards` adds a `manual` board from a source and token or from a `url` (`CreateBoardRequestSchema`). It returns HTTP `400` for an unsupported URL, `404` for a board that does not exist, and `409` for a duplicate `(source, board_token)`. `PATCH /api/boards/:id` sets `status` to `active`, `paused`, or `retired` (`UpdateBoardRequestSchema`). `POST /api/scan` polls the due boards and reports `boardsPolled`, `boardsCoolingDown`, `unreadableCount`, and per-board `boardErrors`.
- `GET /api/applications` filters by `bucket`, `status`, `source`, `company`, and `q`.
- `POST /api/postings/<id>/application` returns `{ applicationId }` with HTTP `201` when it creates the application and HTTP `200` when it exists.
- `GET /api/logos/:domain` returns the cached or newly resolved logo bytes with their content type, or HTTP `404` when no provider has one. It returns HTTP `400` unless `:domain` is a lowercase hostname with an alphabetic TLD, so IP literals, ports, paths, `localhost`, and LAN TLDs such as `.local` never reach a provider.
- `PUT /api/connections/secrets/:id` saves a trimmed secret or deletes it when `value` is `null` (`SetConnectionSecretRequestSchema`), and returns `connectionSecrets`. `GET /api/settings` reports `connectionSecrets`, a boolean per secret read from `connection_secrets` on each request. `PATCH /api/settings` cannot change it.
- Read and mutation endpoints serve Mission Control snapshots (`MissionControlResponseSchema`), which carry `findings` with their match scores, best first, application detail views (`ApplicationDetailSchema`), operating mode and daemon state updates (`UpdateOperatingModeRequestSchema`), and inline answer updates (`UpdateAnswerRequestSchema`).
- The SSE stream emits `SseEventSchema` payloads (`connected`, `heartbeat`, `application.updated`, `daemon.state_changed`, `tailor.trace_updated`, and `onboarding.agent_updated`).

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
