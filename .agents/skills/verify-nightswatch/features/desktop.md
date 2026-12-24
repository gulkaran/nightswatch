# macOS desktop

Nightswatch opens the web app in Electron. Remote connects to an existing server. Local runs a private server on the Mac. The Dock shows how many applications need attention.

## Sub-features

- `desktop-remote` saves the server origin and isolates cookies by origin.
- `desktop-local` runs the bundled Node server with its own SQLite database and the login shell's PATH.
- `desktop-attention` counts all needs-input applications and announces newly ready automatic submissions.
- `desktop-update` offers a browser download on unsigned builds and a restart after automatic download on signed builds.
- `desktop-embedded-browser` embeds a native `WebContentsView` inside **Application Answers** with cross-frame Form Driver autofill and snapshot modal occlusion. See [Embedded desktop browser](./embedded-browser.md).

## How to get to it (user POV)

- Launch Nightswatch. Choose **Run locally** or enter an HTTP or HTTPS origin in **Server URL** and click **Connect**. Use **Change Server** (⌘,) to switch.
- On a protected server, enter the **Instance access token** and click **Sign in**.
- Close the window to hide it. Click a ready notification to reopen the application canvas. Quit with ⌘Q.
- Look at the bottom right of the sidebar for **Download** or **Update**. Collapse the sidebar to use the corresponding icon.

## Driving it with control-nightswatch

Preconditions: Use macOS, Node 24, pnpm 12.26.0 and installed Chrome. Follow the [desktop commands](../SKILL.md#macos-desktop) from the repository root. Start Remote with a fresh token-protected `manual-review` seed. Local checks create separate temporary profiles.

- **Remote and Chrome.** Run `node "$S/desktop-live.mjs" "$RUN_DIR" "$EVIDENCE_DIR/desktop"`. It pauses polling, rejects an address with a path, then connects to the seed. Check `remote.png`, `login.png` and `browser.png`. Both clients receive an HttpOnly `nightswatch_session` cookie. Electron reloads without a second sign-in. Only the mode and origin belong in `connection.json`. The remote health endpoint must still respond after quit.
- **Attention.** The same run checks a silent initial badge of 3. With the window hidden, it saves Ramp's missing salary. Check `attention.json` for the PATCH, persisted `review_before_submit`, SSE `application.updated` and one notification. The driver emits a click on that Electron notification and checks that the window opens at `/apps/app-ramp-senior-fe`. Inspect `canvas.png`.
- **Embedded browser.** Run `node "$S/desktop-browser-live.mjs" --out-dir "$EVIDENCE_DIR/desktop-browser"`. See [Embedded desktop browser](./embedded-browser.md) for the autofill, modal occlusion, and submission check list and composite screenshots.
- **Updates.** The driver substitutes a release service in a temporary copy of the built main process. Check `github.png` and `github-collapsed.png` for **Download**. Both clicks must hand the simulated DMG URL to the browser and leave Local running. For signed builds, check `downloading.png` for disabled 42% progress and `ready.png` for **Update**. In `collapsed.png` only the icon remains, named **Restart to update to 1.2.3**. Chrome has no desktop bridge or update button. Check `local-doctor.json` and `handoff.json`. The owned Node PID must already be gone (`ESRCH`) at the install call and the health endpoint must stop responding.
- **Packaged Local.** Run `pnpm run desktop:pack`. Check `apps/desktop/release` for the app under `mac-arm64` or `mac`, DMG, ZIP and `latest-mac.yml`. Run `node apps/desktop/scripts/smoke-package.mjs "$EVIDENCE_DIR/package"`. Require a passing doctor, one child, a resolved provider, Tectonic version and **Packaged app passed**. Review `connect.png`, `mission.png` and `providers.png`. The smoke test seeds the copied app's profile after quit. It checks SQLite retention of 47 days across restart, port fallback, pairing on the new port and child shutdown on switch and quit. The remote fixture must survive.

## Gotchas

- Never pass an explicit token to this driver. It reads the generated file privately. Reseed before repeating because Ramp is now ready.
- Inspect `deliveryError`. A macOS permission failure such as `UNErrorDomain error 1` blocks banner proof. To verify delivery, allow notifications, repeat the salary edit on another fresh instance and click the actual banner. Existing ready items and assisted applications must stay silent.
- Development builds skip release checks. The driver simulates GitHub and intercepts the browser handoff. Only a Developer ID build with a newer published release can prove download and Squirrel.Mac installation. Report simulated handoff separately.
- The package test needs a discoverable provider CLI and access to Tectonic or its download. Both drivers remove their temporary profiles. Stop the Remote instance separately.
