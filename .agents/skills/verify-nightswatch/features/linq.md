# Linq, Raven and notifications

Pair a private iMessage chat to receive recruiting alerts and ask Raven read-only questions about your job search. Preferences and history work before pairing.

## Sub-features

- `linq-connection` saves a write-only key and discovers an active iMessage line.
- `linq-pair` downloads Raven's contact and verifies a private chat with a ten-minute code.
- `raven-assistant` uses the `assistant` model route and system prompt for replies.
- `notifications` stores six preferences and the delivery outcome of each alert.

## How to get to it (user POV)

- Open **Settings > Notifications**. Choose **Set up Linq** or go directly to **Connections > Linq (iMessage)**.
- Switch between **Already have an account** and **New to Linq**. **Enter API key** returns to the account tab and focuses **Linq API key**.
- In **Agents > Providers > Model routing**, pick a model for **Raven Assistant** and expand its row to edit the prompt.

## Driving it with control-nightswatch

Preconditions:

- Launch `manual-review` with local auth and run `doctor` as in [the skill](../SKILL.md). Require schema version 29 or later. Set `S=.agents/skills/verify-nightswatch/scripts`.
- For offline Gmail checks, launch with [provider probes](../SKILL.md#count-provider-attempts). Keep Linq unpaired. A live connection test needs an authorized Linq API key and active iMessage line. Real pairing also needs the Linq CLI on the server PATH, an authorized private chat and permission to send messages.

- **Check guards.** Before saving a key, run `curl -iX POST "$BASE_URL/api/connections/linq/test"`. Expect HTTP 409. Under the same prefix, expect 409 for `POST pairing-code`, `POST send-test` and `GET raven.vcf`.
- **Check preferences.** Toggle each switch twice. After each PATCH, run `curl -fsS "$BASE_URL/api/settings" | jq .settings.notifications`. Application needs your input, Interview, Possible offer and Assessment default on. Rejection and Needs review default off.
- **Check history.** Follow [Gmail](gmail.md) through the repeat sync. Require `gmail.updated`, Vercel's `application.updated` with `screening`, and no new provider calls. Run the reads below. Expect one row each for `gmail.assessment`, `gmail.rejection` and `gmail.needs_review`. All three are skipped without pairing. With the default preferences and a paired test transport, only the assessment moves from pending to sent. Reopen **Notifications** to compare **Recent notifications** with the API.

```bash
curl -fsS "$BASE_URL/api/notifications" | jq '.notifications[] | {kind,status,title}'
sqlite3 -readonly "$RUN_DIR/data/nightswatch.sqlite" 'SELECT kind,status,count(*) FROM notifications GROUP BY kind,status'
```

- **Route and edit.** Use **Select model for Raven Assistant** to change the thinking level. Confirm one PUT to `/api/settings/model-routes/assistant` and re-read `curl -fsS "$BASE_URL/api/settings" | jq '.modelRoutes[] | select(.stage=="assistant")'`. Run `node "$S/web-live.mjs" "$RUN_DIR" "$EVIDENCE_DIR/raven" raven-prompt`. It edits **Raven Assistant system prompt**, requires one PUT to `/api/settings/prompts/assistant`, clicks **Reset to default** and checks the DELETE and subsequent read.
- **Save and clear.** With Linq disabled, use a disposable value to exercise **Save** and **Clear**. Check the field empties and `curl -fsS "$BASE_URL/api/settings" | jq .connectionSecrets.linq_api_key` changes from true to false. For an authorized live test, save the key privately. Leave the listener off for a connection-only check. Run `curl -fsS -X POST "$BASE_URL/api/connections/linq/test" | jq '{ok,status:.linq.status}'`. Require `ok: true` and `connected`.
- **Download.** Click **Add Raven to Contacts**. Check the response is a `text/vcard` attachment named `Raven.vcf`. Unfold continuation lines, verify `FN:Raven` and the verified line in `TEL`, then compare the decoded PNG to the shipped image.

```bash
curl -fsS "$BASE_URL/api/connections/linq/raven.vcf" | node -e '
const fs = require("node:fs"), assert = require("node:assert/strict");
const card = fs.readFileSync(0, "utf8").replaceAll("\r\n ", "");
assert(card.includes("\r\nFN:Raven\r\n") && card.includes("\r\nTEL;TYPE=CELL:+"));
const photo = card.match(/PHOTO;ENCODING=b;TYPE=PNG:([^\r]+)/);
assert.deepEqual(Buffer.from(photo[1], "base64"), fs.readFileSync("apps/server/assets/raven.png"));'
```

- **Pair and reply.** Only on an authorized test line, turn on **Enable Linq iMessage**, click **Test connection**, restrict **Pair your phone** to the sender and choose **Save number**. **Generate pairing code** returns HTTP 201 with `Cache-Control: no-store`. **New code** replaces the previous hash. The old code, a different sender and group messages must leave the line unpaired. Send the current code privately and watch `linq.updated` change the UI to **Paired** without reload. Check `sqlite3 -readonly "$RUN_DIR/data/nightswatch.sqlite" 'SELECT count(*) FROM linq_pairing_codes'` returns zero. Verify the welcome contact and **Send Test Message**. Ask for application counts with **Raven Assistant** on, then off. Only the first question should create a user turn and reply.

## Gotchas

- Test webhook delivery separately from the line lookup. Report simulated transport and provider results separately from live checks. Pairing automatically sends a contact and welcome message. Never pair a real chat for fixture alerts.
- The UI shows the latest five alerts and polls every 30 seconds. The API returns up to 100. Syncing again must preserve the alert IDs.
- Keep credentials, phone numbers and pairing codes out of public artifacts. **Clear** deletes the key, disables Linq and revokes pairing. Always stop the isolated server and mailbox and confirm the run directory is gone.
