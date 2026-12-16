# Architecture principles and roadmap

This app is being built first for Scotland Run Golf Club. The long-term goal is a
multi-tenant, AI-configurable golf club platform: each club customizes the app
through configuration, with no separate codebase or deployment.

## Principles (follow these for every change)

1. Don't hardcode Scotland Run business rules, game days, formats, navigation,
   branding or membership policy.
2. Build modular capabilities that each club can enable, disable and configure.
3. Keep core logic separate from club configuration.
4. Keep club rules in structured, versioned configuration.
5. Build navigation and UI from the enabled features and the user's permissions.
6. Competition and scheduling engines handle many formats, recurring schedules,
   handicap allowances and club rules.
7. Keep each club's data, configuration and permissions strictly isolated.
8. Design configuration APIs so a future AI assistant can safely read, propose,
   validate and change a club's configuration.
9. Support drafts, previews, admin approval, publishing, audit history and rollback.
10. Changing a configuration never rewrites past rules or results.
11. Restrict sensitive features (including regulated financial ones) at the
    platform level.
12. Deliver a reliable app for Scotland Run first, without extra complexity.

**Before building a feature:** list which parts are universal capabilities and
which are Scotland Run choices. Make the Scotland Run parts configuration where
practical. Don't rewrite the app; take the least disruptive path below.

## Current state (review, Dec 2 2026)

### Already in good shape
- **Versioned rules.** `rule_sets` (name + version + JSON `config`) feed the
  engine through `rulesFromConfig`. Each game pins its `rule_set_id`, and official
  results store the engine version and an input fingerprint (`result_runs`).
  Old games keep their rules (#4, #10).
- **Versioned courses.** `courses` → `course_versions` → holes/tees; each game
  pins its `course_version_id`.
- **Historical handicaps.** `handicap_snapshots` freeze each golfer's playing
  handicap per game.
- **Pure engines.** `src/engine/` (handicap, competition, payouts, nassau) are
  pure functions with unit tests and no database or club code (#3, #6).
- **Schedules as data.** `game_series` holds day of week, close offset, weeks
  ahead and default format (Tue/Fri/Sat/Sun are rows, not code).
- **Security in the database.** RLS plus security-definer RPCs; an `audit_log`
  table exists.
- **No money movement.** Venmo is links only; nothing collects or pays out (#11).

### Multi-club foundation (done Dec 8 2026, migration 19)
- **Clubs.** `clubs` (slug, name, `time_zone`, `domains`, `settings` JSON) and
  `club_members (club_id, user_id, role member|admin)`. Scotland Run is club
  `5c07a1d0-5c07-4a1d-8000-000000000001` (same id on dev and live).
- **club_id on every club table.** Root tables (`courses`, `rule_sets`,
  `game_series`) set it; every other table copies it from its parent in the
  `aa_club` BEFORE trigger (`private.inherit_club`), so code never passes it and
  a row can't drift from its game's club. Triggers also stop a game mixing
  clubs' courses/rules and stop non-members joining a club's games.
- **RLS by membership.** Reads: `private.is_member(club_id)`. Admin writes:
  `private.is_club_admin(club_id)`. `can_manage_game` = admin of that game's club
  or its organizer. Profiles are visible to people who share a club.
  `app_admins` is deprecated (kept only for older builds; drop later).
- **Per-club exchange.** `exchange_settings` has one row per club; limits,
  exposure and lock times are per club, in the club's time zone.
- **Club settings** (`clubs.settings`, read through `src/lib/club.ts`):
  `branding` (club/app names, description), `primary_series_id` (main day),
  `features` (`bets`, `team_bets`, `vegas`, `season`; missing = on, enforced
  in the database for bets), `season.rank_by`. Schedules, close times and the
  test game use the club's time zone and main day.
- **Which club a request is for:** `clubs.domains` match, else `CLUB_SLUG`,
  else the first club (`getClub()`). Sign-up passes the club so the new golfer
  joins it; signed-in non-members see a "not a member" screen.
- **Rules:** payout tables and the golfers-per-group minimum can come from the
  rule set (`payoutTables`, `minGolfersPerGroup`); defaults are Scotland Run's.
- **Tests:** `supabase/tests/clubs_test.sql` runs a second fake club and checks
  isolation both ways.

### Club settings: draft, preview, publish (done Dec 8 2026, migration 20)
- `club_config_versions` keeps every version (`draft` / `published` /
  `archived`; one draft and one published per club). `clubs.settings`,
  `time_zone` and `name` always mirror the published version; nobody writes
  `clubs` directly any more.
- RPCs: `save_club_draft`, `discard_club_draft`, `publish_club_draft`,
  `restore_club_version` (copies an old version into the draft). Admins only;
  every change is in `audit_log`.
- Checks live in two places that must agree: `src/lib/clubConfig.ts`
  (`validateClubConfig`, `diffClubConfig`; used by the admin screen and meant
  for the future AI assistant) and `private.check_club_settings` in the
  database. Unknown keys are refused.
- Admin screen `/admin/club`: edit, change list against live, "Preview the
  app" (a cookie makes `getClub()` show the draft to that admin only), publish,
  discard, history with restore.
- **Game days** (migration 21): `settings.game_days` (`[{day 0-6, name}]`)
  and `settings.main_day`. Publishing runs `private.sync_game_days`: new days
  get a `game_series` copied from the main day (course, rules, cutoff), days
  taken out are set `active = false` (history kept; untouched upcoming games
  removed), and `primary_series_id` is set from `main_day`. One active day per
  weekday per club for now.
- **Game rules** (migration 22): `settings.rules` (engine names: fees,
  `minPlayers`, `paidFraction`, `payoutLastToFirst`, `skinsBasis`,
  `skinsMaxToPar`, `twosParThreesOnly`, `allowancePct`, `minGolfersPerGroup`).
  Publishing a change runs `private.sync_rules`: a new `rule_sets` version
  (old ones untouched), every day that used the old rules moves to it, and so
  do games still `registration_open`; games past sign-up keep theirs. The
  handicap allowance is now applied when handicaps are locked in.
- **Formats** (migration 24, engine `formats-1`): `settings.formats`
  (`[{key, name, rules}]`; `rules.format` = stroke | stableford (net/gross) |
  better_ball (2 or 4 man, 1-4 balls count, net/gross); `feeLowGrossCents`
  beside low net; fee 0 = pot not played) and `game_days[].format` (a key, or
  null = the day's own game, not scored in the app). Each format's rules are
  versioned rule sets keyed by `format_key`. `set_game_format()` lets the
  organizer pick any format for one week until groups are out
  (`games.format_chosen`). 2-man pairs are `group_members.team`; 4-man teams
  are the group. Engine: low net + low gross never pays one golfer twice (they
  keep the bigger; money cascades); teams are paid places by share of teams.
- **Adding a setting:** add it to `ClubSettings` (`src/lib/club.ts`), the
  validator and `diffClubConfig`, `private.check_club_settings`, the form, and
  read it where it's used.

### Still Scotland Run-shaped (next)
| Where | What |
|---|---|
| `src/lib/format.ts` | Display times default to Eastern (`formatEastern`/`todayEastern` take a time zone; most screens don't pass one yet) |
| Format | `games.format` enum `'sunday_game' \| 'day_format'`; UI copy says "Sunday Game rules" |
| `gameModel.ts` | `SUNDAY_GAME_RULES` defaults, `ENGINE_VERSION = "sunday-game-1"` |
| Branding | Colors and icons in `globals.css` / `public/icons` |
| Navigation | Fixed tab bar (More hides Bets/Season when switched off) |
| Profiles | `home_series_id` is one value per person, not per club |

### Individual Intelligence and Adaptive Experience (Dec 16 2026, migrations 51, 52 and 54)
- **Reusable platform code** in `src/platform/adaptive` (decision engine, types, explanations): no imports from app
  code (ESLint enforces it). **Member Game's adapter** in `src/apps/member-game/adaptive` (game context from records in
  the club's time zone, per-card factors and reasons, the server loader).
- **Storage:** `personalization` schema (not exposed; app roles have no access; RLS as a second guard). Reached through
  `public.personalization_state/_log_decision/_save/_reset/_admin/_forget_user` and `analytics_personalization`.
- **Rollout:** platform switch (`personalization.settings.app_enabled`), per club (`club_rollout`), per golfer
  (`user_rollout`), and each golfer's own off switch. Off anywhere = the standard homepage, unchanged.
- **Precedence:** gates (permission, club switch, context) → obligations → pins → the golfer's order → ranking by
  versioned weights (`config_versions`) → default order. Bets appear only as obligations or when pinned. Never changes
  scoring, handicaps, eligibility, payouts, money or permissions.
- **Universal vs club:** registry, config, preferences and the engine are universal; which homepage cards exist and their
  defaults are Member Game's registry rows.

## Least-disruptive path

Each step ships on its own and leaves the app working for Scotland Run.

1. ✅ **Club as a row (no behavior change).** Done Dec 8 2026 (above). Add `clubs` and a `club_id` on
   `courses`, `game_series`, `rule_sets`, `games`, `bets` and memberships.
   Backfill with one Scotland Run club. Add `club_members(club_id, user_id, role)`
   to replace the global `app_admins` (keep a separate platform-admin role).
   RLS checks club membership. One club, so nothing looks different.
2. ✅ **Club configuration record.** Done Dec 8 2026 (above; stored in `club_config_versions`). `club_configs(club_id, version, status
   draft|published|archived, config jsonb, created_by, approved_by, published_at)`
   with a JSON schema validated in code. It starts with branding (name,
   colors), enabled features (`bets`, `guests`, `multi_day`…), navigation, and
   membership policy. Publish/rollback = flip which version is published;
   every change is written to `audit_log`.
3. **Read config instead of constants.** Replace the hardcoded items in the
   table above with config lookups: branding, series lookup by id/flag instead
   of name, payout curve and min-group size moved into `rule_sets.config`,
   format names from `game_series`/`rule_sets`.
4. **Feature flags drive the UI.** Navigation and features (bets, guests, other
   days) render from the published config plus role permissions.
5. **Config API for an AI assistant.** Server functions `getConfig`,
   `proposeConfigChange` (creates a draft), `validateConfig` and `previewConfig`;
   only an admin can publish. Regulated features (money movement) are
   platform-locked and can't be turned on by config.
6. **Multi-club when needed.** Subdomain or path → club; club picker for people
   in more than one club.

Steps 1–3 are the near-term work. Do them as part of the next features that
touch those areas (e.g. membership), rather than as a separate rewrite.

## Upcoming feature: member-only sign-up and guests
- **Universal:** a club member roster (import, match on sign-up, admin review
  queue); member vs guest participants; a member who sponsors a guest manages
  the guest's handicap, tees and group preference.
- **Scotland Run choices (config):** which fields must match (name, email,
  member number), whether guests are allowed, guest limits, and whether guest
  fees and winnings go through the sponsoring member.
- Build it on step 1 (`club_members` with roster rows keyed by `club_id`) so
  membership is per club from day one.
