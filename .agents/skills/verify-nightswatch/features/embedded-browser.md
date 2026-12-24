# Embedded desktop browser

On macOS Electron, Nightswatch embeds a native `WebContentsView` inside **Application Answers** so you can autofill and submit job applications using Nightswatch's Form Driver without leaving the app or installing the Chrome extension.

## Sub-features

- `browser-form-api`: `/api/applications/<id>/browser/*` shares `context`, `resolve-profile`, `draft`, `fields/<fieldKey>/chat`, `fields/<fieldKey>/revise`, `submitted`, and `unsubmit` under normal web, session cookie, or mobile bearer auth (`nwm_...`).
- `desktop-embedded-view`: `DesktopBrowserManager` hosts per-application sandboxed `WebContentsView` instances in partition `persist:nightswatch-browser` with a Chrome user agent, cross-frame Form Driver injection (`apps/desktop/dist/form-driver.iife.js`), CDP `DOM.setFileInputFiles` resume upload fallback, auto-confirmation watching, and snapshot occlusion whenever a dialog, alertdialog, popper, or another canvas section covers the pane.

## How to get to it (user POV)

- Open an application in the macOS Electron app and switch to **Answers** (`/apps/<id>/answers`).
- Click **Open browser** (`aria-expanded`) to split the canvas and hide **Application context**. Click **Hide browser** to keep the page loaded, or click `Close browser` (`X`) in the toolbar to destroy the view.
- In region `Embedded browser`, use `Back`, `Forward`, `Reload`, `Page address`, and link `Open in default browser`.
- Click **Autofill** to fill form fields and upload the tailored resume PDF. The button shows `filledCount/totalCount` when complete.
- Click **Mark submitted** to record fill reports and lock the application (`Submitted` badge).

## Driving it with control-nightswatch

Preconditions: Use macOS, Node 24, pnpm 12.26.0, and a built workspace (`pnpm run build` so `apps/desktop/dist/form-driver.iife.js` exists).

- **Desktop embedded browser driver.** Run `node .agents/skills/verify-nightswatch/scripts/desktop-browser-live.mjs --out-dir "$EVIDENCE_DIR/desktop-browser"`. The driver launches an isolated token-protected `manual-review` server, runs `control-nightswatch.mjs doctor`, checks `GET /api/applications/app-ramp-senior-fe/browser/context`, starts `ats-fixture-server.mjs` on loopback, connects built Electron, and stops all processes in `finally`.
- **Embedded view, occlusion, and Autofill.** The driver opens `/apps/app-ramp-senior-fe/answers`, clicks **Open browser**, loads the loopback Greenhouse fixture, opens **Settings** (`dialog[open]`) to prove `win.contentView.children.length === 0` (`02-modal-occlusion.png`), closes Settings, clicks **Autofill**, verifies filled counts (`01-autofilled.png`), and confirms `/__fixture/submissions` remains empty.
- **Mark submitted SQLite proof.** The driver clicks **Mark submitted**, asserts badge **Submitted** (`03-marked-submitted.png`), and re-reads `GET /api/applications/app-ramp-senior-fe` to confirm `status: "submitted"` and `readOnly: true`.

## Gotchas

- `window.nightswatchDesktop.browser` exists only in the macOS Electron app. Plain Chrome renders no **Open browser** button.
- Electron `win.capturePage()` captures only the renderer and omits child `WebContentsView` pixels. `desktop-browser-live.mjs` composites child view captures onto the main frame at scaled bounds.
- A `WebContentsView` is native UI and sits above DOM content until occluded. Always verify `win.contentView.children.length === 0` when a modal opens over the pane.
