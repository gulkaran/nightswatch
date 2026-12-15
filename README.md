<p align="center">
  <img src="./.github/readme/logo.png" width="76" height="76" alt="Nightswatch logo" />
</p>

<h1 align="center">Nightswatch</h1>

<p align="center">
  Self-hosted job search app that polls company boards directly, tailors your LaTeX resume, and fills applications in Chrome.
</p>

![Nightswatch Mission Control](./.github/readme/hero.png)

Nightswatch checks company job boards on a schedule and filters postings against your profile. It uses the local `claude`, `codex`, or `agy` CLI you already pay for, so it needs no API keys. Everything lives in SQLite on your machine.

## How it works

1. **Poll.** Nightswatch reads employer boards like Greenhouse, Ashby, Lever, and Workday directly instead of scraping job aggregators.
2. **Score.** Nightswatch filters and scores each posting from 0 to 100 against your profile without an AI call.
3. **Prepare.** Pick a role to capture its form, tailor your LaTeX resume with Tectonic, and draft each answer.
4. **Submit.** Review the resume diff and answers, then submit in headless Chrome on supported boards or autofill in your own browser with the Chrome extension.

![Nightswatch inline resume diff](./.github/readme/application-view.png)

## Quick start

You need Node 24, `pnpm` 12.26.0, Tectonic, Google Chrome, and at least one signed-in CLI (`claude`, `codex`, or `agy`).

```bash
git clone https://github.com/gulkaran/nightswatch.git
cd nightswatch
pnpm install
pnpm run db:migrate
pnpm run dev
```

Open `http://localhost:5173` to finish onboarding. To load sample data first, run `pnpm run db:seed -- manual-review`.

For Docker, run `NIGHTSWATCH_TOKEN=change-me docker compose up --build` and open `http://localhost:3000`.

For the Chrome extension, run `pnpm run build`, load `apps/extension/dist` as an unpacked extension in `chrome://extensions`, and pair it from **Settings**.

## Docs

- [Product spec](./docs/PRODUCT.md)
- [Architecture](./docs/ARCHITECTURE.md)
- [UI spec](./docs/UI_SPEC.md)
- [Contributor guide](./AGENTS.md)
