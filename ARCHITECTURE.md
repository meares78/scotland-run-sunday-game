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

### Scotland Run assumptions baked in
| Where | What's hardcoded |
|---|---|
| Whole schema | **No `club_id` anywhere.** Single tenant. `app_admins` is global. (#7) |
| `games.game_date` check | `extract(dow) = 0` (Sundays only), since relaxed by the `check_game_day` trigger but still tied to series |
| `game_series.registration_close_offset` comment | "Sat 6pm" |
| `gameModel.ts` | `SUNDAY_GAME_RULES` fallback, `ENGINE_VERSION = "sunday-game-1"`, `MIN_GAME_GOLFERS_PER_GROUP = 2` |
| `payouts.ts` | Fixed payout tables and "Curve A" constants (should come from rule config) |
| Format | `games.format` enum is `'sunday_game' \| 'day_format'`; UI copy says "Sunday Game rules" |
| `page.tsx`, `data.ts` | Look up the series by name `"Sunday Game"`; default label `"Sunday"` |
| `engine/scotlandRun.ts` | Course data in code (only used by tests; the DB is the source) |
| Branding | "Scotland Run" in layouts and metadata; colors in `globals.css` |
| Navigation | Fixed tab bar and `/more` list |
| Bets (Nassau) | Always on for everyone; no per-club switch |

## Least-disruptive path

Each step ships on its own and leaves the app working for Scotland Run.

1. **Club as a row (no behavior change).** Add `clubs` and a `club_id` on
   `courses`, `game_series`, `rule_sets`, `games`, `bets` and memberships.
   Backfill with one Scotland Run club. Add `club_members(club_id, user_id, role)`
   to replace the global `app_admins` (keep a separate platform-admin role).
   RLS checks club membership. One club, so nothing looks different.
2. **Club configuration record.** `club_configs(club_id, version, status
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
