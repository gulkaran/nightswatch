# Nightswatch product specification

Nightswatch is a job discovery and application daemon with a power-user control plane. It polls employer job boards directly, filters postings deterministically against your profile, extracts keywords, tailors your resume, and autofills applications.

Nightswatch is moving to a discover-first flow. You discover and curate postings, then apply to the jobs you like. Autopilot stays an explicit opt-in.

## Apply tiers

Each job source declares how Nightswatch can apply to its postings.

- **Tier 1 (`auto_apply`).** Greenhouse, Ashby, Lever, and Workable. The Tier 1 workflow uses headless Playwright to fill and submit forms or pause for approval first. Workable supports discovery and URL ingestion. Its form automation is pending.
- **Tier 2 (`extension_assist`).** Rippling, Gem, SmartRecruiters, Workday, Oracle, iCIMS, Jobvite, JazzHR, and the Amazon, Google, Apple, IBM, Uber, and Meta career sites. Nightswatch already discovers these postings. Applying is planned. Nightswatch will tailor the resume PDF and prepare answers, and a Nightswatch Chrome extension will autofill the live form in your own browser.

Nightswatch pulls only from employer ATS boards and company career pages. It does not use job aggregators, and it focuses on North American companies.

## Operating modes and daemon control

Three operating modes govern how far the daemon advances each matching job posting.

- `Full Autopilot` (`full_autopilot`) discovers postings, filters them, extracts keywords, tailors the resume, autofills the form, and submits the application without pausing.
- `Approve Before Submit` (`approve_before_submit`) runs through resume tailoring and form autofill, then pauses each application in **Needs Your Input** until you review and submit it.
- `Discover` (`discover`) discovers and indexes matching postings without tailoring resumes or submitting applications.

Additional daemon rules prevent accidental mass submissions and handle external blockers.

- The global **Paused** switch halts all background polling and pipeline work. It stays synchronized with active schedules.
- The first sync on a fresh instance only discovers and indexes postings. It never queues the initial backlog for automatic submission.
- An optional daily submission cap in Settings stops automatic submissions once the day's limit is reached.
- Resolvable friction, such as email verification codes fetched over Gmail IMAP, resolves automatically.
- Unresolvable external blockers route the application to **Needs Your Input** for manual handoff. From there, you open the original posting, download or copy the tailored PDF and answers, and mark the application as submitted or dismiss it. Nightswatch does not embed a remote browser or VNC view.

## Onboarding

First-run onboarding collects only the setup required to start discovering jobs.

1. Connect one or more subscription CLI providers (`codex`, `claude`, or `agy`).
2. Upload your base resume to convert it to LaTeX and run initial onboarding research.
3. Configure your discovery filters.

Onboarding omits company selection, Gmail setup, and Linq setup. A fresh instance starts with 22 starter boards on Greenhouse, Ashby, and Lever plus six company career sites, so you do not pick companies up front.

## Board catalog

Nightswatch stores every board it polls in its SQLite database. You can list, add, pause, resume, and retire boards in **Settings > Connections** or through `/api/boards`, and the next poll follows the change.

- A poll skips paused and retired boards.
- A board that times out or returns server errors 3 polls in a row cools down for 15 minutes. The cooldown doubles on each further failure, up to 24 hours.
- A board that rate-limits Nightswatch cools down at once for as long as the board asks.
- A board that no longer exists cools down for 24 hours and is flagged so you can retire it.
- The first successful poll after a cooldown resets the board to healthy.

A harvest grows the catalog with boards found on the web. It reads Common Crawl's index of supported ATS board URLs, checks each new board against its live listing, and adds only boards with at least one open posting in the US or Canada or open to remote work from anywhere. Run it from **Harvest boards** in **Settings > Connections** or with `pnpm run boards:harvest`. A harvest takes several minutes and runs again safely. It skips boards you already have, so it never brings back a board you paused or retired.

- A new board indexes its existing postings without queueing them until its first successful poll, so a large harvest or a new company career site does not flood the pipeline. Its later postings are queued normally.
- A board you add yourself skips the North America check. Paste a board or job URL, or enter a board token and choose its source.

## Sidebar

The collapsible sidebar holds the single list of application agents. Nightswatch does not duplicate this list on a separate Applications page.

- The top area contains a search input and a filter button for company, status, and related criteria.
- **Needs Your Input** stays pinned at the top for applications paused for approval or blocker handoff.
- **Working** and **Submitted** anchor near the bottom directly above the bottom icon dock. **Working** sits above **Submitted**, and **Submitted** starts collapsed.
- The bottom icon dock opens **Gmail** (a recruiting-only feed linked to applications) and **Settings**.
- Filtered postings stay out of the sidebar.

## Mission Control

Mission Control is the home view shown when you open Nightswatch or click **Nightswatch** in the breadcrumb.

- Top controls include the operating mode selector, global **Paused** switch, live daemon status, **Scan Now**, and **Paste Job URL**. **Paste Job URL** opens a single posting from any supported ATS or company career site.
- **Since You Last Visited** shows compact counts for submitted, needs input, and matched applications backed by a server-persisted `lastVisitedAt` timestamp.
- **Needs Your Action** lists applications waiting on you, grouped by company.
- **Recent Findings** lists every open posting that passed your filters, grouped into collapsible companies. Each finding shows a match score from 0 to 100 and the skills you have and lack. The best match comes first.
- The score comes from your profile skills, base resume, stories, and target roles. It makes no AI call, so an edit to your profile re-scores every finding on the next load.
- Opening a finding creates its application. **Tailor resume** extracts keywords with the fast model first when the posting has none.

## Application View

Each application opens in a single center canvas with three sections.

- **Job Posting** displays the company logo, title, salary range, location, full description, AI-highlighted matched keywords, missing and stretch skills, and the deterministic filter verdict.
- **Tailored Resume** shows the compiled PDF preview alongside a diff against the base resume. It becomes read-only once submitted.
- **Application Answers** lists every filled form question and answer. Answers are editable while awaiting approval or in manual mode, and become read-only once submitted.

Each section has its own conversation thread in the bottom composer. **Tailored Resume** and **Application Answers** chats reuse the agentic tool-calling editing loop while the application is editable. After submission, **Tailored Resume** and **Application Answers** lock while **Job Posting** chat stays open for interview preparation.

## Settings

Settings exposes ten configuration areas for the daemon and candidate profile.

- **General** controls pausing and resuming background work, time zone, and language.
- **Profile** stores a single candidate profile in the initial build. It holds contact information, experience, education, skills, portfolio links, work authorization, sponsorship, relocation, availability, salary expectations, supporting documents, and reusable stories. Multiple profiles and multiple base resumes are deferred.
- **Job Discovery** configures target roles, seniority, locations, remote and hybrid preferences, compensation, polling interval (default 15 minutes), how many days closed postings are kept before deletion (default 7), and optional daily submission cap.
- **Appearance** selects light, dark, or custom themes with SF Pro typography and crisp density.
- **Notifications** sends Linq alerts only when an application enters **Needs Your Input**. Email alerts and periodic recaps are out of scope for the initial build.
- **Providers** manages subscription CLIs (`codex`, `claude`, and `agy` OAuth) behind one provider interface. It displays install status, sign-in status, exact login commands, health checks, and token and run counts without dollar cost estimates. API keys and Ollama are excluded from the initial build.
- **Stage Model Routing** assigns a provider, model, and reasoning effort to each pipeline stage.
- **Prompts** displays and edits the system prompt for each stage, with a reset-to-default action.
- **Connections** manages Gmail IMAP, Linq iMessage, job boards, company logos, and portfolio sources with sync status and reconnect controls. **Job boards** shows active, cooling down, paused, and retired counts per source and the latest harvest. It adds a board by URL or token, searches the catalog to pause, resume, retire, or restore a board, and starts a harvest. Gmail IMAP provides the recruiting feed, automatic stage updates, and verification-code lookup. Linq iMessage delivers blocker notifications and two-way status questions. **Company logos** shows whether logos come from logo.dev or the free Hunter API, and saves or clears a logo.dev publishable key. Nightswatch never shows a saved key again.
- **Schedules & Night Mode** defines recurring work windows and one-time sessions with start time, end time, time zone, and operating mode. When enabled, the active schedule sets the operating mode. When disabled, your manual mode selection applies.

## Build order

Delivery proceeds in seven vertical phases.

0. **Phase 0 (monorepo skeleton and Docker).** Set up `pnpm` workspaces, `packages/shared`, `apps/server` serving `apps/web`, SQLite with Drizzle migrations, FTS5 indexing, typed seed scenarios, `Dockerfile`, and `docker-compose.yml`.
1. **Phase 1 (headless engine pipeline).** Build Greenhouse, Ashby, and Lever polling, deterministic filtering, fast AI keyword extraction, agentic Tectonic resume tailoring with diffs, Playwright autofill, and trace and Q&A persistence.
2. **Phase 2 (API and real-time event stream).** Expose HTTP endpoints for Mission Control stats, sidebar lists, application details, Paste Job URL, and mode switching, plus SSE live updates.
3. **Phase 3 (app shell, sidebar, and Mission Control).** Wire onboarding, the collapsible sidebar, and Mission Control to live server data.
4. **Phase 4 (application canvas).** Build breadcrumbs, vertical snap transitions, the left TOC indicator, the floating context box with the Trace dropdown and context window indicator, and the three-thread composer.
5. **Phase 5 (Settings control plane).** Implement providers, stage model routing, prompt editing, profile management, job discovery rules, schedules, and Gmail and Linq connections.
6. **Phase 6 (macOS Electron app).** Wrap `apps/web` in a thin macOS shell supporting Remote homelab connections, Local daemon spawning, Dock badges, and native notifications.
