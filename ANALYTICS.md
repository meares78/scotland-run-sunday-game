# Members Game analytics

The source of truth for how Members Game measures itself. First-party: everything lives in our own Supabase
database and Next.js app. No vendors, no subscriptions, no session recording.

- **Owner view:** `/analytics` (link on the Platform page). Platform owners only, plus anyone added to `analytics.admins`.
- **Progress checklist:** `docs/analytics/CHECKLIST.md`.
- **Tests:** `supabase/tests/analytics_test.sql` (database), `src/lib/analytics/*.test.ts` (collector and insights).

## 1. Architecture

```
 phone / browser                         Next.js (Vercel)                      Supabase (Postgres)
 ───────────────                         ────────────────                      ───────────────────
 analytics.track()/screen()   ─batch─▶   POST /api/analytics   ─rpc──▶  public.analytics_ingest  ─▶ analytics.events
   queue in localStorage                  adds env, version,               validates, dedupes, scrubs,
   (stable ids, retry,                    device from UA                   rate-limits, sets role/club
    offline hold, beacon)                                                  ▲
                                                                           │ triggers on app tables (zz_analytics)
 app actions (sign up, save score, ─────────────────────────────────────▶  analytics.emit()  ─▶ analytics.events
 sign card, bet, finalize ...)                                             (business outcomes, never blocking)

                                          /analytics pages  ◀── public.analytics_* (owner-only) ◀── daily summaries
                                          /api/analytics/v1 ◀── public.analytics_api (token)          (analytics.refresh)
```

- **Two sources, never the same fact twice.** The app sends *intent and experience*: screens, sessions, active time,
  feature taps, errors, load and save timings, offline. The database records *outcomes* when the row actually changes:
  sign-ups, saved scores, submitted and signed cards, bets, results, organizer work. A button tap is never counted as a
  completed transaction.
- **Separate store.** Everything is in the `analytics` schema, which the API doesn't expose and app roles can't read.
  The app reaches it only through `public.analytics_*` functions, each of which checks the caller.
- **Never blocks the app.** The collector swallows its own errors and sends in the background. `analytics.emit()`
  catches every error and logs it to `analytics.rejected_events`. If the endpoint is down, events wait on the phone.
  Sign-in, joining a game, saving scores, leaderboards, bets and finalizing all work with analytics broken.
- **Stable ids.** The app makes an event id once and reuses it on every retry. The database derives its ids from the
  record (`md5(name:record)`). Retries, replayed triggers and re-run backfills can't double count.

### Files
| Where | What |
|---|---|
| `supabase/migrations/…036_analytics_collection.sql` | schema, settings, user keys, registry, features, events, ingest, triggers, backfill, forget, purge |
| `supabase/migrations/…037_analytics_reporting.sql` | daily summaries + refresh, metric definitions, KPI functions, dashboard functions, releases, snapshots, recommendations, API tokens, `analytics_api` |
| `src/lib/analytics/registry.ts` | the app's event names + properties (typed), screen names |
| `src/lib/analytics/client.ts` | the collector (`analytics.track/screen/featureUsed/error/setClub/reset`) |
| `src/lib/analytics/{queue,session,device,period,insights,metrics}.ts` | pure logic, unit-tested |
| `src/components/analytics/AnalyticsProvider.tsx` | mounted once: screens, errors, timings, repeated taps, `data-analytics` taps |
| `src/components/analytics/AnalyticsDebugger.tsx` | dev-only live event viewer (`?analytics_debug=1`) |
| `src/app/api/analytics/route.ts` | collection endpoint |
| `src/app/api/analytics/v1/[resource]/route.ts` | machine interface |
| `src/app/analytics/*` | the owner pages |

## 2. Event model

`analytics.events`: `event_id, event_name, event_version, event_ts (when it happened, UTC, kept through offline sync),
received_ts, user_key, anonymous_id, session_id, club_id, game_id, workflow_id, user_role (at the time), feature_key,
screen_name, previous_screen, app_version, platform, os, browser, device_category, connection_state, environment, source
(client|server|system|historical), props, experiment_id, experiment_variant, is_demo`.

- **Who:** `user_key` is a random key per person (`analytics.user_keys`), never a name, email or account id. The person
  who *did* it is the user; the person it's *about* is `props.subject_key` (e.g. a scorekeeper saving Bob's score).
- **Time:** stored in UTC; reports use each club's time zone (`analytics.local_day`), so a Saturday-evening round is
  Saturday. Daylight-saving changes are handled by Postgres time zones.
- **Sessions:** 30 minutes without activity starts a new one (`SESSION_TIMEOUT_MS`, `analytics.settings.session_timeout_minutes`).
- **Active time:** counted in 5-second ticks only while the screen is visible *and* touched in the last minute. A phone
  left open for a four-hour round adds about a minute per touch. Elapsed session time is reported separately (sessions table).
- **Multiple clubs:** each event carries the club on screen (checked against membership on the server) and the role there.
- **Experiments:** `experiment_id` / `experiment_variant` columns are ready for feature flags and A/B tests.

### Taxonomy
The full list with descriptions is `analytics.event_registry` (also shown on Data Quality). Summary:

| Area | App events (client) | Database events (server) |
|---|---|---|
| Account | `login_succeeded`, `login_failed` | `account_created`, `profile_completed`, `club_joined`, `club_join_requested`, `join_request_approved/declined`, `golfers_invited`, `notification_permission_updated` |
| Navigation | `session_started`, `screen_viewed`, `screen_engagement`, `feature_used` | |
| Games | | `game_created`, `game_registration_completed/cancelled`, `guest_added`, `game_locked`, `game_reopened`, `handicaps_saved`, `groups_published`, `scorekeeper_assigned`, `game_started`, `game_completed`, `game_cancelled`, `entry_paid_marked`, `payout_marked` |
| Scoring | `score_save_timed` | `score_submission_succeeded/failed`, `score_corrected`, `score_picked_up` (hole only), `scorecard_submitted`, `scorecard_signed` |
| Bets | | `bet_created/accepted/declined/countered/cancelled/settled`, `exchange_offer_created/accepted/settled` , `leo_bet_offered/accepted`, `leo18_bet_offered/accepted`, `side_round_joined`, `side_round_bet` (format, how many outside golfers) (format, team/individual, gross/net, participants, time to accept; no amounts) |
| Admin | | `course_published`, `club_settings_published`, `club_created`, `signup_close_changed` |
| Product site | `screen_viewed` (`welcome`, `pricing`), `feature_used` (`pricing:*`, `welcome:see_pricing`), `visit_attributed` | `club_enquiry_received` (source, plan, intent, founding, where the visitor came from) |
| Health | `application_loaded`, `slow_screen_load`, `application_error`, `api_request_failed`, `offline_mode_entered/exited`, `offline_sync_completed`, `repeated_interaction_detected` | |

Not tracked on purpose: automatic leaderboard refreshes, rendering, background polling, keystrokes, form contents,
location. A leaderboard that refreshes itself every few seconds is one `screen_viewed`.

### Prompt items with no matching feature yet (future measurement)
- Waitlists (`waitlist_joined`): the app has no waitlist.
- Creating a game by hand (`game_creation_started`): games are scheduled automatically from club game days; organizers configure days in Club settings (`club_settings_published`).
- Separate "groups generated" vs "groups manually modified": groups are edited then published; `groups_published` is recorded. Per-move tracking is future.
- Search, help pages and leaderboard filters beyond tabs: not in the app yet (tabs are tracked with `data-analytics`).
- Score entry offline queue: score saves are online with a clear retry message; only *analytics* is held offline today.
- Peer-to-peer betting beyond the exchange and bets: covered by `exchange_*` and `bet_*`.
- Onboarding wizard (`onboarding_started/completed`): no wizard yet; club onboarding is measured from club → course → settings → first game.

## 3. Features and eligibility (adoption denominators)

`analytics.features` lists the app's 24 real features, how they're used (`use_events`) or, for read-only screens,
viewed (`view_screens`), and who is eligible:

| eligibility | who counts in the denominator |
|---|---|
| member | active members of the club |
| organizer | club admins and assigned organizers |
| admin | club admins |
| platform | platform owners |
| bets / team_bets / season | members of clubs where that switch isn't off |
| exchange | members of clubs with the exchange enabled |
| leo | members of clubs with Leo bets switched on (off unless a club turns it on) |
| leo18 | members of clubs with Leo 18 bets switched on (off unless a club turns it on) |
| side_rounds | members of clubs with bets outside the game switched on (off unless a club turns it on) |
| live_scoring | members of clubs with the live leaderboard switched on (off unless a club turns it on) |

Only people *active in the period* (and after the feature's `released_on`) count. Viewing and using are reported separately.
**Known limit:** eligibility uses current roles and club switches, not their history.

## 4. Metric dictionary

Calculated only in the database (`analytics.kpis`, `analytics.active_users`, `analytics.completing_golfers`,
`analytics.organizers`, `analytics.eligible_users`); described in `analytics.metric_definitions` and `src/lib/analytics/metrics.ts`.

| Metric | Numerator | Denominator | Window | Exclusions |
|---|---|---|---|---|
| **Golfers completing a game (north star)** | registered golfers with an active participant row and a submitted card in a game finalized in the period | – | period (weekly = 7 days) | guests (counted separately), demo, internal |
| Golfers using the app | the above who were also active users | – | period | – |
| **Active organizers (secondary)** | people with ≥1 organizer event (`event_registry.organizer`) | – | period | demo, internal, system |
| Active users / DAU / WAU / MAU | people with ≥1 *meaningful* event (screen opened, feature tap, own business action) | – | DAU = last day; WAU = rolling 7; MAU = rolling 30 | refreshes, background, notifications received, system jobs, demo, internal |
| WAU/MAU, DAU/MAU | WAU or DAU | MAU | ending last day | as above |
| Games completed | games finalized in the period | – | period, club time | demo |
| Completion rate | finalized | dated in period, with sign-ups, and finalized/cancelled/past date | games dated in period | future and in-play games |
| Players per game | active participants (guests included) | finalized games | period | – |
| Four-week retention | active in both the earlier and latest 4 weeks | active in the earlier 4 weeks | 8 weeks ending last day | as active users |
| Feature adoption | eligible active people who *used* it | eligible active people | period | – |
| Repeat usage | users on ≥2 days | users | period | – |
| First-game activation | new accounts completing a game ≤28 days after sign-up | accounts created in period | accounts in period | immature (<28 days) shown separately |
| Second-game conversion | golfers with a 2nd completed game | golfers with a 1st | – | – |
| Score save failure rate | refused hole saves | all hole saves | period | – |
| Error rate | sessions with an app error | sessions | period | – |
| Club health (0–100) | weighted: activity 30, retention 25, organizers 20, adoption 15, reliability 10 (`analytics.settings.health_weights`) | – | last 28 days | <5 members or no game in 60 days → "insufficient data" |

- **Comparisons:** the previous period of the same length, immediately before. A partial current period (ending
  today) is compared with the same elapsed length. Rolling (7/30 days) and calendar (week/month cohorts) are separate.
- **Small numbers:** percentage changes aren't shown when the earlier value is under 5; insights need `insight_min_sample`.
- **Cohorts:** periods not yet over are marked with `*` and never treated as final.
- **Seasonality:** lifecycle uses opportunity: a golfer is "at risk"/"dormant" only if their club held games while
  they were away; otherwise "off season". Retention also shows games played out of games their club held.
- **Exclusions:** the demo club and the shared demo golfer (`is_demo`), people in `analytics.internal_users` (mark from
  User explorer), and on the live site any app event not from the production build. Organizer work is never excluded.

## 5. Summaries and freshness

`analytics.refresh()` rebuilds `daily_user`, `daily_feature` and `sessions` **only for days that received new events**
(late offline events included), at most every `refresh_minutes` (10). Dashboards call it on load through
`analytics_status`, and the API calls it too. Headline cards never scan raw events. Each page shows the last refresh.
`analytics.refresh_log` keeps the history, and failures show on Data Quality. To schedule it, enable `pg_cron` in
Supabase and run `select cron.schedule('analytics', '*/15 * * * *', 'select analytics.refresh()')` (optional).
`analytics.purge()` deletes raw events older than `retention_days` (730) and runs after each refresh.

## 6. Dashboards

Overview · Feature usage (+ per-feature detail, adoption/frequency quadrant) · Journeys (6 funnels, screen paths) ·
Retention (cohort heatmap by first activity / sign-up / first game / first use of a feature; lifecycle; feature
association) · Product health (p50/p75/p95 loads and saves, grouped errors, by version/device) · Clubs (comparison +
health score) · User explorer (audited) · Insights · Data quality (volume, refusals, duplicates, late events,
anomalies, reconciliation against records, coverage, registry) · Manage (history fill-in, releases, recommendations, API keys).

Filters: period (today, yesterday, 7/30/90 days, month to date, year to date, custom) and club, kept in the address
across tabs. Every table sorts and downloads as CSV. **Not yet:** role, game type, device, OS, version and segment as
global filters (they appear as breakdowns inside Feature detail and Product health instead).

## 7. Insights engine
`src/lib/analytics/insights.ts`: deterministic rules (headline moves, wide-trial-low-repeat, feature rises/falls
around releases, refused saves, error sessions, slower saves, stalled games, unanswered bets, club decline). Each has
a minimum sample and change (`insight_min_sample`, `insight_min_change_pct`), says what happened, why it may matter,
the evidence, sample size, limits and next step, links to the report, and never claims a cause.

## 8. History (backfill)
`public.analytics_backfill()` (Manage → Fill in history) rebuilds business events from records: accounts, profiles,
memberships, join requests, sign-ups and drop-outs, games (created, started, completed, cancelled), handicaps,
scorekeepers, cards, every saved hole score, bets and exchange offers, payments, alerts, invites, settings and course
publishes, clubs. Source `historical`; same ids as the triggers, so it's idempotent. It **never** invents screens,
sessions, taps or time spent: those begin when this release goes live (`analytics.settings.tracking_started_at`).

## 9. Privacy and security
- Owner-only access enforced in the database (`analytics.guard()`), not by hiding links. Club admins get nothing.
- Identity comes from the sign-in, never from the event batch. A club id sent by the app is kept only if the person belongs to it.
- Validation: registered names only, database-only events refused from the app, required properties, timestamps within
  14 days back / 10 minutes ahead, ≤50 events and 100 KB per batch, 600 events/minute per person or browser.
- Properties are flat, short, and keys that look personal (`email`, `name`, `phone`, `token`, `password`, `venmo`, `ghin`, `card`, …)
  are dropped on both sides. Error messages are grouped (numbers, ids, quoted text, emails, URLs stripped).
- No passwords, tokens, form contents, keystrokes, location or session recordings. Bets carry no amounts.
- Pseudonymous keys; names only through the audited User explorer (`analytics.access_log`).
- Forget a person: `select public.analytics_forget_user('<user id>')` deletes their events and summaries and their key.
- Retention: raw events 730 days (configurable), refusals 90 days.
- **Privacy notice to add:** "Members Game records how the app is used (screens opened, features used, errors and
  load times) to improve it. This is linked to your account by a random identifier, never shared or sold, and kept up
  to two years. Ask the club or Members Game to delete it."
- Consent: the app is first-party and uses no advertising or third-party tracking. If a club needs opt-in, add a
  profile switch that calls `analytics.reset()` and skips `track()` (future).

## 10. Machine interface (future AI product agent)

Read-only, token-based, aggregated. An agent never needs database credentials.

- Keys: Analytics → Manage → API access. Scopes: `analytics:read`, `recommendations:propose`. Only a SHA-256 hash is stored; revocable.
- `GET /api/analytics/v1/{resource}` with `Authorization: Bearer mga_…`; optional `from`, `to` (YYYY-MM-DD), `metric`.
  - `definitions`: metric dictionary, features, event registry
  - `weekly_report`: KPIs with previous-period comparison, health, per-club KPIs
  - `snapshots`: weekly metric snapshots (`analytics.metric_snapshots`; `final` once a week is settled)
  - `features`: eligible and users per feature
  - `releases`, `recommendations`
- `POST /api/analytics/v1/propose_recommendation` (`recommendations:propose`): `{title, problem, evidence, hypothesis,
  proposed_change, success_metric, guardrail_metrics[], target}`. Lands as `proposed`.
- Responses: `{resource, generated_at, data}`; 401 bad key, 403 wrong scope.

**Recommendation lifecycle** (`analytics.recommendations` + `recommendation_history`):
`proposed → approved | rejected | modified | deferred → in_progress (branch) → released (pull request, release_id) →
evaluated (evaluation JSON: before/after of success and guardrail metrics)`. Only the owner changes status, always with
a reason (`analytics_recommendation_decide`).

**Permissions stay separate:** analytics read (API key) ≠ development (GitHub branch/PR access) ≠ production deploy
(the owner's "push it live" and Vercel). A key can't change data, approve anything, or deploy.

**Planned weekly routine (not built):** a scheduled Claude Code routine reads `weekly_report`, `snapshots` and
`definitions`, compares with releases, proposes recommendations with evidence, and, for approved ones, opens a branch
and PR linked back. After release, it computes the evaluation from snapshots on both sides of `released_on` and
records `evaluated`. Each step stays behind the owner's approval and the existing dev → live process.

### Pricing page (membersgame.com/pricing, Dec 15 2026)
Visitors are signed out, so these events carry an anonymous id only and never count toward members' active-user metrics.
Not an `analytics.features` row: eligibility there is about club members, and visitors aren't members.
- **Success metric:** enquiries saved from the pricing form (`club_enquiry_received` with `source = pricing`) per pricing page
  visitor (`screen_viewed` on `pricing`, by anonymous id); split by `plan` and `intent`.
- **Guardrails:** homepage enquiries (`source = welcome`) don't fall; form errors stay rare; nothing on the page is
  counted as a sale (there is no billing).
- **Events:** page views → `screen_viewed` screen `pricing`. Plan buttons → `feature_used` `pricing:select_game|club|club_pro|founding`.
  Calculator → `pricing:calculator_golfers|rounds|plan`, once per control per visit. Demo → `pricing:request_demo` (opens the form)
  and `pricing:open_demo` (Pine Hollow). Homepage → `welcome:see_pricing`. A saved enquiry → `club_enquiry_received`
  (database trigger on `club_enquiries`, migration 45; props `source`, `plan`, `intent`, `founding`; no names, clubs or emails).
- **Not backfilled:** enquiries saved before migration 45 have no event.
- **Homepage naming (Dec 15):** `/` on membersgame.com is the screen `welcome`; `/` on a club address is `home`.
  Homepage visits before this change were recorded as `home` with no club.

### Where visitors come from (migration 50, `src/lib/analytics/attribution.ts`)
- On each page load, a visit from another site (its **host only**, never the full address) or a tagged link
  (`utm_source`, `utm_medium`, `utm_campaign`, cleaned to short slugs; anything with `@` is dropped) becomes the
  visitor's source, kept on their device for 30 days; the newest source wins. Direct visits and our own addresses
  change nothing.
- Each new source sends one `visit_attributed` event (props `landing`, `referrer_host`, `utm_*`); a reload within
  30 minutes isn't counted again.
- Both enquiry forms send the source; it's saved on `club_enquiries` (`referrer_host`, `utm_*`), shown on the
  Platform screen and the owner's email, and carried on `club_enquiry_received`, so enquiries can be counted by source.
- **Tag your links** like `https://membersgame.com/pricing?utm_source=linkedin&utm_medium=social&utm_campaign=founding-clubs`.
- **Queries:** visits by source: `select coalesce(props->>'utm_source', props->>'referrer_host') src, count(*) from analytics.events where event_name = 'visit_attributed' group by 1 order by 2 desc;`
  enquiries by source: `select coalesce(utm_source, referrer_host, 'direct') src, count(*) from public.club_enquiries group by 1;`
- **Query:** `select props->>'plan', props->>'intent', count(*) from analytics.events where event_name = 'club_enquiry_received' group by 1, 2;`

## 11. Adding measurement to a new feature (required)
Every new user-facing feature ships with:
1. **Plan:** what success looks like, who's eligible, which metric and guardrails.
2. **Registry:** add the feature to `analytics.features` (migration) with eligibility, `use_events`, `view_screens`, `released_on`.
3. **Events:** business outcome → trigger calling `analytics.emit()` (+ the same rows in `analytics_backfill()` if history exists);
   app-only interaction → add to `ClientEvents` in `registry.ts` *and* `analytics.event_registry`; taps can use `data-analytics="feature:action"`.
   New screens → add to `SCREENS` in `registry.ts`.
4. **Release:** record it in Analytics → Manage (date, metric, guardrails, target).
5. **Dashboards:** it appears in Feature usage automatically; add a funnel or card only if it answers a new question.
6. **Tests:** a line in `supabase/tests/analytics_test.sql` for any new trigger, and unit tests for new client logic.

## 12. Deploy and rollback
- **Test site:** run `dev_update_analytics.sql` (migrations 36 + 37, backfill, refresh), push `dev`, check with
  `?analytics_debug=1` and the Analytics pages.
- **Live:** run the LIVE file (same migrations, plus `update analytics.settings set environment = 'production', tracking_started_at = now()`),
  then the backfill and a refresh, then publish the app. Collection begins with the release.
- **Turn collection off without a deploy:** `revoke execute on function public.analytics_ingest(jsonb, jsonb) from anon, authenticated;`
  (the app keeps working; events wait on phones and are dropped after 500).
- **Remove the triggers:** `do $$ declare r record; begin for r in select tgrelid::regclass t from pg_trigger where tgname = 'zz_analytics' loop execute format('drop trigger zz_analytics on %s', r.t); end loop; end $$;`
- **Remove everything:** drop the triggers, then `drop schema analytics cascade;` and `drop function public.analytics_…`.
  The app's own data is untouched; only analytics is lost.

## 13. Known limits and next steps
- Eligibility uses current roles and club switches (no history yet).
- Global filters beyond period and club are breakdowns, not filters.
- Insights' club-decline rule needs prior-period club data (available through snapshots); it's wired but quiet for now.
- Score entry itself isn't offline-capable; analytics is.
- No Supabase `pg_cron` yet: summaries refresh when someone opens Analytics or the API.
- Next: feature-flag table for A/B tests on `experiment_*`, per-club analytics for club admins (club-scoped functions),
  scheduled weekly email of Insights, the AI routine described above.

## 14. Personalization (adaptive homepage, Dec 2026)
Measurement for the Individual Intelligence and Adaptive Experience work (plan: the "Member Game: Individual
Intelligence and Adaptive Experience" doc). Owner view: Analytics → Personalization.
- **Entry on every screen** (`screen_viewed.entry`, `feature_used.entry`): `home_personalized`, `home_default`, `tab_bar`,
  `push`, `direct`, `in_app` (`src/lib/analytics/entry.ts`). Elements declare it with `data-entry`.
- **Events** (migration 51, category `personalization`, feature `personalization`): decision generated (server) and
  applied; impression (half visible for a second, once per card per decision); clicked (a tap only); task started
  (client, with `workflow_id`); pinned, preference updated, dismissed, reset, disabled (server, when saved); fallback
  used (`user_off`, `engine_error`, `timeout`; not sent when it's simply off); experiment exposure (reserved).
  Every event carries `decision_id`. No names, amounts or free text.
- **Task completion** is never a tap: a started task counts as finished when its database outcome (e.g.
  `scorecard_signed` for `sign_card`) happens within 30 minutes (`analytics_personalization`, `TASK_OUTCOMES`).
- **Success:** shorter time from opening the app to the first finished game-day task, more game-day tasks reached from
  Home. **Guardrails:** score save failures, sign-ups per game, card signing time don't get worse; opt-outs under 10%.
  **Eligible:** members of clubs (or golfers) in the rollout. **Limits:** ~30 golfers a week; before/after counts, not proof.
- **Self-reinforcement:** use reached from a personalized card is tagged by `entry`, so behavioral affinity (Phase 2) can
  discount it.
