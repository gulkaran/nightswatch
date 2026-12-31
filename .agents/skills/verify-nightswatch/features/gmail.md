# Gmail recruiting feed

The Gmail feed shows recruiting email snippets and linked applications. Matched assessments (`screening`), interviews (`interviewing`), offers (`offer`), and rejections (`rejected`) apply automatically during sync, and each email can be recategorized, relinked, hidden, or restored from `/gmail`.

## Sub-features

- `gmail-sync` filters headers, fetches candidate messages, applies automatic stage updates for matched non-`unknown` messages, and skips previously seen mail.
- `gmail-review` lets you filter by category or search text, relink or recategorize a message via `Edit <subject>`, hide it (`action: "dismiss"`), and unhide it (`action: "restore"`) from the **Hidden** filter.
- `gmail-linked` shows emails for one submitted application at `/gmail?applicationId=<id>` with a **Show all emails** reset link.

## How to get to it (user POV)

- Click **Gmail** in the sidebar or open `/gmail`. **Connect Gmail** opens **Automation > Connections > Gmail (IMAP)**.
- On `/apps/app-vercel-design-eng`, click **Linked emails** to open `/gmail?applicationId=app-vercel-design-eng`.
- Read `GET /api/gmail`. Use `POST /api/gmail/sync` and `POST /api/gmail/<id>/review` (`link`, `dismiss`, or `restore`) to update the feed.

## Driving it with control-nightswatch

Preconditions:

- Build and launch an isolated `manual-review` instance. Run `doctor` and set `BASE_URL` as described in [the skill](../SKILL.md). Use the default local auth mode.
- Start the mailbox in another terminal. Keep it running until cleanup. It prints one JSON line with disposable credentials and logs IMAP commands to stderr.

```bash
node .agents/skills/verify-nightswatch/scripts/gmail-fixture.mjs >"$EVIDENCE_DIR/fixture.json" 2>"$EVIDENCE_DIR/imap.log"
```

- **Connect.** Pause background polling and configure the fixture. Expect `ok: true` from the connection test.

```bash
F="$EVIDENCE_DIR/fixture.json"
C=.agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs
curl -fsS -X PATCH --json '{"daemonState":"paused"}' "$BASE_URL/api/runtime"
curl -fsS -X PATCH --json "$(jq '{connections:{gmail:{enabled:true,email,imapHost:.host,imapPort:.port}}}' "$F")" "$BASE_URL/api/settings"
curl -fsS -X PUT --json "$(jq '{value:.password}' "$F")" "$BASE_URL/api/connections/secrets/gmail_app_password"
curl -fsS -X POST "$BASE_URL/api/connections/gmail/test"
```

- **Sync.** Open `/gmail` before the POST. Verify the page updates without a reload. Expect **All 3**, **Assessment 1**, **Rejection 1**, and **Other 1** filter buttons. Both the assessment and rejection link to Vercel automatically (`app-vercel-design-eng` advances through `screening` to `rejected`), while **Your application** stays unlinked. Check for `application.updated` and `gmail.updated`. The second sync returns the same message IDs. The log shows headers for all four messages and bodies only for UIDs 1, 2 and 3. The repeat sync searches the same 30-day window again and fetches no bodies, because UIDs 1, 2 and 3 are stored and UID 4 fails the header filter.

```bash
node "$C" sse-probe --run-dir "$RUN_DIR" --trigger-cmd 'curl -fsS -X POST "$NIGHTSWATCH_BASE_URL/api/gmail/sync"' >"$EVIDENCE_DIR/sync.json"
curl -fsS "$BASE_URL/api/gmail" >"$EVIDENCE_DIR/feed.json"
curl -fsS -X POST "$BASE_URL/api/gmail/sync" >"$EVIDENCE_DIR/repeat.json"
diff "$EVIDENCE_DIR/feed.json" "$EVIDENCE_DIR/repeat.json"
```

- **Check the application.** Open **Linked emails** on Vercel (`/gmail?applicationId=app-vercel-design-eng`). Only the assessment and rejection appear. Choose **Show all emails** to restore the full feed.
- **Edit, hide, and unhide.** On the rejection row, click `Edit <subject>`, choose **Hide**, and verify `app-vercel-design-eng` reverts to `screening` while **Hidden 1** appears. Reload to confirm it stays hidden, open **Hidden 1**, and click **Unhide** to restore `rejected`. For the API equivalent, run the commands below in place of those clicks. Each probe should capture both `gmail.updated` and `application.updated`.

```bash
id=$(jq -r '.messages[] | select(.category=="rejection") | .id' "$EVIDENCE_DIR/feed.json")
for action in dismiss restore; do
  data="{\"action\":\"$action\"}"
  node "$C" sse-probe --run-dir "$RUN_DIR" --trigger-cmd "curl -fsS --json '$data' '$BASE_URL/api/gmail/$id/review'" >"$EVIDENCE_DIR/$action.json"
  curl -fsS "$BASE_URL/api/applications/app-vercel-design-eng" | jq '.application.status'
  curl -fsS "$BASE_URL/api/gmail" >"$EVIDENCE_DIR/$action-feed.json"
done
```

- **Clean up.** Stop the mailbox with Ctrl+C and run `node "$C" stop --run-dir "$RUN_DIR"`. Confirm the evidence directory still contains the probe files and IMAP log.

## Gotchas

- Leave `--max-events` unset. An in-progress board scan can fill the event limit before Gmail emits its updates.
- Use only the fixture credentials. The subject links point to Gmail and the synthetic threads have no real counterparts.
