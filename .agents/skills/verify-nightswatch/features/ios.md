# iOS app

Nightswatch runs as a native Expo iOS client that pairs with your Nightswatch server over HTTP and SSE. You can discover jobs, paste posting URLs, prepare applications, edit tailored resumes and answers, submit ready automatic boards, review Gmail updates, and manage daemon switches from iPhone. Assisted boards stay read-only for submission and prompt you to finish on desktop.

## Sub-features

- `ios-pairing` pairs a device via QR code or a 10-minute one-time code, stores its bearer token in the iOS Keychain, and stamps `lastUsedAt` on API traffic.
- `ios-discover` renders **Discover** with **Needs Your Action**, **Recent Findings**, **Paste job URL**, and posting dismissal with an 8-second **Undo** bar.
- `ios-application-detail` opens an application screen with **Posting**, **Resume**, and **Answers** sections, tailored PDF preview, Resume Composer, and typed answer editors.
- `ios-assisted-guard` shows **Finish on desktop** and **Open posting** on assisted boards such as Workday and hides **Submit Application** and autofill controls.
- `ios-tabs-appearance` switches across native Liquid Glass tabs (**Discover**, **Applications**, **Gmail**, **Settings**) and updates **System**, **Dark**, and **Light** appearance.

## How to get to it (user POV)

- On desktop web or macOS Electron, open **Automation > Connections > iOS app** and press **Pair iOS app**. Nightswatch displays a QR code, the server address, and an 8-character pairing code.
- Launch Nightswatch on iPhone or iOS Simulator. On a physical iPhone, scan the QR code in **Scan QR**. On Simulator, select **Enter Code**, enter the server address and pairing code, and press **Pair device**.
- Use **Discover** to open **Paste job URL** (`discover-paste-url-button`), scan boards (`discover-scan-button`), open an item under **Needs Your Action**, or dismiss a finding and tap **Undo**.
- Open an application row to inspect **Posting**, **Resume**, and **Answers**. Ready automatic boards offer **Submit Application**. Assisted boards offer **Open posting** beside **Finish on desktop**.
- Use the bottom tab bar to open **Applications**, **Gmail**, and **Settings**. In **Settings**, toggle **Background work**, **Auto Prepare**, and **Auto Submit**, pick **System**, **Dark**, or **Light**, switch servers, or press **Disconnect**.

## Driving it with control-nightswatch

Preconditions: Use macOS, Xcode with an available iOS Simulator runtime, Maestro CLI (`maestro`), Node 24, and pnpm 12.26.0. No paid Apple Developer membership is needed because Simulator builds use free ad-hoc signing (`CODE_SIGN_IDENTITY="-"`). Run the [iOS commands](../SKILL.md#ios-app) from the repository root against a fresh token-protected `manual-review` seed.

- **Build and simulator setup.** Run `node "$S/ios-live.mjs" "$RUN_DIR" "$EVIDENCE_DIR/ios"`. Pass `--udid <udid>` to pin a simulator, `--port <port>` to move Metro off `8081`, `--skip-build` to reuse a cached `Nightswatch.app`, or `--rebuild` to force a fresh `xcodebuild`. The script runs `xcodebuild` for `iphonesimulator` with `CODE_SIGN_IDENTITY="-"` when `Nightswatch.app` is missing or the fingerprint of `apps/mobile/app.json` and `apps/mobile/package.json` dependencies changes. It then boots the simulator, sets dark mode and a `9:41` status bar override, and reinstalls the app.
- **Server isolation and Keychain pairing.** Before launching Maestro, the script pauses the daemon (`PATCH /api/runtime`), turns off `autoPrepare` and `autoSubmit` (`PATCH /api/settings`), starts Metro with logs in `metro.log`, and issues a real pairing code through `POST /api/connections/mobile/pairing-code`. Maestro runs `clearKeychain`, launches `dev.nightswatch.mobile`, captures `01-pairing-dark.png`, and pairs through the UI.
- **Discover, Paste sheet, and Undo persistence.** Maestro captures `02-discover-dark.png`, opens and closes **Paste job URL** (`03-paste-sheet.png`), scrolls to **Recent Findings**, dismisses the first dismissible finding, waits for `undo-dismiss-toast`, taps **Undo**, and checks that the row returns. After Maestro exits, the script queries `GET /api/mission-control` to confirm the restored finding remains in SQLite.
- **Automatic and assisted application detail.** Maestro opens `app-ramp-senior-fe` (Greenhouse), captures `04-app-posting.png`, switches to `app-section-resume` (`05-app-resume.png`) and `app-section-answers` (`06-app-answers.png`), and returns through the native back button. It then opens `app-acme-senior-swe` (Workday), asserts **Finish on desktop** and `app-action-open-posting` are visible, and asserts `app-action-submit` is not visible.
- **Tabs, appearance, and revocation.** Maestro captures **Applications** (`07-applications.png`), **Gmail** (`08-gmail.png`), and **Settings** (`09-settings-dark.png`), switches appearance to **Light**, captures `10-discover-light.png`, and restores **System**. The script then checks `GET /api/connections/mobile` for one paired iOS device with a non-null `lastUsedAt`, revokes it with `DELETE /api/connections/mobile/<id>`, confirms a second `GET /api/connections/mobile` returns `[]`, and writes `summary.json`.

## Gotchas

- Free ad-hoc signing (`CODE_SIGN_IDENTITY="-"`) is required on Simulator builds so `expo-secure-store` writes to the iOS Keychain without `-34018` missing-entitlement errors. You do not need a $99/yr Apple Developer account to build or verify on Simulator.
- Run `clearKeychain` before pairing tests so credentials saved by an earlier simulator run do not skip `pair-screen`.
- Pause the test server daemon and disable `autoPrepare` and `autoSubmit` before driving the app. Leaving them active causes `manual-review` starter boards to poll live sites and spend model usage.
- Never write the server token or ephemeral pairing code into `--evidence-dir`, stdout, or screenshots. `ios-live.mjs` writes its temporary Maestro YAML and debug output to a temp directory outside `--evidence-dir`. It deletes that directory in `finally` and copies only the 10 numbered PNG screenshots into `--evidence-dir`.
- Passing `--skip-build` fails when `apps/mobile/ios/build/Build/Products/Debug-iphonesimulator/Nightswatch.app` does not exist. Omit `--skip-build` or pass `--rebuild` after changing `apps/mobile/app.json` or native packages in `apps/mobile/package.json`.
- If another Metro packager already owns port `8081`, stop it or pass `--port <free-port>`.
- Run `node --test .agents/skills/verify-nightswatch/scripts/ios-live.test.mjs` after changing simulator selection or native fingerprint helpers.
