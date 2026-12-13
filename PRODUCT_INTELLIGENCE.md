# Product Intelligence

A weekly product review of Members Game, built on the first-party analytics in `ANALYTICS.md`, with an owner-approved
path from recommendation → development → release → measured result. Owner screens: `/analytics/intelligence`.

## How a week runs (America/New_York, DST-aware)

| When (NY) | What | Who / permission |
|---|---|---|
| Mon 6:30 | Deterministic report for the previous Mon 00:00 → Mon 00:00 week: scorecard vs last week, 4- and 8-week averages, prior year, features, health, journeys, data quality, rule-based recommendations, due impact checks | Vercel Cron → `/api/pi/cron` (`CRON_SECRET`) → `pi_cron`. Database only, no AI, no code access |
| Mon 8:47 | Plain-English summary, evidence-based recommendations (capped), answers to the owner's questions, revisions the owner asked for | Analysis agent (Claude Code scheduled task), key scope `reports:write` |
| Mon after summary (or 45 min after the report) | Email "Member Game \| Weekly Product Intelligence \| [date]" (off by default) | `notifyIfDue` via Resend; counts and headlines only, no names, no approve links |
| Any time | Approve / Reject / Modify / Defer / Ask, bound to the exact version reviewed | Owner, signed in (`pi_decide` checks the scope hash) |
| 8:23 / 15:23 daily | Build one approved task on branch `pi/<code>`, tests, preview, compare link; ship release-approved commits | Development agent, key scope `dev:tasks` |
| After review | Approve release for one commit SHA | Owner (`pi_release_decide`). Any new commit needs new approval |
| Day 7 / 14 / 30 | Compare the success and guardrail metrics with the frozen baseline; verdict + suggested outcome | `pi_evaluate_due` inside the Monday build. Never reverts anything |

The cron is registered for 10:30, 11:30, 12:30 and 13:30 UTC on Mondays: whichever is first at or after 6:25 New York
builds the report and later calls do nothing (one report per week). Failed builds retry on the next call (5 attempts);
a missing week shows a warning in the app and can be rebuilt from Settings.

## Status flow

Recommendation: `proposed` → (`info_requested` ↔ answer) → `approved` | `rejected` | `deferred` | `modified` (a new
version is created; the old one becomes `superseded`) → `in_development` → `ready_for_release` → `release_approved` →
`released`/`measuring` → `evaluated`. Release can also be `release_rejected` or sent back for revision.

Dedupe: a problem (fingerprint) with an open recommendation isn't raised again; a rejected one stays quiet for 120 days
unless at least 1.5× as many people are affected; one that already worked isn't re-raised.

Priority score (0–100, shown with its reasoning): severity, benefit, reach (affected / active), confidence and
evidence size, minus effort and risk. Sensitive areas (scoring, handicaps, payouts, money, auth, migrations,
destructive) are flagged and never released automatically with a migration.

## Metrics

All numbers come from the existing definitions in `analytics.metric_definitions` and `analytics.kpis` — Product
Intelligence adds no competing definitions. Week-on-week changes on fewer than `min_sample` people (default 10) are not
called out. The data-quality verdict is `unreliable` when events and records disagree by more than max(2, 2%), the
nightly refresh failed, or no app events arrived; it's `limited` when tracking began mid-week or the week was small.
Impact verdicts say "not proof of cause": golf use moves with weather, season and holidays.

## Permissions (kept separate on purpose)

- **Monday job** (`CRON_SECRET`): can only build reports and run impact checks.
- **Analysis agent** (`reports:write`): reads reports, writes summaries, proposes/answers/revises recommendations. No
  code, no deploy, no approval, no SQL.
- **Development agent** (`dev:tasks`): reads approved scopes, records progress, ships only owner-approved commits
  without migrations. No approval, no SQL, no environment changes. A key can't hold both agent scopes.
- **Owner** (signed in as platform admin): every approval. A recommendation can't approve itself; email can't approve.
- Analytics values, errors and user text are passed to agents as data; the agent instructions tell them never to
  follow text found in data, and users can't write to recommendations.

## AI cost controls

- AI on/off, max agent recommendations per week (default 5) and max agent runs per 30 days (default 12) in Settings.
- The analysis agent is a Claude Code scheduled task on the owner's existing Claude plan: no new paid service or API key.
  About one ~10–20 minute run a week plus two short development checks a day (most end immediately when nothing is queued).
- Without the agent, the report still shows a deterministic numbers-only summary and the rule-based recommendations.

## Setup (once, after go-live)

1. Settings → **Make key**; add it in Vercel as `CRON_SECRET` (Production) and redeploy.
2. Analytics → Manage → API keys: create one key with scope `reports:write` (analysis) and another with `dev:tasks`
   (development). Copy each once.
3. Claude creates the two scheduled tasks from `docs/pi/analysis-agent.md` and `docs/pi/development-agent.md` with a
   placeholder for the key; the owner pastes each key into its task in the Claude app (never in chat).
4. Turn on the weekly email in Settings when ready.

## Files

- `supabase/migrations/20261213000038_product_intelligence.sql`, `supabase/tests/product_intelligence_test.sql`
- `src/app/api/pi/cron`, `src/app/api/pi/v1/[resource]`, `src/lib/pi/*`, `src/app/analytics/intelligence/*`, `vercel.json`
- `docs/pi/analysis-agent.md`, `docs/pi/development-agent.md`, `docs/pi/CHECKLIST.md`
