# Resume Composer

Ask for a small edit on Tailored Resume. Each message starts a fresh CLI run with the current resume and prior turns from SQLite. Ask "undo that" to reverse the last edit, even after switching providers.

## Sub-features

- `composer-turn` validates edits with the [tailoring tools](./resume-tailoring.md) and updates the resume, PDF and conversation.
- `composer-progress` shows live steps while the request runs and the reply and change count when it finishes.
- `composer-history` keeps the instruction, attachments, reply, previous document and changes for each committed turn.
- `composer-guards` rejects stale, untailored, busy and read-only targets without adding a turn.

## How to get to it (user POV)

- Open an application, choose **Resume** and focus **Ask for a resume edit** below the Diff or PDF. Use **Attach text files**, **Model for this edit** and **Send edit**.
- Click the change count in the reply to compare against the previous version. In **Diff**, use **vs base** to see all changes from the base resume.

## Driving it with control-nightswatch

Preconditions: Launch and doctor a fresh local `manual-review` instance as in [the skill](../SKILL.md). Keep the same instance throughout. Use jq, sqlite3, Tectonic and authenticated Claude and Codex CLIs. These turns spend quota. Check `curl -fsS "$BASE_URL/api/providers" | jq '.providers[] | {provider,authenticated,enabled,models}'` and substitute available inexpensive models as needed.

- **Compare saved edits.** Open `$BASE_URL/apps/app-notion-staff-pe/resume`. **vs base** starts selected. Focus the textbox to see the latency edit, expand **1 earlier edit** for the design system change, then click **1 change**. The panel collapses and **vs last edit** isolates the latency change. The design system wording should be unchanged in that comparison.
- **Check a fresh draft.** Open `$BASE_URL/apps/app-ramp-senior-fe/resume`. **vs last edit** and the empty **Send edit** are disabled. Type two lines using Shift+Enter. Attach a short `style.txt`, check the character count and click **Remove style.txt**. The picker accepts up to three .txt, .md, .tex or .json files of at most 20,000 characters each.
- **Check the length cap.** Paste 4,500 copies of the letter x into the draft. The textbox keeps exactly 4,000 characters, and no validation JSON appears. Clear the draft.
- **Recover a draft.** Attach the file again and type a short instruction. Make the resume stale by bumping its timestamp, then press Enter. Check for the one-line stale error, the original text, and the file chip. Escape collapses the panel. Reload to discard this draft before the real turn.

```bash
sqlite3 -cmd '.timeout 15000' "$RUN_DIR/data/nightswatch.sqlite" \
  "UPDATE tailored_resumes SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE application_id = 'app-ramp-senior-fe';"
```
- **Prepare a validated baseline.** Ramp starts with no turns and a fixture PDF. Run a full tailor first so a small wording change can pass the fit check. This resets Ramp's history. Keep Ramp open in the browser. Use one shell and export the variables below so the probe's child process can read them.

```bash
C=.agents/skills/verify-nightswatch/scripts/control-nightswatch.mjs
export E="$EVIDENCE_DIR" APP="$BASE_URL/api/applications/app-ramp-senior-fe"
export RUN_DIR
curl -fsS "$APP" | jq '{expectedUpdatedAt:.tailoredResume.updatedAt,instruction:"Test the busy guard"}' > "$E/busy.request"
printf '%s\n' '{"provider":"claude","model":"claude-haiku-5-5"}' > "$E/tailor.request"
node "$C" sse-probe --run-dir "$RUN_DIR" --timeout-ms 620000 \
  --trigger-cmd 'curl -sS -w "%{http_code}" -H "Content-Type: application/json" -d @"$E/tailor.request" -o "$E/tailor.response" "$APP/tailor"' > "$E/tailor.sse" &
TAILOR_PID=$!
```

- **Catch the busy guard.** While the textbox says **Tailoring in progress**, check the live trace and POST immediately. Expect HTTP 409 with `code: "tailor_running"`. If the window closed, repeat the full tailor. Wait for completion before continuing.

```bash
curl -fsS "$APP/tailor/trace" | jq -e '.trace.status=="running"' &&
curl -sS -w '\nHTTP %{http_code}\n' -H 'Content-Type: application/json' \
  -d @"$E/busy.request" "$APP/resume/chat"
wait "$TAILOR_PID"
jq '.metrics | {ok,pageCount,fillPct}' "$E/tailor.response"
```

- **Record the baseline.** Require `ok: true`, one page and at least 95% fill. Confirm that b2 starts with Built. If the model rewrote it, adapt the substitution to one word from the actual bullet. Keep both providers quiet outside this test.

```bash
snapshot_sessions() {
  find "$HOME/.claude/projects" "$HOME/.codex/sessions" -type f -name '*.jsonl' | LC_ALL=C sort
}
snapshot_sessions > "$E/start.list"
curl -fsS "$APP" > "$E/before.json"
jq '.resumeChatTurns, .tailoredResume.resumeJson.experience[0].roles[0].bullets' "$E/before.json"
jq '{expectedUpdatedAt:.tailoredResume.updatedAt,provider:"claude",model:"claude-haiku-5-5",
     instruction:"In bullet b2 replace only Built with Created. Keep every other character unchanged. Use apply_resume_edits.",
     attachments:[{name:"style.txt",text:"Keep both metrics."}]}' "$E/before.json" > "$E/edit.request"
```

- **Send and watch.** Start the stream before the POST. The probe starts curl after `connected`. Look for `resume_chat.progress` frames with Ramp's application ID and the same `trace.runId`, then `application.updated`. Check the HTTP status in `.trigger.stdout` separately.

```bash
chat_turn() {
  export STEP="$1"
  node "$C" sse-probe --run-dir "$RUN_DIR" --timeout-ms 620000 \
    --trigger-cmd 'curl -sS -w "%{http_code}" -H "Content-Type: application/json" -d @"$E/$STEP.request" -o "$E/$STEP.response" "$APP/resume/chat"' > "$E/$STEP.sse"
  jq '.trigger.stdout, (.events[] | select(.data.applicationId=="app-ramp-senior-fe") | [.event,.data.trace.runId,.data.trace.status])' "$E/$STEP.sse"
  jq '{error,code,turn:(.turn|{provider,model,reply,changes})}' "$E/$STEP.response"
  curl -fsS "$APP" > "$E/$STEP.json"
}
chat_turn edit
```

- **Check the edit and reject a stale write.** Require HTTP 200 and exactly one change to b2 from Built to Created. The reply and attachment should survive the GET. Replay the old timestamp only after the resume changed. Expect HTTP 409 with `code: "stale"` and no additional turn.

```bash
jq -es '.[0].resumeChatTurns[-1]==.[1].turn and .[0].tailoredResume==.[1].tailoredResume' "$E/edit.json" "$E/edit.response"
cp "$E/edit.request" "$E/stale.request"
chat_turn stale
jq -es '.[0].resumeChatTurns==.[1].resumeChatTurns' "$E/edit.json" "$E/stale.json"
```

- **Switch providers and undo in the browser.** On Ramp, wait for the new wording. In **Model for this edit**, open the **Codex models** tab, then choose **GPT-5.6-Luna** and **Low**. Type `undo that`. Run `node "$C" sse-probe --run-dir "$RUN_DIR" --timeout-ms 45000 > "$E/undo.sse"` in another terminal with the same variables, then press Enter. Expect **Working for** and live steps. **Re-tailor** and **Send edit** are disabled. Switch to **PDF** while working and refocus the textbox. The PDF should stay selected and show Built when the reply arrives. Look for a new progress run ID with provider `codex`.
- **Compare the reversal.** Click **1 change** to see Created replaced by Built under **vs last edit**. Switch to **vs base**, reload, focus the textbox and expand **1 earlier edit**. Both instructions and replies should survive reload.
- **Prove persistence and isolation.** Expect two rows in order, Claude then Codex, each with one change. The earlier document starts b2 with Built for the edit and Created for the undo. The final resume JSON should match the baseline exactly. The last command should print nothing.

```bash
curl -fsS "$APP" > "$E/undo.json"
sqlite3 -readonly "$RUN_DIR/data/nightswatch.sqlite" "
  SELECT provider, model, instruction, reply, json_array_length(attachments_json),
         json_array_length(changes_json),
         json_extract(before_resume_json,'$.experience[0].roles[0].bullets[1].text')
  FROM resume_chat_turns
  WHERE application_id='app-ramp-senior-fe' ORDER BY created_at;" | tee "$E/turns.txt"
jq -es '.[0].tailoredResume.resumeJson == .[1].tailoredResume.resumeJson and
        (.[1].resumeChatTurns | length == 2)' "$E/before.json" "$E/undo.json"
snapshot_sessions > "$E/end.list"
LC_ALL=C comm -13 "$E/start.list" "$E/end.list" | tee "$E/new-sessions.txt"
```

- **Read-only and missing resumes.** Reuse a valid request body for both probes. Expect HTTP 409 twice. Vercel returns `status: "submitted"` with no conflict code. The new application returns `code: "no_tailored_resume"`. Check `/apps/app-vercel-design-eng/resume` for a disabled textbox with **This application is read-only**. Open `/apps/$EMPTY/resume` and expect **Tailor resume** with no composer.

```bash
ROOT="$BASE_URL/api/applications"
node "$C" sse-probe --run-dir "$RUN_DIR" \
  --trigger-cmd 'curl -fsS -X POST "$NIGHTSWATCH_BASE_URL/api/postings/job-notion-ai-pe/application"' > "$E/create.sse"
EMPTY=$(jq -r '.trigger.stdout|fromjson|.applicationId' "$E/create.sse")
for id in app-vercel-design-eng "$EMPTY"; do
  curl -sS -w '\nHTTP %{http_code}\n' -H 'Content-Type: application/json' \
    -d @"$E/edit.request" "$ROOT/$id/resume/chat"
  curl -fsS "$ROOT/$id" | jq '{readOnly,tailoredResume:.tailoredResume.id,resumeChatTurns}'
done
```

## Gotchas

- Use `tailoredResume.updatedAt` from the latest GET. A turn can return HTTP 200 with `changes: []` and **No changes**. It still adds history but leaves the resume timestamp and PDF alone. On the raw Ramp fixture the one-word edit reached only 94.6% fill. A no-change reply cannot prove undo.
- Wait for provider discovery before choosing a model. A cold Tectonic download can delay the first progress frame. The probe timeout limits capture, so check the final HTTP result and GET even if the stream ended early.
- The session comparison checks new JSONL paths, not changes to existing files. If other CLI sessions started during the interval, repeat the snapshots around isolated turns. Keep session lists local.
