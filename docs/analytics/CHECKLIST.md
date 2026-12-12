# Analytics implementation checklist

Source of truth: ANALYTICS.md. Tick items as they land on `dev`. Nothing goes live until the owner says "push it live".

## Priority 1
- [x] Store, registry, features, pseudonymous keys (migration 36)
- [x] Database business events (triggers) + never-block emitter
- [x] Collection RPC: validation, dedupe, rate limit, property scrubbing, late/offline counting
- [x] History backfill (idempotent, same ids as triggers)
- [x] Daily summaries + incremental refresh, metric definitions, KPI functions (migration 37)
- [x] Owner-only dashboard functions; DB tests (supabase/tests/analytics_test.sql)
- [ ] Client collector: queue, batching, retry, offline, sessions, active time, screens, errors, performance
- [ ] Collection endpoint /api/analytics (server-derived context)
- [ ] Instrumentation: login, score save timing, failed actions, rage taps, feature taps
- [ ] Analytics section: Overview, Feature Usage (+ detail), Data Quality
- [ ] Dev-only event debugger
## Priority 2
- [ ] Journeys (funnels + paths), Retention (cohorts, lifecycle), Product Health
## Priority 3
- [ ] Clubs (health score), User Explorer (audited), Insights engine, Releases
- [ ] Machine API /api/analytics/v1 (tokens), recommendations log UI
## Docs
- [ ] ANALYTICS.md, AGENTS.md/CLAUDE.md requirement, privacy notes
