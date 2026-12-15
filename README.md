<p align="center">
  <img src="./.github/readme/logo.png" width="88" height="88" alt="Nightswatch crow logo" />
</p>

<h1 align="center">Nightswatch</h1>

<p align="center">A local job discovery and application daemon that polls employer boards directly.</p>

<p align="center">
  <a href="#run-locally"><strong>Run locally</strong></a> ·
  <a href="#chrome-extension">Chrome extension</a> ·
  <a href="#docker">Docker</a> ·
  <a href="./docs/PRODUCT.md">Product spec</a> ·
  <a href="./docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="https://github.com/gulkaran/nightswatch/issues">Issues</a>
</p>

<p align="center">
  <img src="./.github/readme/hero.png" width="100%" alt="Nightswatch Mission Control showing Needs Your Action, Recent Findings, and the application sidebar in dark mode" />
</p>

Nightswatch polls employer ATS boards and company career sites on a schedule. It filters postings against your profile and scores each match without an AI call. When you pick a role, it captures the application form, tailors your LaTeX resume with an inline diff, and drafts every answer.

You review prepared applications before anything goes out. Automatic boards submit in headless Chrome. For every other board, the Nightswatch Chrome extension fills the form in your own browser.

## What you get

Nightswatch runs on your machine and stores all state in SQLite.

- **Direct employer polling.** Nightswatch reads Greenhouse, Ashby, Lever, Workable, Rippling, Gem, SmartRecruiters, Workday, Oracle, iCIMS, Jobvite, JazzHR, and the Amazon, Google, Apple, IBM, Uber, and Meta career sites. It skips job aggregators.
- **Your own CLI subscriptions.** Nightswatch drives the local `claude`, `codex`, or `agy` CLI you are already signed in to. It does not require API keys.
- **Deterministic matching.** Nightswatch filters and scores each posting from 0 to 100 against your profile skills, base resume, stories, and target roles without an AI call.
- **Tailored LaTeX resumes.** Prepare edits your base resume for the posting, compiles a one-page PDF with Tectonic, and shows every change as an inline diff.
- **Two submit paths.** Greenhouse, Ashby, Lever, and Workable submit in headless Chrome after passing five safety gates. Every other board, plus any posting behind a CAPTCHA or sign-in wall, opens in your browser for the Chrome extension to fill.
- **Explicit automation controls.** **Auto Prepare** and **Auto Submit** both start off in **Settings**. Nothing prepares or submits on its own until you turn those switches on.
- **Common Crawl board discovery.** A fresh instance starts with 22 starter ATS boards and six company career sites. You can add boards by URL or run `pnpm run boards:harvest` to probe new North American boards from Common Crawl.

<p align="center">
  <img src="./.github/readme/application-view.png" width="100%" alt="Nightswatch Application View showing an inline diff against the base LaTeX resume and the right context card" />
</p>

## Run locally

Nightswatch requires Node 24, `pnpm` 12.26.0, Tectonic, and Google Chrome. You also need at least one signed-in CLI provider (`claude`, `codex`, or `agy`).

1. Clone the repository and install dependencies.

```bash
git clone https://github.com/gulkaran/nightswatch.git
cd nightswatch
pnpm install
```

2. Run database migrations and start the development servers.

```bash
pnpm run db:migrate
pnpm run dev
```

3. Open `http://localhost:5173` and complete onboarding to connect a provider, upload your base resume, and set your discovery filters.

To load sample data instead of starting empty, seed a built-in fixture (`fresh`, `onboarded`, `active-autopilot`, `manual-review`, or `ready-to-submit`).

```bash
pnpm run db:seed -- manual-review
```

## Chrome extension

The Chrome extension in `apps/extension` fills prepared applications in your own browser and never presses the employer's submit button.

1. Build the workspace to compile the unpacked extension into `apps/extension/dist`.

```bash
pnpm run build
```

2. Open `chrome://extensions`, turn on **Developer mode**, and load `apps/extension/dist` as an unpacked extension.
3. In Nightswatch, open **Settings**, go to **Connections**, and select **Pair extension** to create a one-time code.
4. Open the extension options page, enter your Nightswatch server address and pairing code, and select **Pair**.

## Docker

Run the built server and web UI in one container with `docker compose`.

```bash
NIGHTSWATCH_TOKEN=change-me docker compose up --build
```

The container listens on port `3000` by default and persists SQLite data in `./data`.

## Documentation

Read the repository docs for design and contributor details.

- [Product specification](./docs/PRODUCT.md) covers submit modes, **Auto Prepare** and **Auto Submit**, onboarding, Mission Control, and **Settings**.
- [System architecture](./docs/ARCHITECTURE.md) covers the monorepo packages, SQLite schema, FTS5 indexes, board health, and API contracts.
- [UI specification](./docs/UI_SPEC.md) covers layout rules, navigation, and composer behavior.
- [Contributor guide](./AGENTS.md) lists workspace scripts, package boundaries, and persistence rules.
