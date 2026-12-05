# Nightswatch product specification

Nightswatch is an autonomous job-application daemon with a power-user control plane. It polls Greenhouse, Ashby, and Lever job boards, filters postings deterministically against your profile, extracts keywords, tailors your resume, and autofills and submits applications on autopilot.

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

Onboarding omits company selection, Gmail setup, and Linq setup. Nightswatch pulls from a built-in catalog of Greenhouse, Ashby, and Lever boards instead of asking you to pick companies up front.

## Sidebar

The collapsible sidebar holds the single list of application agents. Nightswatch does not duplicate this list on a separate Applications page.

- The top area contains a search input and a filter button for company, status, and related criteria.
- **Needs Your Input** stays pinned at the top for applications paused for approval or blocker handoff.
- **Working** and **Submitted** anchor near the bottom directly above the bottom icon dock. **Working** sits above **Submitted**, and **Submitted** starts collapsed.
- The bottom icon dock opens **Gmail** (a recruiting-only feed linked to applications) and **Settings**.
- Filtered postings stay out of the sidebar.

## Mission Control

Mission Control is the home view shown when you open Nightswatch or click **Nightswatch** in the breadcrumb.

- Top controls include the operating mode selector, global **Paused** switch, live daemon status, **Scan Now**, and **Paste Job URL**. **Paste Job URL** runs Nightswatch on a single Greenhouse, Ashby, or Lever URL and rejects other boards.
- **Since You Last Visited** shows compact counts for submitted, needs input, and matched applications backed by a server-persisted `lastVisitedAt` timestamp.
- **Needs Your Input** lists waiting applications as single-line rows that open on click.
- **Active** tracks live hiring stages (`screening`, `interviewing`, `post_interview`, and `offer`). Recruiting mail arriving via Gmail IMAP advances these stages automatically.
- **Recent Runs** lists recent agent runs as single-line rows that open on click.
- **Filtered / Skipped** logs deterministically skipped postings with the exact skip reason and a one-click **Run Anyway** override.
- **Closed / Archived** groups terminal outcomes (`rejected`, `withdrawn`, and `dismissed`).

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
- **Job Discovery** configures target roles, seniority, locations, remote and hybrid preferences, compensation, polling interval (default 15 minutes), and optional daily submission cap.
- **Appearance** selects light, dark, or custom themes with SF Pro typography and crisp density.
- **Notifications** sends Linq alerts only when an application enters **Needs Your Input**. Email alerts and periodic recaps are out of scope for the initial build.
- **Providers** manages subscription CLIs (`codex`, `claude`, and `agy` OAuth) behind one provider interface. It displays install status, sign-in status, exact login commands, health checks, and token and run counts without dollar cost estimates. API keys and Ollama are excluded from the initial build.
- **Stage Model Routing** assigns a provider, model, and reasoning effort to each pipeline stage.
- **Prompts** displays and edits the system prompt for each stage, with a reset-to-default action.
- **Connections** manages Gmail IMAP, Linq iMessage, job boards, and portfolio sources with sync status and reconnect controls. Gmail IMAP provides the recruiting feed, automatic stage updates, and verification-code lookup. Linq iMessage delivers blocker notifications and two-way status questions.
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
