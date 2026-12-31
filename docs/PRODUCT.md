# Nightswatch product specification

Nightswatch is a job discovery and application daemon with a power-user control plane. It polls employer job boards directly, filters postings deterministically against your profile, and ranks every match. For the jobs you pick, it tailors your resume, drafts every application answer, and submits the application headlessly or fills it in your own browser.

You review findings and press **Prepare** on the jobs you like, or turn on **Auto Prepare** to prepare every new finding. Nothing is submitted without your **Submit** unless you turn on **Auto Submit**.

## Submit modes

Each job source has a submit mode, `automatic` or `assisted`, in `SOURCE_REGISTRY`. The UI never shows it.

- **`automatic`.** Greenhouse, Ashby, Lever, and Workable. The Submit Runner fills and submits these applications in headless Chrome, either when you press **Submit** or on its own with **Auto Submit** on.
- **`assisted`.** Rippling, Gem, SmartRecruiters, Workday, Oracle, iCIMS, Jobvite, JazzHR, BambooHR, Breezy HR, Pinpoint, Dover, YC Work at a Startup, and the Amazon, Google, Apple, IBM, Uber, Meta, Microsoft, Netflix, Tesla, Bloomberg, Intuit, and Electronic Arts career sites. You open the posting in Chrome, and the Nightswatch extension fills the form from the prepared answers. You press the employer's submit button yourself.

The extension also finishes an automatic application that the Submit Runner cannot, such as one behind a CAPTCHA or a sign-in. The Form Driver that both use has page layouts for Greenhouse, Lever, Ashby, Workable, and Workday.

Nightswatch focuses on North American roles and polls employer ATS boards and company career pages directly. If Tesla denies access, Nightswatch uses [Stapply’s daily copy of Tesla’s careers feed](https://data.stapply.ai/sources/tesla). New Tesla postings can take an extra day to appear. The posting links still lead to Tesla, and each job keeps its original Tesla ID.

## Prepare, submit, and daemon control

Prepare is the job that readies one application. It extracts keywords and tailors the resume. On Greenhouse, Ashby, and Workable it also captures the form and drafts answers. Other boards provide their questions on the live page. When it finishes, the application waits in **Needs Your Input** with a reason.

- `review_before_submit` means an automatic application is ready for your review and **Submit**.
- `extension_required` means the application is ready to finish in your browser.
- `unresolved_fields` means a required field has no answer. Answer it in **Application Answers**, and the application moves to the board's next step.

Two switches in **Settings > General** decide how much runs without you. Both start off.

- **Auto Prepare** queues Prepare for each new posting that passes your filters when a poll finds it. Turning it on asks you to confirm, because each Prepare spends model usage. With it off, new postings wait in **Recent Findings** until you press **Prepare** or **Dismiss**.
- **Auto Submit** lets the Submit Runner submit an automatic application as soon as Prepare finishes. It submits only when every answer is ready. Lever reads its form in the Submit Runner when Auto Submit is on.

The Submit Runner checks five gates before it clicks submit. The board must be automatic. You pressed **Submit**, or Auto Submit is still on. Every field on the page has a ready answer, and every field reads back as that answer. The page shows no CAPTCHA or sign-in wall. A gate that fails moves the application to **Needs Your Input** with the reason. The Submit Runner never solves a CAPTCHA or signs in, and it never runs again after a submit click it could not confirm.

- A CAPTCHA routes the application to `blocker_captcha`, and a sign-in wall routes it to `blocker_auth`. Finish it in your browser with the extension.
- A submit click with no confirmation within 30 seconds routes the application to `submit_unconfirmed`. The click may have reached the employer, so Nightswatch never tries it again. Check the posting, then finish it in your browser.
- A fill that did not take, or a run that broke, routes the application to `blocker_submission_error`. Press **Submit** to try again.

These daemon rules also apply.

- The **Pause** button on Mission Control and the **Background work** switch in **Settings > General** set the same daemon state.
- The first sync on a fresh instance only discovers and indexes postings. It never queues Prepare for the initial backlog.
- Mission Control's **Usage** card shows this month's AI runs, tokens, and estimated cost for enabled providers.
- A blocked application ends in your browser. **Open posting** opens the original posting, the extension fills it, and **Mark as Submitted** in the extension records what each field held. Nightswatch does not embed a remote browser or VNC view.

## Browser extension

The Nightswatch Chrome extension (`apps/extension`) fills prepared applications in your own browser. It holds no AI and no database. It reads and writes only through the Nightswatch server.

1. In Nightswatch, open **Automation > Connections > Browser extension** and press **Pair extension**. Nightswatch shows the engine address and a one-time code that expires after 10 minutes.
2. In the extension's options page, enter the Nightswatch address, the code, and a name for this browser, then press **Pair**.
3. Open a prepared posting. The panel opens automatically on recognized job pages. Click the toolbar button to reopen it.

The side panel matches the tab and its frames to a stored posting. For a prepared application, it lists the step’s missing required fields.

- **Autofill** fills profile details and stored answers and attaches the tailored resume across frames. Nightswatch then drafts remaining questions in the background. The panel shows how many answers are in progress. A spinning ring marks each pending text question. Verified fields flash green and fields needing attention get an amber outline.
- On generic forms, Autofill reads field instructions and available choices. Numbered links use your website, LinkedIn and GitHub in order. Set **Profile > Conflict of interest** to **No** to answer direct disclosure questions with “No”. An unspecified preference leaves the decision to you.
- Click the crow on an AI-filled text answer to see its edit history. Type an instruction and press Enter to revise the current text, including any manual edits. Shift+Enter adds a line. **Undo** restores the previous text on the page. The engine keeps the revision and chat history.
- **Mark as Submitted** records an application you already sent if the extension missed the employer’s confirmation. It also works after a reload when no fill reports remain.

After you press Submit, the extension watches for a confirmation page or a visible receipt replacing the form. It records the submission and shows a green **Submitted** check when you reopen the posting or receipt. During a temporary connection loss, the panel keeps your current view and shows **Reconnecting to Nightswatch…** after two missed checks.

The extension never presses the employer's submit button. **Automation > Connections** lists each paired browser with its last use, and **Revoke** stops its token at once.

### Interview Prep capture

On `leetcode.com/problems/*` and `neetcode.io/problems/*`, the extension stays hidden while you solve the problem. When a submission passes with an Accepted result, the side panel opens automatically with the captured problem metadata, passing code, and suggested NeetCode patterns and company tags so you can write your intuition notes in place. Saving creates or updates the DSA page in Nightswatch, shows a checkmark confirmation, and closes the panel so you stay in your browser tab.

## Interview Prep

**Interview Prep** groups notes and problem tracking under **DSA** and **System Design**.

- Each track opens a hybrid index with a search and filter bar (search, pattern, company, difficulty on DSA, and status) above a rich Markdown document where `/page` rows link directly to child pages.
- Pages use a rich Markdown editor with live shortcuts (`### `, lists, checklists, fenced code) and slash commands (`/page`, `/problem`, `/solution`, `/diagram`, `/callout`).
- **DSA** includes a bundled NeetCode problem catalog and on-demand LeetCode GraphQL import to create pages with problem statements, patterns, company tags, complexity, and solution code.
- **System Design** embeds Excalidraw canvases (`/diagram`) with preloaded system design stencils, inline SVG previews, and a fullscreen whiteboard.

## iOS app

The Nightswatch iOS app (`apps/mobile`) connects to your Nightswatch server over HTTP and SSE with native Liquid Glass navigation. It holds no database and runs no AI.

1. In Nightswatch on desktop, open **Automation > Connections > iOS app** and press **Pair iOS app**. Nightswatch shows a QR code, the server address, and a one-time code that expires after 10 minutes.
2. On iPhone, scan the QR code under **Scan QR** or type the server address and code under **Enter Code**, then press **Pair device**. Paired tokens live in the iOS Keychain, and **Automation > Connections > iOS app** lists each device with **Revoke**.

From the iOS app you can browse **Discover**, paste a job URL, scan boards, prepare findings, and dismiss postings with an 8-second **Undo** bar. **Applications** groups tracked roles into **Needs Action**, **Working**, and **Submitted**. Opening an application shows **Posting**, **Resume** (tailored PDF preview, diff, and Resume Composer), and **Answers** (typed field editors). Ready automatic API boards offer **Submit Application**. Assisted boards display **Finish on desktop** with **Open posting** and never offer mobile submit or autofill. **Gmail** shows recruiting emails and review actions, and **Settings** controls **Background work**, **Auto Prepare**, **Auto Submit**, appearance, and saved servers. Native push notifications are deferred.

## Onboarding

First-run onboarding collects only the setup required to start discovering jobs.

1. Connect one or more subscription CLI providers (`codex`, `claude`, or `agy`).
2. Upload your base resume.
3. Pick a model and thinking level for the two setup agents, start them, then check the profile they filled in.
4. Choose the roles, locations, and work policy to look for.
5. Add your experience and work authorization, plus voluntary EEO answers.
6. Add supporting documents, if you have any.
7. See the free connections you can turn on later in Settings.

Step 1 shows one app tile per provider: a check once it is signed in, otherwise its sign-in command. Signing out stays in Settings. The step checks again each time the window regains focus. **Continue** appears once one provider is signed in. Models and enable switches stay in Settings.

Step 3 converts your resume to LaTeX and researches your links. **Continue**, the next arrow, and every later step stay closed until both agents have finished, whether they succeeded or failed. A failed agent can be retried from its card. Replacing or removing your resume closes the later steps again.

Step 4 asks for a **Role** and a **Career level** through two selectors. Together they fill your target roles, excluded title keywords (automatically stripping exclusions that conflict with your target roles), and the most years of experience a posting may ask for. The step previews the result as one unboxed pill cloud: blue target roles followed by red struck-through excluded keywords, with a sentence stating the experience cap (for example, up to 4 years, or any experience level). Onboarding has no slider and no editable exclusion input. Choosing **Custom role...** clears target roles and focuses an input where you type job titles and press Enter or its return key button; each custom role pill can be removed. On step 5, editing **Years of experience** prefills the cap with leeway (two years over your experience, or half again as much once that is larger; 2 years allows up to 4, and 10 years allows any requirement) unless you already picked a career level on step 4. Nightswatch reads the years each description requires without a model call and skips postings that ask for more. A posting that states no requirement always passes. The parsed requirement never appears on job cards or the job detail. **Candidate > Job Discovery** holds the Role and Career level preset chips, editable target role and exclusion inputs, and **Accept jobs asking for up to N years**, a single slider from 0 to 15+ years where 15+ accepts any requirement, and editing your years of experience in **Candidate > Profile** prefills the slider again.

Step 7 lists iMessage, Gmail, and logo.dev, one row at a time, with a line on what each one adds. It has no setup controls. You turn the connections on in **Settings > Connections**. **Finish setup** completes onboarding.

Onboarding omits company selection, Gmail setup, and Linq setup. A fresh instance starts with 27 curated employer boards, twelve company career sites, and the checked-in board catalog. You can start scanning without choosing companies up front.

## Board catalog

Stripe and Anthropic publish their jobs on Greenhouse, and OpenAI uses Ashby. You can paste a job from the company’s careers page or the underlying job board. Both links open the same application. YC supports public employer pages and individual Work at a Startup job links.

Nightswatch stores every board it polls in its SQLite database. You can list, add, pause, resume, and retire boards in **Automation > Connections** or through `/api/boards`, and the next poll follows the change.

- A poll skips paused and retired boards.
- A board that times out or returns server errors 3 polls in a row cools down for 15 minutes. The cooldown doubles on each further failure, up to 24 hours.
- A board that rate-limits Nightswatch cools down at once for as long as the board asks.
- A board that no longer exists cools down for 24 hours and is flagged so you can retire it.
- The first successful poll after a cooldown resets the board to healthy.

A harvest grows the catalog with boards found on the web. It reads Common Crawl's index of supported ATS board URLs, checks each new board against its live listing, and adds only boards with at least one open posting in the US or Canada or open to remote work from anywhere. Run it from **Harvest boards** in **Automation > Connections** or with `pnpm run boards:harvest`. A harvest takes several minutes and runs again safely. It skips boards you already have, so it never brings back a board you paused or retired.

- A new board indexes its existing postings without queueing them until its first successful poll, so a large harvest or a new company career site does not flood the pipeline. Its later postings are queued normally.
- A board you add yourself skips the North America check. Paste a board or job URL, or enter a board token and choose its source.

## Sidebar

The collapsible sidebar holds navigation and two status cards. Mission Control is the one page that lists all applications.

- **Mission Control**, **Submitted**, and **Gmail** sit at the top. **Submitted** lists every application you have sent.
- **Interview Prep** holds **DSA** and **System Design**.
- **Candidate** holds **Profile** and **Job Discovery**. **Agents** holds **Providers** and **Usage**. **Automation** holds **Schedules & Night Mode** and **Connections**. Each opens its own page and saves edits automatically.
- **Settings** at the bottom opens a modal with **General**, **Appearance**, and **Notifications**.
- **Needs your action**, directly under **Mission Control**, lists the first three applications waiting on you on every page. **Plan headroom** shows how much of each enabled provider's plan is left and warns when a window drops below 20%.

## Usage

Select **Tokens**, **Est. cost**, or **Runs** to chart the last seven days, the last 30 days, or all recorded months. Each bar stacks the selected metric by provider. Hover, focus or tap a bar to see the period totals and provider breakdown. **By stage** uses the same six tasks as Model routing on the Providers page. Stacked bars compare estimated costs on a common scale. Each stage lists tokens, estimated cost and runs for each provider used in the selected period. Each provider attempt counts as one run, including retries. History starts when tracking is installed.

Costs use the provider's reported amount or an estimate at standard API rates. A plus sign marks a partial total. A dash means no run supplied that metric. **Remaining by plan** shows account-wide limits for enabled providers, independent of the selected dates.

[Weekly tokens](images/usage-week.png) · [Monthly cost](images/usage-cost.png)

## Mission Control

Mission Control is the home view shown when you open Nightswatch or click **Nightswatch** in the breadcrumb.

- The top bar holds the **Paste a job URL** input with **Scan now**, **Pause** or **Resume**, and **Paste Job URL**. **Paste Job URL** opens a single posting from any supported ATS or company career site.
- Three cards summarize your search. **Activity** shows the last five weeks day by day beside the number of applications sent this month. **Responses** shows how many applications are active and where each one stands. **Usage** charts tokens by provider. Click a day in **Activity** to see what you submitted then, or a card to open its page.
- **Since You Last Visited** shows compact counts for submitted, needs input, and matched applications backed by a server-persisted `lastVisitedAt` timestamp.
- **Needs Your Action** lists applications waiting on you. It starts open. Hovering a row shows its next step. **Submit** queues the Submit Runner on an automatic board. **Open posting** opens the posting to finish with the extension.
- **Working** lists applications that Prepare or the Submit Runner is still working on, with their progress. It is hidden when empty.
- **Recent Findings** stays open and lists undismissed postings that passed your filters. Filter by company, location, work mode, salary, match score, or how recently it was posted. Sort by time posted or match score in either direction. The default is newest first. Each finding shows a match score from 0 to 100.
- The score comes from your profile skills, base resume, stories, and target roles. It makes no AI call, so an edit to your profile re-scores every finding on the next load.
- Opening a finding creates its application. Hovering a finding shows **Prepare** and **Dismiss**, and hovering a company shows **Dismiss company**.

**Dismiss** hides a posting from findings, and **Dismiss company** hides every open posting of that company. A toast offers **Undo** for 8 seconds. A dismissed posting keeps its application, fields, and tailored resume, and any Prepare job or Submit Runner run waits until you restore it. A posting with a submitted application cannot be dismissed.

**Submitted**, in the sidebar, lists every application you have sent, newest first. It has the same search, filters, and sort, plus filters for status and the day you submitted. The day is part of the page address, so you can bookmark it.

## Application View

Each application opens in a single center canvas with three sections.

- **Job Posting** displays the company logo, title, full description, AI-highlighted matched keywords, and missing and stretch skills. The header shows the location and salary range as text with icons when available.
- **Tailored Resume** shows the compiled PDF preview alongside a diff against the base resume. Its floating composer makes one small, validated edit per message, such as tightening a bullet, and keeps the page to one full page. Each turn is saved, so you undo an edit by asking for it. A full re-tailor starts the conversation over. It becomes read-only once submitted.
- **Application Answers** lists every captured form field with its typed answer, in form order. Each answer is `ready` or `unresolved`. Answers can come from the profile, the AI, or you. A choice answer stores the platform's option ids, so an edit offers only the field's own options. Answers stay editable until the application is submitted.

Each section has its own conversation thread in the bottom composer. **Tailored Resume** and **Application Answers** chats reuse the agentic tool-calling editing loop while the application is editable. After submission, **Tailored Resume** and **Application Answers** lock while **Job Posting** chat stays open for interview preparation.

The floating context card shows **Prepare** while the application has not been prepared and **Submit** where Needs Your Input offers it. Its **Submission** dropdown shows the last Submit Runner run with its outcome, a screenshot of the page, and what each field held.

## Settings

Settings saves edits automatically. Connection credentials save when you leave the field or press Enter. Actions such as testing a connection, pairing a browser, and resetting a prompt still require a click.

- **General** controls background work, **Auto Prepare**, **Auto Submit**, time zone, and language.
- **Profile** stores a single candidate profile in the initial build. It starts with **Base resume**, where you can expand the compiled PDF preview or replace the base resume with a new PDF and run LaTeX conversion again. Below that, it holds contact information, mailing address, conflict-of-interest and demographic preferences, experience, education, skills, portfolio links, work authorization, sponsorship, relocation, availability, salary expectations, supporting documents, and reusable stories. Multiple profiles and multiple base resumes are deferred.
- **Job Discovery** configures Role and Career level presets, target roles, excluded title keywords, the most years of experience a posting may ask for, locations, remote and hybrid preferences, compensation, polling interval (default 15 minutes), how many days closed postings are kept before deletion (default 7), and optional daily submission cap.
- **Appearance** selects light, dark, or custom themes with SF Pro typography and crisp density.
- **Notifications** sends Linq alerts when an application enters **Needs Your Input** or Gmail detects a recruiting update. Interviews, assessments, possible offers and application blockers default on. Rejections and messages needing review default off. Raven can answer follow-up questions in the paired private chat.
- **Providers** manages subscription CLIs (`codex`, `claude`, and `agy` OAuth) behind one provider interface. It displays install status, sign-in status, exact login commands, and health checks. Token, run, and cost figures live on **Usage**. API keys and Ollama are excluded from the initial build.
- **Model routing**, on the Providers page, assigns a provider, model, and reasoning effort to `extract_keywords`, `tailor_resume`, `draft_answers`, the two onboarding stages, and Raven (`assistant`).
- Expanding a stage under **Model routing** opens its system prompt in a Markdown editor, with a reset-to-default action.
- **Connections** manages Gmail IMAP, Linq iMessage, the browser extension, the iOS app, company logos, and job boards, in that order, with sync status and reconnect controls. **Job boards** shows active, cooling down, paused, and retired counts per source and the latest harvest. It adds a board by URL or token, searches the catalog to pause, resume, retire, or restore a board, and starts a harvest. Gmail IMAP provides the recruiting feed, automatic stage updates, and verification-code lookup. Linq iMessage delivers blocker notifications and two-way status questions. **Company logos** saves or clears a logo.dev publishable key. Without one, logos come from the free Hunter API. Saving, replacing, or clearing the key refreshes visible provider logos immediately. Other logos load on demand. Nightswatch never shows a saved key again. **Browser extension** issues pairing codes and lists paired browsers with **Revoke**.
- **Schedules & Night Mode** stores recurring work windows and one-time sessions, each with a name, days or a date, a start time, an end time, and a time zone. No server code reads the windows yet.

## Build order

Delivery proceeds in eight vertical phases.

0. **Phase 0 (monorepo skeleton and Docker).** Set up `pnpm` workspaces, `packages/shared`, `apps/server` serving `apps/web`, SQLite with Drizzle migrations, FTS5 indexing, typed seed scenarios, `Dockerfile`, and `docker-compose.yml`.
1. **Phase 1 (headless engine pipeline).** Build Greenhouse, Ashby, and Lever polling, deterministic filtering, fast AI keyword extraction, agentic Tectonic resume tailoring with diffs, and trace persistence.
2. **Phase 2 (API and real-time event stream).** Expose HTTP endpoints for Mission Control stats, sidebar lists, application details, Paste Job URL, and daemon state, plus SSE live updates.
3. **Phase 3 (app shell, sidebar, and Mission Control).** Wire onboarding, the collapsible sidebar, and Mission Control to live server data.
4. **Phase 4 (application canvas).** Build breadcrumbs, vertical snap transitions, the left TOC indicator, the floating context box with the Trace dropdown and context window indicator, and the three-thread composer.
5. **Phase 5 (Settings control plane).** Implement providers, stage model routing, prompt editing, profile management, job discovery rules, schedules, and Gmail and Linq connections.
6. **Phase 6 (Prepare, submit, and the browser extension).** Add Auto Prepare and Auto Submit, Dismiss, the Prepare queue with form capture and typed answers, the Form Driver, the engine API with extension pairing, the Chrome extension, and the Submit Runner.
7. **Phase 7 (macOS Electron app).** Wrap `apps/web` in a thin macOS shell supporting Remote homelab connections, Local daemon spawning, Dock badges, and native notifications.
