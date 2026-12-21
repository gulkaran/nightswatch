# Experience limit

A single slider in **Candidate > Job Discovery** limits the experience a posting can require. Onboarding sets the same limit through the **Career level** selector. Changing your own experience resets the limit. The parsed requirement stays off the card and default job detail.

## Sub-features

- `experience-default` checks the prefill in Settings and onboarding.
- `experience-refilter` checks the skip reason and the return to Findings without another scan.

## How to get to it (user POV)

- Open **Candidate > Profile** and edit **Years of experience**. Open **Job Discovery** for **Role preset**, **Career level**, and **Accept jobs asking for up to**.
- On first run, continue to **What roles are you targeting?** (step 4 of 6) for the **Role** and **Career level** selectors and the collapsible **Your filter profile** card, then **Experience & logistics** (step 5 of 6) for **Your years of experience**.
- Open a finding from Mission Control to see its description. A filtered posting is absent from Findings. With an existing application link, expand **Trace** for its original filter decision.

## Driving it with control-nightswatch

Preconditions: Build first. Use fresh run directories and run `doctor` after each launch. Read `BASE_URL` from each state file. For a repeatable seed, keep the initial board poll offline and use the [provider probe](../SKILL.md#count-provider-attempts).

```bash
S=.agents/skills/verify-nightswatch/scripts
"$S/provider-probe.sh" "$EVIDENCE_DIR/probe"
PATH="$EVIDENCE_DIR/probe:$PATH" NODE_USE_ENV_PROXY=1 NO_PROXY=127.0.0.1,localhost \
  HTTPS_PROXY=http://127.0.0.1:1 HTTP_PROXY=http://127.0.0.1:1 \
  node "$S/control-nightswatch.mjs" launch --scenario active-autopilot \
    --run-dir "$RUN_DIR" --evidence-dir "$EVIDENCE_DIR"
node "$S/control-nightswatch.mjs" doctor --run-dir "$RUN_DIR"
BASE_URL=$(node -p 'require(process.argv[1]).baseUrl' "$RUN_DIR/state.json")
curl -fsS -X PATCH -H 'Content-Type: application/json' -d '{"daemonState":"paused"}' "$BASE_URL/api/runtime"
curl -fsS -X PATCH -H 'Content-Type: application/json' -d '{"autoPrepare":false,"autoSubmit":false}' "$BASE_URL/api/settings"
```

- **Prefill.** Check for one slider named `Most years of experience a job may ask for` showing 9 yrs. Set the Profile spinbutton to 2. Wait for `PATCH /api/settings/profile` to return 200, reload and check for 4 yrs. Run the reads below after each save.
- **Skip.** Expect Plaid to be absent from the findings query, with verdict `skipped` and reason `Requires 12+ years of experience; you allow up to 4` in SQLite.

```bash
curl -fsS "$BASE_URL/api/settings" | jq '.profile | [.yearsExperience,.discoveryRules.maxRequiredExperienceYears]'
curl -fsS "$BASE_URL/api/mission-control" | jq '[.findings[] | select(.postingId=="job-plaid-staff-fe")]'
sqlite3 -readonly "$RUN_DIR/data/nightswatch.sqlite" "
  SELECT discovery_rules_json FROM candidate_profiles;
  SELECT required_experience_years,filter_verdict,filter_reason FROM job_postings WHERE id='job-plaid-staff-fe';"
```

- **Inspect the reason.** On the disposable seed, run `id=$(curl -fsS -X POST "$BASE_URL/api/postings/job-plaid-staff-fe/application" | jq -r .applicationId)`. Check `curl -fsS "$BASE_URL/api/applications/$id" | jq .jobPosting.filterReason`. Open `/apps/<id>` and expand **Trace** to see the skipped filter step.
- **Raise.** Focus the slider, press End and wait for autosave. Expect **15+ yrs**, a null limit, a passed verdict, a null reason and **Staff Frontend Engineer, Link** in Findings. Open the row and compare the displayed body to the original description.
- **Onboard.** Launch a separate `fresh` instance with the same probe PATH. Follow [resume upload](onboarding-agents.md), wait for the probes to finish, enter a name, email and location, and continue to **What roles are you targeting?** (step 4). Verify the **Role** selector shows **Software Engineering**, the **Career level** selector shows **New Grad / Junior (0-2 yrs)**, there is no slider, and the expanded **Your filter profile** card shows blue role pills, red struck-through exclusions, an **Up to 4 yrs** badge and "We'll accept jobs requiring up to 4 years of experience." Choosing another career level updates the badge and sentence immediately. Choosing **Custom role...** focuses **Add target roles**. If you leave step 4's career level untouched and set **Your years of experience** on step 5, it prefills the limit; if you pick a career level on step 4 first, step 5 preserves your choice.

## Gotchas

- The application POST creates a filtered application and records the decision at that moment. Capture it before raising the limit. Recheck the current verdict on the posting itself.
- The original Plaid description contains “12+ years”. Check for an extra badge or summary separately from that source text.
