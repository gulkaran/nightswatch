# Nightswatch contributor guide

Nightswatch is in active dogfooding. Never add backwards compatibility shims, legacy fallbacks, or data preservation bridges for schema migrations or features that replace existing ones. Delete the replaced code and reshape the database or contract directly.

This file holds workspace commands, monorepo boundaries, persistence rules, and links to deeper specifications.

## Workspace commands

Run all commands from the repository root using `pnpm` 12.26.0 on Node 24.

- `pnpm run typecheck` builds `@nightswatch/shared` and `@nightswatch/form-driver`, then typechecks every workspace package.
- `pnpm run lint` runs Biome linting and formatting checks across the repository.
- `pnpm run lint:fix` applies automatic Biome lint and format fixes.
- `pnpm run test` builds `@nightswatch/shared` and `@nightswatch/form-driver`, then runs Vitest suites across all workspace packages.
- `pnpm run build` compiles `@nightswatch/shared`, `@nightswatch/form-driver` (with its browser bundle), `@nightswatch/web`, `@nightswatch/server`, and `@nightswatch/extension` in dependency order. The unpacked Chrome extension lands in `apps/extension/dist`.
- `pnpm run release -- <X.Y.Z|patch|minor|major> [--dry-run] [--allow-branch]` verifies a clean main checkout and pushes an annotated tag to publish the macOS release. Bumps use the highest stable local or origin tag, starting at 0.0.0. A dry run defaults to patch and prints the commands without running them. Use `--allow-branch` to override the main branch check.
- `pnpm run dev` starts the Hono backend and Vite frontend in parallel for local development.
- `pnpm --filter @nightswatch/mobile run ios` builds and launches the Expo iOS app on the iOS Simulator.
- `pnpm run boards:harvest -- [greenhouse|ashby|lever ...] [--apply] [--limit <n>]` discovers boards on Common Crawl and probes each new one. Without `--apply` it is a dry run that writes no boards.
- `pnpm run experience:audit -- [--db <path>] [--ceiling <years>] [--samples <n>] [--seed <n>]` opens SQLite read-only and prints how many open postings state a required years of experience, their distribution, how many the ceiling would skip, and evidence samples per bucket.
- `pnpm run submit:dry-run -- <applicationId>` runs the Submit Runner on one application in headless Chrome up to the submit click, with every write refused, and prints the gate result and any CAPTCHA or sign-in it saw.
- `pnpm run eval -- --stage tailor_resume|draft_answers|extract_keywords [--matrix "provider:model:thinking,..."] [--prompt-file <path>] [--dry-run] [--json] [--save-to-db]` runs deterministic evaluation suites in isolated temp directories with zero live-application mutation and prints a Pareto scorecard plus failure diagnostics.
- `pnpm run db:migrate` applies Drizzle SQL migrations in `apps/server/drizzle`.
- `pnpm run db:seed -- <scenario>` resets the database through Drizzle migrations and loads one typed fixture (`fresh`, `onboarded`, `active-autopilot`, `manual-review`, or `ready-to-submit`).
- `pnpm run db:checkpoint -- save <name>` snapshots the current SQLite database into the data directory.
- `pnpm run db:checkpoint -- restore <name>` restores a saved snapshot into the active SQLite database.
- `pnpm run db:checkpoint -- list` lists saved local checkpoints.

## Monorepo boundaries

Keep the backend and frontend strictly separated across workspace packages.

- Put every shared Zod schema, API payload, SSE event type, and domain helper in `packages/shared`.
- Never import from `apps/server` or `@nightswatch/server` inside `apps/web`. Biome enforces this rule with `noRestrictedImports` in `biome.json`.
- Keep `apps/extension` a thin client. It never imports `apps/server`, a database driver, or an AI SDK, and talks to the engine only over `/api/extension/*`. Biome enforces this with `noRestrictedImports`.
- Keep `apps/mobile` a thin client. It never imports `apps/server`, a database driver, or an AI SDK, and talks to the engine only over HTTP and SSE using `@nightswatch/shared`. Biome enforces this with `noRestrictedImports`.
- Keep `packages/form-driver` DOM-only. Its source never imports Playwright, an extension API, Node built-ins, or `apps/server`. Biome enforces this with `noRestrictedImports`, and its tsconfig loads no Node types.
- Communicate between `apps/web` and `apps/server` only over HTTP endpoints and the SSE stream.

## Backend persistence rules

Store all application state in SQLite managed by `apps/server`.

- Express every table, index, and trigger change as a Drizzle migration under `apps/server/drizzle`.
- Keep SQLite FTS5 virtual tables and their insert, update, and delete triggers inside SQL migrations next to the base schema.
- Never commit binary `.sqlite` files, WAL files, or runtime database exports to git.
- Add or update test states as typed seed builders in `apps/server/src/db/fixtures/` so every scenario runs through real migrations.

## Reference documents

Read the dedicated document for the area you are working on.

- Read the [product specification](docs/PRODUCT.md) for submit modes, Auto Prepare and Auto Submit, user flows, Settings sections, and build phases.
- Read the [system architecture](docs/ARCHITECTURE.md) for package structure, SQLite tables, pipeline stages, API contracts, and deployment modes.
- Read the [UI specification](docs/UI_SPEC.md) for visual rules, layout behavior, breadcrumbs, vertical snap transitions, and composer interactions.
- Read the [Nightswatch verification skill](.agents/skills/verify-nightswatch/SKILL.md) before marking backend or UI work complete.
