# Analytics implementation checklist

Source of truth: ANALYTICS.md. Tick items as they land on `dev`. Nothing goes live until the owner says "push it live".

## Priority 1
- [x] Store, registry, features, pseudonymous keys (migration 36)
- [x] Database business events (triggers) + never-block emitter
- [x] Collection RPC: validation, dedupe, rate limit, property scrubbing, late/offline counting
- [x] History backfill (idempotent, same ids as triggers)
- [x] Daily summaries + incremental refresh, metric definitions, KPI functions (migration 37)
- [x] Owner-only dashboard functions; DB tests (supabase/tests/analytics_test.sql)
- [x] Client collector: queue, batching, retry, offline, sessions, active time, screens, errors, performance
- [x] Collection endpoint /api/analytics (server-derived context)
- [x] Instrumentation: login, score save timing, failed actions, rage taps, feature taps
- [x] Analytics section: Overview, Feature Usage (+ detail), Data Quality
- [x] Dev-only event debugger
## Priority 2
- [x] Journeys (funnels + paths), Retention (cohorts, lifecycle), Product Health
## Priority 3
- [x] Clubs (health score), User Explorer (audited), Insights engine, Releases
- [x] Machine API /api/analytics/v1 (tokens), recommendations log UI
## Docs
- [x] ANALYTICS.md, AGENTS.md/CLAUDE.md requirement, privacy notes

## Verification
- [x] Dev SQL run; pages checked on the test site at desktop and phone width
- [x] Collection checked end to end on the test site (debugger, Data Quality)
- [ ] LIVE SQL (environment = production) and release — only on "push it live"

Test-site results (Dec 12): 35/35 end-to-end checks (browsing, analytics endpoint down, member refused, 11 pages at desktop and phone, API keys); records vs events all match; zero duplicate sends after the page-close fix.
