# Nightswatch system architecture

Nightswatch splits runtime responsibilities into two parts. The Engine (`apps/server`) owns all state, background polling, SQLite persistence, and child processes. The UI (`apps/web`) is a pure client that communicates with the Engine over HTTP and Server-Sent Events (SSE) and has no direct database or filesystem access.

## Monorepo layout and package boundaries

The workspace uses `pnpm` workspaces, TypeScript 5.8, and Biome 1.9.

- `packages/shared` (`@nightswatch/shared`) exports Zod schemas, TypeScript domain types (`src/domain.ts`), HTTP request and response contracts (`src/api.ts`), and SSE event contracts (`src/events.ts`). Both server and client validate payloads against this package.
- `packages/form-driver` (`@nightswatch/form-driver`) fills application forms through the DOM alone. `extract()` reads a frame's form into `FormField`s, `reconcile()` pairs them with the stored schema, and `fill()` writes typed answers through an `Actuator` and reads them back into a `FillReport`. `check()` compares a form with the plan without writing. `detectBlocker()` reports a rendered CAPTCHA or sign-in wall. Per-board layout knowledge lives in `BOARD_LAYOUTS`, recorded from real postings of Greenhouse, Lever, Ashby, Workable, and Workday. The build also emits `dist/form-driver.iife.js` (`@nightswatch/form-driver/bundle`), which sets `globalThis.NightswatchFormDriver`. The Submit Runner injects that bundle into every page it opens, and the extension's content script bundles the package itself.
- `apps/server` (`@nightswatch/server`) runs as a single Node 24 process built with Hono, `better-sqlite3`, Drizzle ORM, `playwright-core`, and Tectonic. In production and Docker, it serves the built static `apps/web/dist` bundle on the same port as `/api/*`.
- `apps/web` (`@nightswatch/web`) is a Vite single-page app built with React 19, TanStack Router, TanStack Query, Tailwind CSS v4, and shadcn/ui. Biome blocks imports from `@nightswatch/server` or `apps/server` via `noRestrictedImports`.
- `apps/extension` (`@nightswatch/extension`) is a Manifest V3 Chrome extension built with esbuild into `apps/extension/dist`. It has a service worker, a content script in every frame, a side panel, and an options page. It holds no AI and no database, and it calls the server only under `/api/extension/*`.
- `apps/desktop` loads the local or remote server’s `apps/web` in a sandboxed macOS Electron window. Run `pnpm run desktop` and choose **Run locally** or enter a remote server origin. **Change Server** reopens setup. Electron stores the mode and any remote origin in `userData/connection.json` and uses a separate persistent session per origin. Remote mode never starts or stops a server.
- `apps/mobile` (`@nightswatch/mobile`) is an Expo React Native iOS app with native Liquid Glass tabs and stack navigation. It holds no database and runs no AI. It communicates with `apps/server` over HTTP and SSE using `@nightswatch/shared`, stores paired credentials in the iOS Keychain via `expo-secure-store`, and Biome blocks imports from `apps/server`, database drivers, and AI SDKs via `noRestrictedImports`.

## SQLite schema and FTS5 sync

Nightswatch uses a fresh SQLite schema defined in `apps/server/src/db/schema.ts` and managed by SQL migrations in `apps/server/drizzle`. It does not migrate v1 databases.

The core tables cover daemon state, candidate knowledge, and every application artifact.

- `runtime_state` stores onboarding status, `first_sync_completed`, `daemon_state`, and `last_visited_at`.
- `app_settings` is the single row of Settings values. `auto_prepare` and `auto_submit` hold the **Auto Prepare** and **Auto Submit** switches, and both default to off.
- `candidate_profiles` stores the candidate profile and serialized target roles.
- `knowledge_docs` stores `base_resume`, `story`, `uploaded_doc`, and `portfolio_snapshot` records.
- `boards` is the board catalog that polling reads. Each row is keyed uniquely by `(source, board_token)`, with case-insensitive tokens. Each row stores `company`, `company_logo_url`, `status` (`active`, `paused`, or `retired`), `discovery_source` (`seed`, `common_crawl`, or `manual`), adaptive scheduling state (`poll_ring` 0–3, `pinned`, `etag`, `last_modified`, `last_reconciled_at`), and runtime health in `consecutive_failures`, `cooldown_until`, `last_polled_at`, `last_success_at`, `last_yield_at`, `last_posting_count`, `last_error`, `last_failure_kind`, `gone_failures`, and `gone_since`.
- `board_harvest_runs` records each Common Crawl harvest: `trigger` (`cli` or `settings`), `sources_json`, `dry_run`, `status` (`running`, `succeeded`, or `failed`), per-source `reports_json`, `error`, `started_at`, and `finished_at`.
- `job_postings` stores posting metadata keyed uniquely by `(source, external_id)`, along with `has_description`, `filter_verdict`, `filter_reason`, serialized `keyword_spans_json`, `baselined`, and the ATS `published_at` when the board reports one. A passed posting also stores its Freehire skill slugs in `skill_tags_json` and the tagger version that wrote them in `skill_tags_version`. Both stay null for skipped postings. `required_experience_years`, `required_experience_evidence`, and `experience_parser_version` hold the fewest years of experience the description requires, the roughly 200 characters it came from, and the `EXPERIENCE_PARSER_VERSION` that parsed it. The years and evidence are null when the description states no requirement, and the version is null for a posting never parsed. The partial index `idx_job_postings_experience_pending` covers open postings that are passed or skipped by the experience rule. `board_id` references the `boards` row that listed the posting, or null for a pasted URL whose board is not in the catalog. Each poll links still-listed postings that have no board yet. `missing_since` replaces `last_seen_at`: it stays null while an open posting is listed or after it closes, and records the first time a proven board poll omitted it, so unchanged open postings incur zero steady-state writes. `closed_at` and `closed_reason` are null together while the posting is open, which a `CHECK` constraint enforces. `dismissed_at` is set while you have dismissed the posting. A dismissed posting leaves findings, and its application moves to the `closed` bucket until you restore it.
- `job_posting_descriptions` stores zstd-compressed descriptions (`description_zstd` BLOB) outside `job_postings` for every posting with a non-empty description, including skipped postings. Keeping descriptions in a separate compressed table keeps `job_postings` metadata rows compact for scans and indexes while retaining full text for re-filtering and skill tagging when discovery rules change. `posting_id` references `job_postings(id)` with `ON DELETE CASCADE`, and `job_postings.has_description` tracks presence for the seen-set query.
- `job_postings_fts` is an FTS5 index of `posting_id`, `title`, and `description` for active passed postings only (`filter_verdict = 'passed'` and either `baselined = 0` or backed by a row in `applications`). Application write paths (ingest, re-filtering, and opening an application) maintain inserts and updates directly, and a pure-SQL `AFTER DELETE` trigger (`job_postings_fts_ad`) removes rows when a posting is deleted. It keys on `posting_id` because `VACUUM` may renumber the implicit rowid of a table with a text primary key.
- `applications` links each posting to its current `status`, `needs_input_reason`, and submission timestamp. `job_posting_id` uses `ON DELETE RESTRICT`, so a posting that still has an application cannot be deleted.
- `tailored_resumes` stores a 1-to-1 tailored LaTeX source, compiled `pdf_path`, and serialized `diff_hunks_json` per application. The PDF lives at `<dataDir>/resumes/<applicationId>/<Full-Name>-Resume.pdf`, the name the extension uploads and `resume.pdf` serves it under. A write that moves it, such as after a profile rename, deletes the file the row named before.
- `resume_chat_turns` stores each committed Resume Composer turn: `instruction`, the files attached to it as `attachments_json` (`name` and `text` each), the agent's one-line `reply`, the turn's exact `changes_json` (`diffResumeDocuments(before, after)`, empty on a no-op), the full `before_resume_json`, `provider`, `model`, and `created_at`, indexed on `(application_id, created_at)`. Only validated, saved turns persist. A full re-tailor deletes every turn of the application in the same transaction that saves the new tailored resume.
- `application_fields` stores each captured form field once per `(application_id, field_key)`, in form `position` order. A row holds the field schema (`label`, `kind`, `required`, `options_json`, `schema_source`) and its answer (`status`, `value_json`, `origin`), and `submitted_value_json` records what the page held at submit time. `CHECK` constraints keep options on choice kinds only and keep the answer columns consistent with `status`. `value_json` is a typed `AnswerValue` from `packages/shared/src/form.ts`, so a choice stores the platform's option ids, never labels.
- `prepare_jobs` is the durable Prepare queue, with one row per application: `status` (`queued`, `running`, `succeeded`, or `failed`), `error`, `attempts`, `queued_at`, `started_at`, and `finished_at`.
- `submit_runs` is the durable Submit Runner queue, with one row per run: `trigger` (`auto` or `user`), `status` (`queued`, `running`, `submitting`, or `finished`), `outcome`, `detail`, `final_url`, `fill_report_json`, `screenshot_path`, and timestamps. A partial unique index allows at most one unfinished run per application. `CHECK` constraints tie `outcome` and `finished_at` to `finished` and `started_at` to every status but `queued`.
- `extension_pairing_codes` holds at most one row, the SHA-256 of the pairing code Settings last showed, with its expiry.
- `extension_tokens` holds one row per paired browser: the SHA-256 of its token, `device_name`, `paired_at`, and `last_used_at`. Revoking deletes the row.
- `mobile_pairing_codes` holds at most one row (`id = 1`), the SHA-256 hash and expiry of the latest iOS pairing code.
- `mobile_tokens` holds one row per paired mobile device: the SHA-256 hash of its token, `device_name`, `platform` (default `ios`), `paired_at`, and `last_used_at`. Revoking deletes the row.
- `ai_usage` records one row per completed CLI attempt, including failed attempts. It stores the time, stage, provider, model, token counts and USD cost. The runners exclude prompts and responses from this table. Missing measurements stay null. The server estimates unreported costs using a snapshot of [LiteLLM rates](https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json) for known models.
- `trace_steps` records per-stage execution history (`stage`, `status`, `provider`, `model`, `duration_ms`, `retries`, `error`, and timestamps).
- `chat_messages` stores messages scoped by `(application_id, section)` across the three section threads (`job_posting`, `resume`, `answers`). A non-null `field_key` scopes a separate extension conversation to one question.
- `connection_secrets` stores write-only credentials keyed by `ConnectionSecretIdSchema`, including `logo_dev`, `gmail_app_password`, and `linq_api_key`. Values are plaintext, because an encryption key would sit in the same data directory. No response returns a value.
- `notifications` queues one alert per Gmail message or application transition. Gmail ingest and the application status trigger queue alerts in the same transaction as the update. After commit, a worker checks the current preferences and pairing before sending each alert. It uses the row ID as the Linq idempotency key.
- `linq_pairing_codes` holds the SHA-256 hash and expiry of one code. `assistant_messages` keeps turns, ordered search results and sent alerts by channel and chat.
- `company_logos` caches one logo per domain in `provider`, `content_type`, and `bytes`. A remembered miss has all three null, which a `CHECK` constraint enforces.

Candidate knowledge retrieval replaces embedding search (`@huggingface/transformers`, `sqlite-vec`, and `sharp`) with SQLite FTS5 and structured SQL reads. Migration `apps/server/drizzle/0001_fts5_knowledge.sql` defines the external-content virtual table `knowledge_docs_fts` backed by `knowledge_docs` (`content_rowid='rowid'`) over `title` and `content`. Three triggers keep the index synchronized automatically (`knowledge_docs_ai` on insert, `knowledge_docs_ad` on delete, and `knowledge_docs_au` on update).

## Board catalog and sources

The `boards` table is the only list of boards that polling reads. Adding, pausing, resuming, or retiring a row changes the next poll without a code change or a restart.

- `openDatabase` inserts the starter boards from `apps/server/src/boards/starter.ts` after migrations, with `ON CONFLICT DO NOTHING`. A paused or retired starter board stays that way across restarts. Every seed scenario writes the full starter set so the next boot adds nothing.
- `SOURCE_REGISTRY` in `packages/shared/src/domain.ts` describes each source. Its `submitMode` is `automatic` for Greenhouse, Ashby, Lever, and Workable and `assisted` for every other source. The Submit Runner submits only `automatic` boards. The UI never shows the submit mode.
- Multi-tenant ATS sources use a board token. Single-company sources use their source ID as the token of one starter board. They accept no manual or harvested boards.
- The adapters in `apps/server/src/ats/tenants/` share one URL parser per provider across Common Crawl, manual board creation, and **Paste Job URL**. `tenantSource` prefixes each local posting ID with the lowercase board token and a colon before storage. Two tenants can issue the same job number. A pasted job and a later poll share the same key even if the board was added after the paste.
- Greenhouse lists metadata without `?content=true` (with `If-None-Match` 304 support) and hydrates only unseen postings that clear Stage-A metadata filtering. Ashby, Lever, BambooHR, Breezy HR, Pinpoint, Dover, Amazon delta, and Meta support HTTP 304 conditional validation (`etag` / `last_modified`). Workable paginates its modern `POST /api/v3/accounts/{token}/jobs` listing and hydrates passing jobs via `GET /api/v2/accounts/{token}/jobs/{shortcode}`. Rippling uses `impitFetch` (Chrome TLS/HTTP2 fingerprint) to avoid Cloudflare challenges. Gem batches up to 15 board listings per aliased GraphQL POST. Rippling, Gem, SmartRecruiters, Workday, Oracle, iCIMS, Jobvite, JazzHR, BambooHR, Breezy HR, and Dover skip detail HTTP fetches for postings rejected by Stage-A title/location/salary filters.
- BambooHR and Breezy HR list jobs by employer subdomain and fetch details for unseen IDs that clear Stage-A filters. Pinpoint serves descriptions in its postings feed and dates in optional RSS metadata. Dover caches employer slug-to-client lookups per fetch instance, verifies each detail belongs to that client, and uses the creation date when indexing. YC reads the employer’s own job list and ignores related jobs. Numeric Work at a Startup links resolve to the employer slug and case-sensitive YC job code.
- Stripe and Anthropic career links identify Greenhouse job IDs. OpenAI career slugs resolve through the page’s unique Ashby application link. Each portal uses the existing starter board and ATS submission mode. Polling and pasted links share a posting key.
- Workday and Oracle use `host/site` tokens. `pollBoards` serializes Workday boards (1 worker across all shards under one shared `"workday"` rate-limit bucket, preserving Ring 0–3 priority order), while Oracle runs up to 6 distinct hosts in parallel (1 worker per host). During delta polls, Workday, Oracle, SmartRecruiters, Workable, Amazon, Google, Apple, Microsoft, Netflix, IBM, Uber, Intuit, Bloomberg, and EA walk only newest pages until hitting seen IDs (`provesCoverage: false`), reserving full-catalog reconciliation sweeps (including Workday 2,000-job facet splits and Oracle facet recovery) for first sync and periodic 8–12 hour reconciliation windows. Catalog maintenance also pauses redundant Oracle site aliases on the same host whose open requisitions are a >=98% subset of a larger active site.
- Each `SourceAdapter` in `apps/server/src/ats/` receives the board, seen-set, `mode` (`delta` or `reconcile`), stored `conditional` validators, and Stage-A `shouldHydrate` predicate. The seen-set holds open `external_id`s for that board with a non-empty description, skipped postings, or empty-body rows past the 14-day retry window. Closed postings always verify detail readability before reopening.
- An adapter returns a `BoardPollOutcome` with `postings`, `seenExternalIds`, `unreadableExternalIds`, `completedCleanly`, and optional `notModified`, `etag`, `lastModified`, and `provesCoverage`. An HTTP `304 Not Modified` updates board health and `last_reconciled_at` with zero posting writes. Partial delta polls set `provesCoverage: false` so unwalked pages never trigger `missing_since` closures.
- `pollBoards` in `apps/server/src/ats/registry.ts` gives each source its own bounded worker pool coordinated by `DomainRateLimiter` (`apps/server/src/ats/rate-limit.ts`), which enforces empirically calibrated per-domain AIMD token-bucket pacing (per-host for Oracle/subdomain ATSes, per-source for Workday and shared gateways), honors multi-hour `Retry-After` pauses up to 24 hours by failing fast when remaining pause exceeds 20 seconds and blocking source admission while paused, and maintains a per-source canary circuit breaker (after 5 distinct board network failures, admits 1 canary probe every 15 minutes so DNS outages such as iCIMS never hammer dead hosts).
- `apps/server/src/boards/rings.ts` assigns every active board to adaptive rings (`poll_ring` 0–3) recomputed from match history and posting velocity: Ring 0 (pinned boards, all 12 company career sites, curated starters, and boards with >=1 passing match in 30d) polls every 90s–5m during North American peak hours (Mon–Fri 9am–6pm ET), Ring 1 every 10m, Ring 2 every 45m, and Ring 3 every 6h (scaled by `pollingIntervalMinutes` and stretched off-peak). `listDueBoards` orders by `poll_ring`, oldest `last_polled_at` first. `createPollScheduler` ticks every 5 seconds and holds a `<dataDir>/poller.lock` PID lockfile so duplicate servers on the same data directory never double-poll.
- Company adapters live in `apps/server/src/ats/companies/`, and each one pre-filters to the US and Canada where its API allows.
  - Amazon runs unpartitioned `sort=recent` delta polls with `If-None-Match` 304 support and falls back to category-partitioned `search.json` walks for full reconciliation.
  - Google polls `sort_by=date` page 1 in delta mode and walks both `relevance` and `date` orders during full reconciliation.
  - IBM queries `sort: [{ dcdate: "desc" }]` with lightweight metadata-only `_source` in delta mode and batch-hydrates `body` only for Stage-A passing IDs; full reconciliation walks `sort: [{ id: "asc" }]`.
  - Apple retries transient search errors, runs `sort: "newest"` delta pages with Stage-A metadata pre-filtering, and hydrates passing details.
  - Uber runs `sortBy=POSTING_DATES_DESC` delta pages on its Oracle Recruiting Cloud API with Stage-A pre-filtering and hydrates passing US/Canada requisitions.
  - Meta reads its jobsearch sitemap with conditional headers and parses each new posting's schema.org `JobPosting`.
  - Microsoft bootstraps an anonymous session cookie via `GET /careers` before calling `/api/pcsx/search` (re-bootstrapping on 429). Both Microsoft and Netflix run newest-first `sort_by=timestamp` delta pages per country with Stage-A metadata pre-filtering.
  - Bloomberg LP and Electronic Arts run delta pages with transient timeout retry and Stage-A pre-filtering; full reconciliation verifies every row worldwide before proving coverage.
  - Intuit queries TalentBrew sorted by posting date (`SortCriteria=1&SortDirection=1`, 20/page) in delta mode with Stage-A pre-filtering from result cards.
  - Tesla reads its global careers feed (or Stapply's daily export on HTTP 403) with a 30-minute minimum poll floor.
  - When Tesla returns HTTP 403, Nightswatch checks [Stapply’s daily Tesla export](https://data.stapply.ai/sources/tesla). Only the manifest and the Tesla CSV are requested. The export must match the manifest’s SHA-256, size and row count. Each row must have a unique Tesla ID and a matching Tesla career URL. Stale data and records older than 48 hours are rejected. An unchanged file can be reused in memory after checking the manifest. When only details are denied, the direct listing still determines which jobs to look up. A missing detail in the daily export is unreadable. An explicit HTTP 404 or 410 from Tesla still means the role is gone.
  - Enterprise-throttled sites (`workday`, `oracle`, `uber`, `tesla`, `bloomberg`, `ea`, `intuit`) bound individual requests, stop requesting details after persistent 403 or 429 responses, and retain unreadable job IDs for retry. Bloomberg, EA and Tesla omit posting dates when their feeds provide none.
  - Rippling, Meta, and direct Tesla requests use `impitFetch` in `companies/transport.ts`. The Tesla export and the other adapters use plain `fetch`.
- Every board indexes its open postings without queueing them until its first successful poll, the same way the first sync does. Later polls queue its new postings normally.

Board health follows one rule set, implemented in `apps/server/src/boards/health.ts`.

- A poll skips boards that are `paused` or `retired`, or whose `cooldown_until` is in the future.
- A failed poll increments `consecutive_failures`, records `last_error`, and records `last_failure_kind`. The kind sets the cooldown.
  - `transient` covers timeouts, network errors, `5xx`, unparseable payloads, and listings that did not complete. The first 2 failures get no cooldown. From the third, `cooldown_until` is `now + min(24h, 15m * 2^(failures - 3))`.
  - `rate_limited` is a `429`. The board cools down at once for any positive `Retry-After` delay, capped at 24h. Without the header, or when `Retry-After` is `0`, the cooldown falls back to `min(24h, 15m * 2^(failures - 1))`.
  - `gone` is a `404` or `410` on the listing. The board cools down at once for 24h. `last_failure_kind = 'gone'` marks it as a candidate for retirement.
- A successful poll resets `consecutive_failures`, clears `cooldown_until`, `last_error`, and `last_failure_kind`, and stamps `last_success_at`. It stamps `last_yield_at` when the board listed at least one posting, even if every posting was already stored or filtered out.


## Common Crawl board harvester

The harvester grows `boards` with live multi-tenant ATS boards found in Common Crawl's URL index. Common Crawl publishes monthly, so the harvester runs on demand from `pnpm run boards:harvest` or **Automation > Connections**, never inside the poll loop.

A harvest runs these steps for each source in turn.

1. `sweepCommonCrawl` in `apps/server/src/ats/harvest/commoncrawl.ts` reads the 3 newest snapshots from `https://index.commoncrawl.org/collinfo.json`. It searches the static `cluster.idx` using HTTP range requests, then reads up to 40 compressed CDX blocks per pattern and snapshot.
2. `BOARD_PROBERS` in `apps/server/src/ats/harvest/probers.ts` maps sources to crawl patterns. Path patterns query `host/*`. Subdomain patterns query `*.domain` without a path glob. For example, `*.myworkdayjobs.com` yields a tenant host and a site after the optional locale. BambooHR, Breezy HR, and Pinpoint use subdomain patterns. Dover uses `jobs.dover.com` and `app.dover.com`. YC uses `/companies/<slug>` on `ycombinator.com` and `workatastartup.com`. Common Crawl folds `www` into the bare host in its index. Numeric job URLs alone do not identify an employer during discovery.
3. The harvester folds candidate tokens to lowercase to remove duplicates, then drops every token already in `boards` in any status. A harvest never reactivates a paused or retired board.
4. Each remaining candidate gets a live probe. SmartRecruiters and Oracle sample the first listing page. Workday also reads location facets. When a sitemap or HTML listing has no locations, the probe checks up to three details. These samples can miss a North American posting later in the list. Probes run 4 at a time per source and start at least 250 ms apart. A probe answers `live`, `empty`, `missing` (`404` or `410`), or `failed`.
5. A live board is kept only when at least one posting passes `isNorthAmericaPosting` in `apps/server/src/boards/north-america.ts`. A posting passes when an ATS country code is `US` or `CA`, when a location names a US or Canadian place, or when the posting is remote without naming a region outside North America.
6. The harvester names a kept board from the listing, employer metadata, or the careers page where available. The humanized token is the last resort. A kept board is inserted with `discovery_source = 'common_crawl'` and `ON CONFLICT DO NOTHING`.

Common Crawl's index answers `504` under load, so each request retries `429`, `5xx`, and network errors after 3, 10, 30, and 60 seconds. An index or block request that still fails after its retries is tried once more after every other request of the sweep has run, because the index often recovers within minutes. A page whose body is cut mid-stream keeps every complete JSON line read before the cut. A request that fails in both rounds is skipped and listed in the source report's `crawlFailures`. A source fails only when no snapshot yields a page.

The harvester records each run in `board_harvest_runs` and rewrites the run's `reports_json` after each source, so **Settings** shows progress. A Settings harvest writes its progress lines to the server log as `boards.harvest` events. At startup the server marks leftover `running` runs with `trigger = 'settings'` as failed. A CLI run interrupted with `SIGINT` or `SIGTERM` marks itself failed.

Manual boards skip the North America gate. `POST /api/boards` accepts a board URL or a source and token. When the request omits `company`, the server probes the board for its name and returns HTTP `404` when the board does not exist.

## Posting lifecycle

A posting is open while `closed_at` is null. It closes only on evidence, and a closed posting with no worked application is hard deleted after a retention window. The code lives in `apps/server/src/postings/lifecycle.ts`.

Each board poll in `runBoardPoll` does the following after it ingests new postings.

1. Open postings the listing returned with `missing_since IS NULL` need no write, giving zero steady-state writes on unchanged open postings. If a returned open posting had `missing_since` set, the poll clears it. A closed posting that the listing returned reopens, clearing `closed_at`, `closed_reason`, and `missing_since`. A reopened posting keeps its row, so filter and keyword stages do not run again.
2. Open postings whose detail could not be read also have `missing_since` cleared so transient detail failures do not age them out. An unreadable posting never reopens a closed row.
3. When `pollProvesCoverage` holds, the poll sets `missing_since` on the board's open postings absent from the listing (if still null) and closes open postings whose `missing_since` is older than 48 hours, with `closed_reason = 'unseen'`. The poll must complete, list at least one posting, and read at least 95% of what it listed. A failed, cooled-down, or paused board is never polled, so it never sweeps.

After every board is polled, the scan runs two more passes.

- `applyBoardSafetyNets` checks each active board with `boardSafetyNetReason`:
  - `board_gone` needs 3 or more consecutive `404` or `410` answers that span at least 7 days, and another board on the same source that succeeded in the last 48 hours. The board is also retired. Any other poll result resets `gone_failures` and `gone_since`.
  - `board_unreachable` needs a failing board whose last success (or creation) is at least 30 days old.
  - `feed_empty` needs a board that answers cleanly, succeeded in the last 30 days, and has a `last_yield_at` at least 30 days old. A null `last_yield_at` never qualifies.
- `deleteExpiredPostings` deletes postings whose `closed_at` is older than `app_settings.delete_closed_postings_after_days` (default 7). An application in any status except `filtered` protects its posting. A `filtered` application records only the filter verdict, so it is deleted with its posting, along with its trace steps.

Retiring a board with `PATCH /api/boards/<id>` closes its open postings with `closed_reason = 'board_retired'`. A successful `POST /api/jobs/ingest-url` clears `missing_since` and reopens the fetched posting.

`listApplications` hides a `filtered` application whose posting is closed. An application past the filter stage stays listed after its posting closes, and the application canvas shows a **Posting closed** badge. `GET /api/applications/<id>` for a deleted posting's application returns HTTP `404`, and the canvas shows **This posting is no longer available**.

`POST /api/scan` reports the passes in `reopenedCount`, `closedCount`, and `deletedCount`.

## Pipeline stages

`PipelineStageSchema` in `packages/shared/src/domain.ts` names eight stages. An application runs them in this order, and every stage writes a `trace_steps` row with provider, model, duration, retry count, and any error string.

1. `discover` polls the due boards in the SQLite `boards` catalog or ingests a single pasted board URL. The first sync indexes postings without queueing them. Only new postings run through the later stages, so a re-poll of an unchanged board runs no filter.
2. `filter` evaluates deterministic rules against the candidate profile and discovery settings, assigning a `passed` or `skipped` verdict with an exact reason and no LLM call. It parses the description's experience requirement first and stores it on the posting, so the experience rule can run with the others.
3. `capture_form` reads the application form into `application_fields` in `apps/server/src/prepare/capture-form.ts`. Greenhouse (`?questions=true` plus the shared education lists), Ashby (public GraphQL), and Workable (form API) come from their public APIs with platform option ids. Lever publishes no questions, and assisted boards are reachable only in the browser. Prepare skips capture and drafting on these boards. The extension and Lever’s Submit Runner capture the actual fields on the page.
4. `extract_keywords` runs a configured fast AI model to produce exact character-offset `KeywordSpan` entries on the posting description and caches them in `keyword_spans_json`. Ingest never runs it. Prepare skips it when the posting already has spans.
5. `tailor_resume` runs an agentic tool-calling loop over candidate knowledge docs and `template.tex`. It compiles the tailored LaTeX into a PDF with Tectonic (XeTeX) and saves structured `ResumeDiffHunk` records. Prepare skips it when a tailored PDF exists.
6. `draft_answers` runs profile rules before drafting the remaining questions with one structured model call. The rules handle consent, decline marketing and third-party sharing, and prefer a posted salary midpoint over the profile minimum. Government identifiers stay unresolved. Model choices must use the field's option ids. Prepare skips company research. Extension drafting can fetch and cache a brief for questions that need it.
7. `fill` is the Submit Runner's fill of the live form. It fails unless every field the page renders reads back `verified`.
8. `submit` is the Submit Runner's submit click and its wait for the board's confirmation. A submit gate that holds the run back records it as `skipped` with the reason.

### Prepare

Stages 3 to 6 make up Prepare. `runPrepare` in `apps/server/src/prepare/run.ts` runs them for one application. Each stage reuses finished work, so a retry after a failure only redoes what failed.

- `POST /api/postings/<id>/prepare` queues a job. With **Auto Prepare** on, each poll after the first sync also queues one for every new passing posting.
- `enqueuePrepare` in `apps/server/src/prepare/jobs.ts` is idempotent. It queues a job only when there is none or the last one failed, and it moves the application to `working`.
- `createJobQueue` in `apps/server/src/jobs/queue.ts` runs at most two Prepare jobs at once. `claimNextPrepareJob` claims the freshest posting first (`discovered_at DESC`, then oldest `queued_at`) and skips a job whose posting is dismissed until the posting is restored. `requeueInterruptedPrepareJobs` requeues `running` jobs on startup.
- A finished job leaves the application in `needs_input`. Without a form API the initial reason is `extension_required`, unless Auto Submit takes over on Lever. `preparedNeedsInputReason` picks `unresolved_fields` when a required field has no answer, otherwise `review_before_submit` on an automatic board or `extension_required` on an assisted one. An answer edit moves the application between these three reasons.
- With **Auto Submit** on, a job that would end at `review_before_submit` queues a Submit Runner run with trigger `auto` instead. The application stays in `working`.

### Typed answers

`packages/shared/src/form.ts` defines the form and answer types. A `FormField` has a `key`, `label`, `kind`, `required`, and `source` (`api`, `page`, or `profile`). Its kind is `text`, `textarea`, `phone`, `date`, `boolean`, `file`, `single_choice`, or `multi_choice`, and only choice kinds carry options. A field with no platform id is keyed by a hash of its normalized label, kind, and options.

A `FieldAnswer` has a `status` (`ready` or `unresolved`), an `origin` (`profile`, `ai`, or `user`), and an `AnswerValue` stored by meaning. A choice stores option ids, and a search choice stores its typeahead query with the labels it accepts. A phone stores an E.164 number with its region, and a file names an asset (`tailored_resume` or `cover_letter`). Display text is derived from the value and the field's options, never stored. `PATCH /api/applications/<id>/fields/<fieldKey>` sets or clears one answer (`UpdateFieldAnswerRequestSchema`) and returns HTTP `400` for a value the field cannot hold.

## Submit Runner

The Submit Runner in `apps/server/src/submit/` submits applications on automatic boards from headless Chrome. It is the only code that clicks an employer's submit button.

`POST /api/applications/<id>/submit` queues a run with trigger `user`, and Prepare queues one with trigger `auto`. `enqueueSubmit` refuses with HTTP `409` an assisted board and an application where `nextApplicationAction` offers no **Submit**. That covers a CAPTCHA, a sign-in, and a click that may have gone through. A queued run moves the application to `working`. One queue runs one run at a time, because every run shares one Chrome profile.

A run works through these steps.

1. It checks gates 1 and 5 before the browser opens. The board must be `automatic`. The user pressed **Submit**, or **Auto Submit** is still on.
2. It launches Google Chrome (`channel: "chrome"`) headless on the persistent profile `<dataDir>/browser-profile`, injects the Form Driver bundle into every document, and opens the board's apply page.
3. It waits for a form that holds the same fields for one second, so a page whose scripts rewrite the form finishes first.
4. For a form the server could not read, it stores the page's fields and drafts the unanswered ones.
5. It fills through `fillThroughBridge`. The page calls back into Playwright through two exposed functions. `__nightswatchBridge` performs trusted clicks, typing, and file uploads. `__nightswatchDraft` drafts fields the page shows that Prepare never saw.
6. It checks gate 4: the page shows no CAPTCHA or sign-in wall. It then checks gates 2 and 3: every field the page renders has a `ready` answer and reads back `verified`. A stored field the page does not render does not hold the run back.
7. It marks the run `submitting`, clicks the board's submit button, and waits up to 30 seconds for the board's confirmation.
8. It saves a full-page screenshot to `<dataDir>/submissions/<runId>.png` and records the run.

Each finished run has one `SubmitOutcome`. The outcome sets where the application goes.

| Outcome | Meaning | Application |
| --- | --- | --- |
| `submitted` | The board showed its confirmation. | `submitted`, with each field's `submitted_value_json` |
| `captcha` | A CAPTCHA appeared before or after the click. | `needs_input`, `blocker_captcha` |
| `login_wall` | A sign-in wall appeared. | `needs_input`, `blocker_auth` |
| `unconfirmed` | No confirmation within 30 seconds of the click. | `needs_input`, `submit_unconfirmed` |
| `gate_failed` | A gate held the run back before the click. | `needs_input`, with the gate's reason |
| `error` | The run broke before it reached any other outcome. | `needs_input`, `blocker_submission_error` |

A failed gate leaves `review_before_submit` (Auto Submit off), `unresolved_fields`, `blocker_submission_error` (a field that did not read back), or `extension_required` (an assisted board).

On startup, `recoverInterruptedSubmitRuns` requeues a `running` run. A `submitting` run may have reached the employer, so it finishes `unconfirmed` and is never run again. A run whose posting is dismissed waits in the queue until the posting is restored.

- `GET /api/applications/<id>` returns the latest run as `submitRun`, with its fill report.
- `GET /api/applications/<id>/submit-runs/<runId>/screenshot.png` serves the run's screenshot, or HTTP `404`.
- `GET /api/submit/outcomes` counts finished runs per board by outcome, with `captchaRate`.
- `pnpm run submit:dry-run -- <applicationId>` runs one application up to the submit click. Chrome may only send `GET`, `HEAD`, and `OPTIONS` requests, and the dry run writes nothing to the database. It prints the gate result and saves a screenshot under `<dataDir>/submissions`.

`NIGHTSWATCH_SUBMIT_URL_MAP` is for tests only. It is a JSON object from URL prefix to replacement prefix. While it is set, the runner opens each apply page at the rewritten URL and refuses every write to a host other than loopback. The verify skill's `ats-fixture-server.mjs` uses it to serve saved board pages.

## Browser extension and engine API

The extension finishes applications in the user's own Chrome. It calls only the engine API under `/api/extension/*`, which `apps/server/src/http/extension.ts` mounts.

Pairing trades a one-time code for a long-lived token.

1. `POST /api/connections/extensions/pairing-code` issues an 8-character code shown as `XXXX-XXXX`. It replaces any earlier code and expires after 10 minutes. The server stores only its SHA-256.
2. `POST /api/extension/pair` takes the code and a device name (`PairExtensionRequestSchema`). It accepts the code once, before it expires, ignoring case and separators. It returns HTTP `201` with a token that starts with `nwx_`, and HTTP `401` for a wrong, used, or expired code.
3. Every other extension route needs `Authorization: Bearer <token>`, whatever `NIGHTSWATCH_AUTH_MODE` is. A revoked or unknown token gets HTTP `401`. Each use stamps `last_used_at`.
4. `GET /api/connections/extensions` lists paired browsers, and `DELETE /api/connections/extensions/:id` revokes one at once.

When the web app proxies requests from another loopback port, the pairing code, pair and status responses include the direct `engineUrl`. The extension checks its token there before saving the new address. Remote origins keep the address entered by the user.

A request that carries an `Origin` header must come from a `chrome-extension://` origin, or HTTP `403` refuses it before any handler runs. With `NIGHTSWATCH_EXTENSION_ID` set to a 32-letter Chrome extension id, only that extension's origin passes. The guard answers CORS preflight for the extension origin.

The engine API has these routes.

- `GET /api/extension/status` returns the paired browser for the token (`ExtensionStatusResponseSchema`).
- `POST /api/extension/match` takes the tab URL and every frame URL (`MatchTabRequestSchema`) and parses each with its board's URL parser after trimming application and confirmation suffixes. If no posting matches, it checks the indexed `applications.confirmation_url`, then an optional `applicationId` for a prepared or submitted posting on the same origin. It answers `prepared` with the application, its fields, the resume path, and the contact profile, `not_prepared` with the Prepare job status, or `unknown`. `prepared` covers an application in `needs_input` and one already submitted.
- `POST /api/extension/applications/:id/resolve-profile` stores page fields, resolves unanswered questions without model calls, and returns the requested fields plus `pendingAiKeys`.
- `POST /api/extension/applications/:id/fields/:fieldKey/revise` revises the live `currentText` per the user's `instruction`. It saves both turns with the ready text answer and returns `{text, answer, messages}`. `GET /api/extension/applications/:id/fields/:fieldKey/chat` returns that question's messages.
- `POST /api/extension/applications/:id/draft` stores the page fields it is sent and drafts the ones nobody has answered (`DraftPageFieldsRequestSchema`). It returns HTTP `409` for a read-only application.
- `GET /api/extension/applications/:id/resume.pdf` serves the tailored resume PDF.
- `POST /api/extension/applications/:id/submitted` records the submission from the fill report of every frame and form step (`MarkSubmittedRequestSchema`). It accepts an empty report list for manual confirmation after a reload. The first call moves a `needs_input` application to `submitted`. A retry can supply a missing `confirmationUrl` without changing the original timestamp or field values.

In the extension, the service worker owns each tab's frames and runs one task per tab at a time, so a read never races a fill. The content script in each frame runs the Form Driver with a DOM `Actuator` and announces when a frame's number of form controls changes. The service worker keeps each step’s reports and the tab’s application binding in `chrome.storage.session`. A submit intent starts a 60-second window for navigation events, DOM changes and alarm checks to detect a confirmation. Both automatic and manual submission send the reports and confirmation URL to the engine. The launcher checks up to 200 recent posting and receipt URLs in `chrome.storage.local` so it can reopen the panel after a restart. When a page ignores a resume set through a `DataTransfer`, the service worker sets the file through `chrome.debugger` with `DOM.setFileInputFiles`.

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

### Re-filtering on rule changes

When `PATCH /api/settings/profile` changes discovery filter rules, the server re-evaluates open postings automatically without re-polling boards. Non-baselined open postings run immediately in the request: each row's filter verdict and reason update against the new rules, newly passed postings decompress their description from `job_posting_descriptions` to run skill tagging and insert into `job_postings_fts`, and newly skipped postings drop from `job_postings_fts`. The response returns `{ profile, refiltered }` with evaluated, newly passed, and newly skipped counts. Baselined open postings are re-filtered afterward in a chunked background sweep so saving rules stays fast even with a large backlog. Both paths share one write path. A posting that clears every rule but experience, and whose `experience_parser_version` is stale or null, is parsed from its description before its verdict is decided.

### Experience requirement

`apps/server/src/pipeline/experience.ts` parses the fewest years of experience a description requires, with regular expressions and rule tables and no model call. It reads the description line by line and tracks headings. Lines under a preferred heading, such as **Preferred** or **Nice to have**, never count, and neither do lines under **Benefits**, **Meet the team**, or **What success looks like**. Any other heading counts as required, and so does a line with no heading above it.

- Inside one sentence, alternatives take the minimum, so `7+ years, or a PhD with 4+ years` requires 4. A range counts from its low end.
- A line that opens with `OR` or `Alternatively` is an alternative to the line before it, so the two take the minimum.
- Across other sentences and lines, the maximum holds.
- Guards drop numbers that are not a floor for the candidate: company history, ages, the length of a program, contract, or work period, pay bands, years offered instead of a degree, preferred or nested sub-requirements, and anything over 20 years.

`experience-fixtures.json` holds about 690 labeled lines from real descriptions. Its table test runs every line. A fixture relabeled from the original evidence carries a `note` saying why.

The `discoveryRules.maxRequiredExperienceYears` rule skips a posting whose requirement is above it, with a reason such as `Requires 5+ years of experience; you allow up to 4`. Null accepts any requirement. The rule runs last, so a reason that starts with `Requires ` means every other rule passed. The default limit is `experienceCeilingYears(yearsExperience)`, which is `max(yoe + 2, floor(yoe * 1.5))`. That gives 2 for 0 years, 4 for 2, 7 for 5, 12 for 8, and 15 for 10. A limit of 15 or more is stored as null. Job cards and the job detail never show the parsed requirement.

Every open posting that is passed, or skipped by the experience rule, carries the current parser version, and its verdict reflects that parse. `openDatabase` calls `backfillExperienceRequirements` before `tagPendingPostings`. The backfill reads those postings through `idx_job_postings_experience_pending` whenever their version differs, parses them again, and re-decides their verdict with the same write path as re-filtering. Raising `EXPERIENCE_PARSER_VERSION` re-parses every finding on the next start, and a current database costs one indexed read and no writes. On a copy of the dogfooding data, the first backfill parsed 18,238 passed postings in about 3.7 seconds. Postings skipped by another rule keep a stale or null version until a rule change would let them pass. A posting whose body arrives on a later poll is parsed and re-decided then. A reopened posting is brought current on the next start.

`pnpm run experience:audit -- [--db <path>] [--ceiling <years>] [--samples <n>] [--seed <n>]` opens SQLite read-only and parses every open posting that clears every other rule. It prints how many state a requirement, the distribution of required years, how many the ceiling would skip, and seeded evidence samples per bucket. The ceiling defaults to the profile's limit, and the database defaults to `NIGHTSWATCH_DATA_DIR`.

### Score

`listFindings` scores every finding each time Mission Control loads, so a profile edit applies on the next load. The candidate side reads the profile's skill list, the target roles, and the `base_resume` and `story` knowledge docs. Each profile skill resolves through `canonicalizeSkill`, so `Go` resolves even though prose `go` never tags.

| Signal | Points | Rule |
| --- | --- | --- |
| Skills | 40 | Matched share of the posting's skills, times `min(1, skills / 5)`. Vendors such as `openai` and the posting company's own name are excluded. |
| Relevance | 25 | Percentile rank of `bm25(job_postings_fts)` for one OR query of the candidate's distinct terms. Title matches weigh 3 times description matches. |
| Title | 20 | 1 when the title contains a target role, otherwise the best share of a role's words found in the title. |
| Freshness | 15 | Hourly sniper decay from `effectiveLiveAtMs`: full (15.0) for 0–2h, 12.0 at 6h, 8.3 at 24h, 3.8 at 48h, 1.5 at 72h, then halving every 24h. Uses `discovered_at` when `published_at` is null or a same-day midnight-UTC date-only stamp (`< 36h` before discovery). |

Each poll also fills `published_at` on stored postings that lack it, from the dates a listing reports for postings it already knows. Hydrating sources pass the listing row's date when it has one, as Uber and Oracle do with `PostedDate`. Sources whose listing rows carry no date keep aging older postings from `discovered_at`.

On a database with 813 findings, one Mission Control load spends about 30 ms on scoring. The BM25 query takes most of it.

## Company logos

The server resolves company logos, so the browser never contacts a logo provider. The code lives in `apps/server/src/logos/`.

- `CompanyAvatar` in `apps/web` tries the posting's `companyLogoUrl` first, then `GET /api/logos/<domain>?v=<logoVersion>`, then the company initial. `deriveCompanyDomain` in `apps/web/src/lib/company-logo.ts` takes the domain from the posting URL or the company name.
- `LOGO_PROVIDERS` in `resolve.ts` lists the providers in order. logo.dev runs only when the `logo_dev` secret is saved. It requests `fallback=404`, so an unknown domain returns `404` instead of a generated monogram. Hunter (`logos.hunter.io`) needs no key and returns `404` for a domain it has no logo for. The last provider reads `https://<domain>/favicon.ico`.
- A provider counts only when it answers `2xx` with a raster `image/*` type and a body of 1 byte to 512 KB within 5 seconds. SVG is refused because it can carry script.
- `company_logos` keeps a found logo for 30 days and a miss for 7 days. A miss is stored only when at least one provider answered. When every request fails at the network level, nothing is stored and the next request tries again.
- Concurrent requests for one domain share one resolution.
- Saving or clearing the logo.dev key empties `company_logos` and drops resolutions already in flight, so the next request walks the new provider list. Settings and secret updates return a non-secret `logoVersion` based on the key's update time, or `hunter` when no key is saved. The web app updates visible avatars on save, replacement, or removal. The extension receives versioned logo URLs when it matches a posting. Browsers can reuse successful responses for 30 days. Requests with a stale version receive `Cache-Control: no-store`.

## HTTP and SSE API

`apps/server` exposes JSON endpoints under `/api/*` and a real-time SSE stream validated against `@nightswatch/shared`.

- `GET /api/usage?range=7d|month|all` returns totals by stage and date. Each date bucket and stage includes totals for every provider used in the selected range. The server groups the last seven or 30 local days by day and all history by month.
- `GET /api/usage/plans` reads enabled providers through Codex app-server, Claude's `get_usage` control request and `agy usage --json`. The server probes each provider at most once a minute and answers with the last good reading while a newer probe runs. A failed probe keeps the last good reading, or returns an empty list of windows when the provider never read successfully.
- Health and status checks run through `GET /api/health` (`HealthResponseSchema`), which reports `status`, `service`, `version`, `authMode`, `schemaVersion`, `mobileApiVersion`, `uptimeSeconds`, and `revealFiles`. `revealFiles` is true when the server runs on macOS and the request's TCP peer is loopback (`127.0.0.1`, `::1`, or `::ffff:127.0.0.1`). Forwarded headers do not count.
- `GET /api/boards` lists the catalog with health (`BoardListResponseSchema`). It accepts `q` (case-insensitive match on token or company), `status`, and `limit`, and reports `total` before `limit` applies. `GET /api/boards/summary` reports per-source counts of active, cooling down, paused, and retired boards, plus the latest harvest run (`BoardCatalogSummarySchema`). `POST /api/boards/harvest` starts a background harvest for `sources` (default all) and returns HTTP `202` with the run, or HTTP `409` while one is running. `POST /api/boards` adds a `manual` board from a source and token or from a `url` (`CreateBoardRequestSchema`). It returns HTTP `400` for an unsupported URL, `404` for a board that does not exist, and `409` for a duplicate `(source, board_token)`. `PATCH /api/boards/:id` sets `status` to `active`, `paused`, or `retired` (`UpdateBoardRequestSchema`). `POST /api/scan` polls the due boards and reports `boardsPolled`, `boardsCoolingDown`, `unreadableCount`, and per-board `boardErrors`.
- `GET /api/applications` filters by `bucket`, `status`, `source`, `company`, and `q`.
- `POST /api/postings/<id>/application` returns `{ applicationId }` with HTTP `201` when it creates the application and HTTP `200` when it exists.
- `POST /api/postings/<id>/prepare` opens the posting's application if needed and queues Prepare (`PreparePostingResponseSchema`). It returns HTTP `202` when it queues a job, HTTP `200` with the existing job, and HTTP `409` for a dismissed posting or a read-only application.
- `POST /api/postings/<id>/dismiss` and `POST /api/companies/dismiss` (`DismissCompanyRequestSchema`) return the postings the call dismissed (`PostingDismissalSchema`). A posting with a submitted application cannot be dismissed, so `/dismiss` returns HTTP `409` for one and a company dismissal skips it. `POST /api/postings/restore` (`RestorePostingsRequestSchema`) clears the dismissals and resumes the Prepare jobs and Submit Runner runs they held.
- `POST /api/applications/<id>/submit` queues a Submit Runner run. The [Submit Runner](#submit-runner) section lists its other routes.
- `POST /api/applications/<id>/resume/chat` runs one Resume Composer turn (`ResumeChatRequestSchema`: `instruction`, `expectedUpdatedAt`, up to 3 plain text `attachments` of at most 20,000 characters each, and optional `provider`, `model`, and `thinkingLevel` overrides of the `tailor_resume` route). Each turn is a stateless agent run with no stored session: the prompt replays the job posting, evidence, base resume, and initial tailoring first, then the current resume, earlier turns with their attachments and exact before and after text, and the new instruction with its attachments, so consecutive turns share a cacheable prefix. The agent edits from the current tailored resume through `apply_resume_edits`, and the result passes the same validation as a full tailor (1 page, fill of 95% or more, locked header). The server commits the resume, PDF, and turn in one transaction after checking `updated_at` again, publishes `application.updated`, and returns `ResumeChatResponseSchema` (`turn`, `tailoredResume`). A turn that changes nothing commits with no changes and leaves the resume and PDF as they were. It returns HTTP `409` for a read-only application and HTTP `409` with `code` `no_tailored_resume`, `tailor_running`, or `stale` when the resume is missing, a full tailor runs, or `updated_at` differs from `expectedUpdatedAt` before or after the run. `ApplicationDetailSchema.resumeChatTurns` lists the turns, oldest first.
- `POST /api/applications/<id>/resume/reveal` runs `open -R` on the application's tailored resume PDF, so Finder selects it, and returns HTTP `204`. It returns HTTP `403` unless the request passes the `revealFiles` check and HTTP `404` when the PDF is not on disk. The browser never sends a path. The PDF tab shows **Show in Finder** when the PDF exists and health reports `revealFiles`.
- `PATCH /api/applications/<id>/fields/<fieldKey>` updates one typed answer (`UpdateFieldAnswerRequestSchema`) and returns HTTP `409` for a read-only application.
- `GET /api/logos/:domain` returns the cached or newly resolved logo bytes with their content type, or HTTP `404` when no provider has one. It returns HTTP `400` unless `:domain` is a lowercase hostname with an alphabetic TLD, so IP literals, ports, paths, `localhost`, and LAN TLDs such as `.local` never reach a provider.
- `PUT /api/connections/secrets/:id` saves a trimmed secret or deletes it when `value` is `null` (`SetConnectionSecretRequestSchema`), and returns `connectionSecrets`. `GET /api/settings` reports `connectionSecrets`, a boolean per secret read from `connection_secrets` on each request. `PATCH /api/settings` cannot change it.
- `POST /api/connections/mobile/pairing-code` issues a 10-minute one-time iOS pairing code (HTTP `201`) with `engineUrl`. `GET /api/connections/mobile` lists paired devices without their tokens, and `DELETE /api/connections/mobile/:id` revokes one at once. `POST /api/mobile/pair` trades the code and device details (`PairMobileRequestSchema`) for a bearer token starting with `nwm_` (HTTP `201`, or `401` for a wrong, used, or expired code). `GET /api/mobile/status` validates a paired mobile bearer token and returns the device record with `engineUrl`.
- Save `linq_api_key`, enable `connections.linq` and call `POST /api/connections/linq/test` to verify an active iMessage line. `POST /api/connections/linq/pairing-code` returns its number and a code valid for ten minutes. Text the code in a private chat. The server runs `linq webhooks listen --events message.received --json` with the saved token. Install the Linq CLI on the server and add it to `PATH`. The listener checks the line and optional recipient number before pairing, then requires both sender and chat ID. Replacing the key, changing the recipient or disabling Linq revokes pairing.
- `POST /api/connections/linq/send-test` sends to the paired chat. `GET /api/connections/linq/raven.vcf` downloads the contact. `GET /api/notifications` returns the last 100 alerts. Gmail classification and alerts run without a model. Raven uses the `assistant` CLI route for replies with up to 16 recent messages and bounded read-only queries.
- Read and mutation endpoints serve Mission Control snapshots (`MissionControlResponseSchema`), which carry `findings` with their match scores, best first, application detail views (`ApplicationDetailSchema`) with `fields`, `prepare`, and `submitRun`, and daemon state updates through `PATCH /api/runtime` (`UpdateDaemonStateRequestSchema`).
- `GET /api/events` streams `connected`, `heartbeat`, `gmail.updated`, `linq.updated`, `application.updated`, `postings.dismissal_changed`, `postings.updated`, `daemon.state_changed`, `tailor.trace_updated`, `resume_chat.progress`, `onboarding.agent_updated`, `eval.updated`, and `prep.updated` events.

## Interview Prep

Interview Prep stores DSA and System Design notes in a single `prep_pages` tree managed by migration `0046_interview_prep.sql`, with optional 1-to-1 `prep_dsa_meta` rows, standalone `prep_diagrams` rows for Excalidraw scenes and SVG previews, and an FTS5 index (`prep_pages_fts`) kept in sync by SQLite triggers.

- `openDatabase` seeds the two root pages (`prep-root-dsa` and `prep-root-system-design`) idempotently through `ensurePrepRootPages`.
- `apps/server/neetcode-catalog.json` holds the normalized NeetCode catalog snapshot (patterns, Blind 75 and NeetCode 150 lists, video links, and curated company tags). `apps/server/src/prep/leetcode.ts` fetches public problem statements from LeetCode's GraphQL endpoint on demand and sanitizes HTML through an allowlist parser.
- `apps/server/src/http/prep.ts` exposes `/api/prep/tracks/:track`, `/api/prep/catalog`, `/api/prep/pages/*`, `/api/prep/import/leetcode`, and `/api/prep/diagrams/*`, publishing `prep.updated` SSE events on mutations.
- `apps/server/src/http/extension.ts` exposes `POST /api/extension/prep/lookup` and `POST /api/extension/prep/capture` under extension bearer auth so the Chrome extension stays silent on LeetCode and NeetCode until an Accepted submission fires, then captures notes and passing code back into SQLite.

Authentication is controlled by `NIGHTSWATCH_AUTH_MODE` in `apps/server/src/config.ts`.

- In `token` mode (default in Docker), the server requires a single instance token provided by `NIGHTSWATCH_TOKEN` or auto-generated once into `<dataDir>/instance.token` with `0600` permissions. Browsers and Electron use the same token sign-in form and `HttpOnly` session cookie for HTTP and EventSource. API clients pass an `Authorization: Bearer` header.
- In `local` mode (default for loopback development), the server binds to `127.0.0.1` without requiring a token for direct loopback requests. Non-loopback peers, non-loopback `X-Forwarded-For` or `Forwarded` headers, and requests presenting an invalid or revoked `Authorization` header are rejected with HTTP `401`.
- In both modes, a valid paired mobile bearer token (`Authorization: Bearer nwm_...`) authenticates `/api/*` requests and stamps `mobile_tokens.last_used_at`. `POST /api/mobile/pair` stays public so an unpaired device can redeem a one-time code.
- In both modes, `/api/extension/*` skips the instance token and requires a paired extension token instead, as the [engine API](#browser-extension-and-engine-api) section describes. `NIGHTSWATCH_EXTENSION_ID` pins those routes to one Chrome extension.

## Seed and checkpoint workflow

Development and automated tests avoid binary database fixtures in git.

- Typed seed scripts in `apps/server/src/db/fixtures/` build realistic states by executing real Drizzle migrations first. Run `pnpm run db:seed -- <scenario>` with `fresh`, `onboarded`, `active-autopilot`, `manual-review`, or `ready-to-submit`. `ready-to-submit` holds one application per automatic board at `review_before_submit`, with Auto Submit off.
- Local session snapshots use `pnpm run db:checkpoint -- save <name>`, `restore <name>`, and `list`, storing copies under `<dataDir>/checkpoints`.
- Unit and integration tests in Vitest run against in-memory SQLite (`NIGHTSWATCH_DB_PATH=:memory:`) with recorded JSON fixtures for external ATS and LLM responses.

## Remote and Local deployment models

One codebase supports both homelab and local desktop operation.

- **Remote deployment (homelab Docker Compose).** The container built from `Dockerfile` runs `node apps/server/dist/index.js` on `0.0.0.0:3000`, serves `apps/web/dist` from `NIGHTSWATCH_WEB_DIST`, and persists all state under `./data:/data`. Users connect over LAN or Tailscale from any browser, an installed PWA, or the macOS Electron app in Remote mode.
- **Local deployment (macOS Electron or direct checkout).** The host runs `apps/server` bound to `127.0.0.1` and discovers CLI binaries already on the host `PATH`. Electron reads the login shell PATH once and starts a child in local auth mode with its own SQLite database in `userData/data`. It reuses `userData/server-port` when available and requests an OS-assigned port otherwise. The server publishes the bound port before handling extension pairing. Electron waits for `server.started` and a successful health check before opening the window. Changing servers or quitting stops only that child.
- **macOS packaging.** On a Mac with Node 24 and pnpm, `pnpm run desktop:pack` builds an unsigned app, DMG, ZIP and update manifest for the host architecture under `apps/desktop/release`. Electron loads its shell from ASAR. The web bundle, production server deployment and standalone Node 24 executable live under `Contents/Resources` outside ASAR. Native modules and the edit MCP subprocess use the same Node runtime. Run `node apps/desktop/scripts/smoke-package.mjs` to exercise a temporary copy and profile with host provider CLIs and Tectonic. Screenshots go to `artifacts/desktop-local`.
- **Desktop updates.** Stable `vX.Y.Z` tags publish Apple silicon builds. With `CSC_LINK` configured, CI requires signing and notarization. Packaged Macs check GitHub Releases at launch and every six hours. Unsigned builds offer **Download** to open the newer DMG or release page in the browser. Developer ID builds download the ZIP in the background. Only an explicit install stops the owned server and hands off to Squirrel.Mac. Development builds skip checks.

## Persistent `/data/bin` CLI strategy in Docker

The `Dockerfile` builds on `node:24-bookworm-slim` and pre-installs the static musl Tectonic binary for the target architecture (in `/usr/local/bin/tectonic`). On `linux/amd64` it also installs Google Chrome, which the Submit Runner launches with `channel: "chrome"`. Google ships no Linux arm64 build, so `linux/arm64` images have no Submit Runner and assisted submission through the extension is the only path there. It intentionally excludes `codex`, `claude`, and `agy` CLIs from the image.

Instead, the container configures persistent paths inside the `/data` volume.

- `PATH` prepends `/data/bin` so user-installed CLI binaries persist across container restarts and image upgrades.
- `XDG_CONFIG_HOME=/data/config`, `XDG_DATA_HOME=/data/share`, and `XDG_CACHE_HOME=/data/cache` keep OAuth tokens, CLI settings, and caches inside `/data`.
- Users install, authenticate, and upgrade only the subscription CLIs they use without rebuilding the Docker image.
