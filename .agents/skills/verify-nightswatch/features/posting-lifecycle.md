# Posting lifecycle and retention

A posting closes when a healthy board stops listing it for 48 hours, when its board is retired, or when a board safety net condemns its board. A board that lists a closed posting again reopens it without re-ingesting it. Each scan ends with a retention pass that deletes postings closed for longer than **Remove closed postings after N days** (default 7). A posting with an application past the filter stage is never deleted. The application canvas shows a **Posting closed** badge, and a link to a deleted posting's application shows **This posting is no longer available**.

## Sub-features

- `lifecycle-unseen` closes a board's open postings with `missing_since` older than 48 hours on a scan that completed, listed something, and read at least 95% of its listing.
- `lifecycle-withhold` closes nothing on a board whose poll failed or listed nothing.
- `lifecycle-reopen` reopens a closed posting that its board lists again, with `discoveredCount: 0` and no new applications or trace steps.
- `lifecycle-retire` closes every open posting of a board retired with `PATCH /api/boards/<id>`, with `closed_reason = 'board_retired'`.
- `lifecycle-safety-nets` closes postings of boards that are gone (`board_gone`), unreachable for 30 days (`board_unreachable`), or empty for 30 days (`feed_empty`).
- `lifecycle-retention` deletes closed postings past the retention window together with their unworked `filtered` applications, and keeps postings with any non-filtered application or any `filtered` application that has a `tailored_resumes` row. A dismissed posting expires like any other posting with no application, and a dismissed posting with an application row stays.
- `lifecycle-restrict` refuses a raw `DELETE` of a posting that still has an application, through the `RESTRICT` foreign key.
- `lifecycle-ui` shows the **Posting closed** badge, the **This posting is no longer available** state, and the retention field in **Candidate > Job Discovery**.

## How to get to it (user POV)

- Call `POST /api/scan` and read `reopenedCount`, `closedCount`, and `deletedCount`.
- Call `PATCH /api/boards/<id>` with `{"status":"retired"}`.
- Call `GET /api/applications/<id>` and read `jobPosting.missingSince` and `jobPosting.closure`.
- Call `PATCH /api/settings` with `deleteClosedPostingsAfterDays` (1 to 365).
- Open `/apps/<id>` for an application whose posting is closed or deleted.
- Open **Candidate > Job Discovery** from the sidebar, and use the spinbutton `Remove closed postings after N days`, then click **Save rules**.

## Driving it with control-nightswatch

Preconditions:

- Build the workspace with `pnpm run build`.
- Launch an isolated `active-autopilot` instance with `control-nightswatch.mjs launch --scenario active-autopilot --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"`.
- `control-nightswatch.mjs doctor --run-dir "$RUN_DIR"` exits `0` with `ok: true` and `schemaVersion >= 13`.
- `$BASE_URL` holds the `baseUrl` value from `"$RUN_DIR/state.json"`.
- The host can reach the public Greenhouse API.

The `active-autopilot` seed carries three lifecycle states. `app-airbnb-staff-infra` is `rejected` on a posting closed in April. `app-figma-ios-lead` is `filtered` on a posting closed in April, so the next scan deletes it. `app-stripe-staff-fe` is `needs_input` on `board-greenhouse-stripe` with a fake external ID whose `missingSince` starts null, so the first live Stripe scan stamps `missing_since` and a scan after 48 hours closes it as `unseen`.

- **Read the seeded closure.** Run `curl -fsS "$BASE_URL/api/applications/app-airbnb-staff-infra"`. `jobPosting.closure` is `{"closedAt":"2026-04-14T09:30:00.000Z","reason":"unseen"}`. `GET /api/mission-control` lists `app-datadog-rust-kernel` under `filtered` and leaves out `app-figma-ios-lead`.
- **Change the retention setting.** Run `curl -sS -o /dev/null -w "%{http_code}" -X PATCH -H "Content-Type: application/json" -d '{"deleteClosedPostingsAfterDays":0}' "$BASE_URL/api/settings"` and expect `400`. Repeat with `10` and expect `200`. `GET /api/settings` then reports `settings.deleteClosedPostingsAfterDays: 10`.
- **Scan only Stripe.** Pause every active board except `board-greenhouse-stripe` with `PATCH /api/boards/<id>`, as in [board catalog](./board-catalog.md). Run `curl -fsS -X POST "$BASE_URL/api/scan" | tee "$EVIDENCE_DIR/scan-1.json"`. The response has `boardErrors: []`, `closedCount: 1`, and `deletedCount: 1`. `GET /api/applications/app-stripe-staff-fe` shows `closure.reason: "unseen"`, and `GET /api/applications/app-figma-ios-lead` returns HTTP `404`. `sqlite3 "$RUN_DIR/data/nightswatch.sqlite" "select count(*) from trace_steps where application_id='app-figma-ios-lead'"` prints `0`.
- **Retire, then reopen.** Run `PATCH /api/boards/board-greenhouse-stripe` with `{"status":"retired"}`. `select closed_reason, count(*) from job_postings where board_id='board-greenhouse-stripe' group by closed_reason` shows every live posting as `board_retired`. Note the `applications` and `trace_steps` counts. Set the board back to `active` and scan again. The response has `discoveredCount: 0`, `createdApplicationIds: []`, and `reopenedCount` equal to the number of `board_retired` rows. The `applications` and `trace_steps` counts are unchanged.
- **Confirm the restrict foreign key.** Run `sqlite3 "$RUN_DIR/data/nightswatch.sqlite" "PRAGMA foreign_keys=ON; DELETE FROM job_postings WHERE id='job-airbnb-staff-infra';"`. SQLite prints `FOREIGN KEY constraint failed`, and the row is still there.
- **Check the canvas states.** Open `$BASE_URL/apps/app-stripe-staff-fe`. The header shows a **Posting closed** badge, titled with the close date, beside the status badge. Open `$BASE_URL/apps/app-figma-ios-lead`. The page shows **This posting is no longer available** after one `404` request, with no retry.
- **Save the setting from the UI.** Open **Candidate > Job Discovery**, type `5` into `Remove closed postings after N days`, and click **Save rules**. `GET /api/settings` reports `deleteClosedPostingsAfterDays: 5`.

- **Age a closure for retention.** On disposable manual-review with the default seven days, run this fixture setup before the [scoped scan](../SKILL.md#scope-a-scan). The dismissed design posting has no application. SQLite requires both closure columns to be set or both NULL. Backdating only `closed_at` violates the CHECK.

```bash
sqlite3 "$RUN_DIR/data/nightswatch.sqlite" "UPDATE job_postings SET closed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-8 days'), closed_reason='unseen' WHERE id='job-notion-design-eng'; SELECT changes();"
```

  Require one changed row. Run the scan and check `deletedCount: 1` and `SELECT count(*) FROM job_postings WHERE id='job-notion-design-eng'` returning zero.

## Gotchas

- `POST /api/scan` makes live requests. The Stripe board lists hundreds of postings, and the `active-autopilot` seed turns Auto Prepare on, so each new posting gets an application and the first scan creates hundreds of `filtered` applications.
- No current adapter reports unreadable postings or an incomplete listing, so the 5% unreadable rule can't be forced live. `apps/server/src/postings/lifecycle.test.ts` covers it through `pollProvesCoverage`.
- The 48-hour grace window and the 7-day and 30-day safety net windows can't elapse during a live run. `lifecycle.test.ts` covers the grace window and every safety net. Report the live time-based checks as not driven, with that reason.
- The retention pass compares against the real clock. The seeded April closures are past any retention setting up to the number of days since April 2026.
