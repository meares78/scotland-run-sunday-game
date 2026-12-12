# Product Intelligence go-live checklist

- [ ] Migration 38 applied (dev, then live); `select public.pi_overview()` works as the owner
- [ ] `supabase/tests/product_intelligence_test.sql` passes locally
- [ ] `CRON_SECRET` set in Vercel by the owner; `/api/pi/cron` returns 401 without it
- [ ] Cron entries visible in Vercel → Settings → Cron Jobs
- [ ] First report built (rebuild last week from Settings) and reviewed
- [ ] Analysis and development keys created with separate scopes
- [ ] Two scheduled tasks created and confirmed in the scheduled task list (don't call the schedule active before this)
- [ ] Owner pasted the keys into the tasks
- [ ] Weekly email left off until the owner turns it on; no test emails without his OK
