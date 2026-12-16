<p align="center">
  <img src="./.github/readme/logo.png" width="76" height="76" alt="Nightswatch logo" />
</p>

<h1 align="center">Nightswatch</h1>

<p align="center">
  Self-hosted job search app that finds roles on company boards, tailors your resume, and helps you apply.
</p>

![Nightswatch Mission Control](./apps/sites/assets/screens/mission.webp)

Nightswatch checks company job boards for you and shows roles that match your profile. It runs on your own machine using the Claude, Codex, or Antigravity subscription you already pay for. You do not need API keys or another subscription.

## How it works

1. **Find roles.** Nightswatch pulls open roles straight from company boards like Greenhouse, Ashby, Lever, and Workday instead of job aggregators.
2. **Match to your profile.** Nightswatch filters and scores each posting from 0 to 100 against your skills, experience, and target roles.
3. **Prepare applications.** Pick a role and Nightswatch tailors your resume, shows you every edit, and drafts answers to the application questions.
4. **Review and submit.** Approve what looks right, then submit in one click on supported boards or autofill the page with the Chrome extension.

![Nightswatch inline resume diff](./apps/sites/assets/screens/resume.webp)

<details>
<summary>See the job posting and prepared answers</summary>

![Skills highlighted in the Stripe job posting](./apps/sites/assets/screens/posting.webp)

![Draft answers for the same Stripe role](./apps/sites/assets/screens/answers.webp)

</details>

## Browser extension

Open a prepared application on the employer’s site and select **Autofill**. The Chrome extension fills in your answers and attaches your tailored resume. Review the form and submit it yourself, then select **Mark as Submitted** in Nightswatch.

![Nightswatch Autofill on an example Stripe application](./.github/readme/extension-ready.webp)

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
