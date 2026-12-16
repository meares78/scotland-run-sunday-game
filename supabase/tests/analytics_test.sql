-- Analytics: collection, safeguards, history, summaries, permissions and the machine interface (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','owner@x.test','{"first_name":"Olive","last_name":"Owner","club":"scotland-run"}'),
 ('00000000-0000-0000-0000-0000000000a2','admin@x.test','{"first_name":"Ada","last_name":"Admin","club":"scotland-run"}'),
 ('00000000-0000-0000-0000-0000000000b1','bob@x.test','{"first_name":"Bob","last_name":"Brown","club":"scotland-run"}'),
 ('00000000-0000-0000-0000-0000000000b2','cal@x.test','{"first_name":"Cal","last_name":"Clark","club":"scotland-run"}');
insert into public.platform_owners (user_id) values ('00000000-0000-0000-0000-0000000000a1');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a2';
select public.ensure_upcoming_games();
create temp table t as select g.id as game, g.club_id as club from public.games g join public.game_series s on s.id = g.series_id
  where s.short_name = 'Sunday' and g.state = 'registration_open' and g.registration_closes_at > now() order by g.game_date limit 1;
create temp table ids (k text primary key, v text);
grant select on t to authenticated, anon; grant all on ids to authenticated, anon;
create function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claims', case when u is null then '{}' else json_build_object('sub', u)::text end, true); $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end; raise exception 'FAIL: % was allowed', label; end $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
create function pg_temp.n(p_name text) returns bigint language sql as $$ select count(*) from analytics.events where event_name = p_name $$;

-- ---------- business events come from the database, once
select pg_temp.check(pg_temp.n('account_created') = 4, 'account_created for each new golfer');
select pg_temp.check((select count(*) from analytics.events where event_name = 'account_created' and user_key is null) = 0, 'events carry a pseudonymous key');
select pg_temp.check(not exists (select 1 from analytics.events where props::text ilike '%bob%' or props::text ilike '%x.test%'), 'no names or emails in events');
insert into public.registrations (game_id, user_id) select game, '00000000-0000-0000-0000-0000000000b1' from t;
select pg_temp.check(pg_temp.n('game_registration_completed') = 1, 'sign-up recorded once');
update public.registrations set status = 'withdrawn', withdrawn_at = now() where user_id = '00000000-0000-0000-0000-0000000000b1';
select pg_temp.check(pg_temp.n('game_registration_cancelled') = 1, 'drop-out recorded');
update public.registrations set status = 'registered', registered_at = now() + interval '1 second', withdrawn_at = null where user_id = '00000000-0000-0000-0000-0000000000b1';
select pg_temp.check(pg_temp.n('game_registration_completed') = 2, 'signing up again is a new sign-up');

-- ---------- history is rebuilt with the same ids: re-running adds nothing
select (public.analytics_backfill() ->> 'added')::int;
select pg_temp.check((public.analytics_backfill() ->> 'added')::int = 0, 'backfill is idempotent');
select pg_temp.check(pg_temp.n('account_created') = 4 and pg_temp.n('game_registration_completed') = 2, 'backfill did not duplicate trigger events');
select pg_temp.check(exists (select 1 from analytics.events where event_name = 'club_created' and source = 'historical'), 'older records filled in as historical');

-- ---------- the app's events: validated, de-duplicated, stripped of anything personal
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
insert into ids values ('e1', gen_random_uuid()::text);
create temp table r1 as select public.analytics_ingest(jsonb_build_array(
  jsonb_build_object('event_id', (select v from ids where k = 'e1'), 'event_name', 'screen_viewed', 'event_ts', now(), 'screen_name', 'live', 'props', jsonb_build_object('email', 'bob@x.test', 'tab', 'net')),
  jsonb_build_object('event_id', (select v from ids where k = 'e1'), 'event_name', 'screen_viewed', 'event_ts', now(), 'screen_name', 'live'),
  jsonb_build_object('event_id', gen_random_uuid(), 'event_name', 'made_up_event', 'event_ts', now()),
  jsonb_build_object('event_id', gen_random_uuid(), 'event_name', 'game_completed', 'event_ts', now()),
  jsonb_build_object('event_id', gen_random_uuid(), 'event_name', 'screen_engagement', 'event_ts', now()),
  jsonb_build_object('event_id', gen_random_uuid(), 'event_name', 'screen_viewed', 'event_ts', now() - interval '30 days'),
  jsonb_build_object('event_id', gen_random_uuid(), 'event_name', 'screen_engagement', 'event_ts', now(), 'screen_name', 'live', 'props', jsonb_build_object('active_ms', 42000)),
  jsonb_build_object('event_id', gen_random_uuid(), 'event_name', 'screen_viewed', 'event_ts', now() - interval '3 hours', 'screen_name', 'home')
), jsonb_build_object('session_id', 's1', 'club_id', (select club from t), 'environment', 'development', 'device_category', 'mobile')) r;
select pg_temp.check((select r ->> 'accepted' from r1) = '3' and (select r ->> 'duplicates' from r1) = '1' and (select r ->> 'rejected' from r1) = '4',
  'good events in, retry counted once, unknown / database-only / missing property / too old refused');
reset role;
select pg_temp.check((select props from analytics.events where event_id = (select v::uuid from ids where k = 'e1')) = '{"tab": "net"}', 'personal property dropped, plain one kept');
select pg_temp.check((select feature_key from analytics.events where event_id = (select v::uuid from ids where k = 'e1')) = 'live_leaderboard', 'screen mapped to its feature');
select pg_temp.check((select user_role from analytics.events where event_id = (select v::uuid from ids where k = 'e1')) = 'member', 'role at the time recorded');
select pg_temp.check((select count(*) from analytics.rejected_events where reason in ('unknown event', 'database-only event sent by app', 'missing required property', 'time out of range')) = 4, 'refusals logged for Data Quality');
select pg_temp.check((select late from analytics.ingest_stats where day = current_date) = 1, 'late (offline) event counted');

-- a club the golfer doesn't belong to is not trusted
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
insert into ids values ('e2', gen_random_uuid()::text);
select public.analytics_ingest(jsonb_build_array(jsonb_build_object('event_id', (select v from ids where k = 'e2'), 'event_name', 'screen_viewed', 'event_ts', now(), 'screen_name', 'season')),
  jsonb_build_object('session_id', 's2', 'club_id', gen_random_uuid()));
reset role;
select pg_temp.check((select club_id from analytics.events where event_id = (select v::uuid from ids where k = 'e2')) is null, 'unknown club id ignored');

-- anyone (signed out) can send, under a browser id
set local role anon;
select pg_temp.as_user(null);
select pg_temp.check((public.analytics_ingest(jsonb_build_array(jsonb_build_object('event_id', gen_random_uuid(), 'event_name', 'login_failed', 'event_ts', now(), 'props', jsonb_build_object('reason', 'wrong_password'))),
  jsonb_build_object('anonymous_id', 'anon-1')) ->> 'accepted') = '1', 'signed-out event accepted');
reset role;

-- ---------- time zones: a Saturday-night event in New York is Saturday, not Sunday (UTC)
select pg_temp.check(analytics.local_day('2027-02-14 03:30:00+00', (select club from t)) = '2027-02-13', 'club time zone decides the day');
select pg_temp.check(analytics.local_day('2027-03-14 06:30:00+00', (select club from t)) = '2027-03-14' and analytics.local_day('2027-03-14 04:30:00+00', (select club from t)) = '2027-03-13', 'daylight-saving change handled');

-- ---------- summaries and headline numbers
select analytics.refresh(true);
select pg_temp.check((select count(*) from analytics.daily_user where day = current_date and meaningful_events > 0) >= 2, 'daily summary built');
select pg_temp.check((select active_ms from analytics.daily_user where day = current_date and user_key = analytics.key_of('00000000-0000-0000-0000-0000000000b1') and club_key = (select club from t)) = 42000, 'active time from engagement, not elapsed time');
select pg_temp.check((analytics.refresh(false) ->> 'skipped')::boolean, 'a second refresh within 10 minutes is skipped');

-- internal users drop out of reports
insert into analytics.internal_users (user_key) values (analytics.key_of('00000000-0000-0000-0000-0000000000b2'));
select analytics.refresh(true);
select pg_temp.check(not exists (select 1 from analytics.daily_user where user_key = analytics.key_of('00000000-0000-0000-0000-0000000000b2')), 'internal user excluded');

-- the demo never counts
update public.clubs set is_demo = true where id = (select club from t);
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
insert into ids values ('e3', gen_random_uuid()::text);
select public.analytics_ingest(jsonb_build_array(jsonb_build_object('event_id', (select v from ids where k = 'e3'), 'event_name', 'screen_viewed', 'event_ts', now(), 'screen_name', 'live')), jsonb_build_object('club_id', (select club from t)));
reset role;
select pg_temp.check((select is_demo from analytics.events where event_id = (select v::uuid from ids where k = 'e3')), 'demo club events flagged');
update public.clubs set is_demo = false where id = (select club from t);

-- ---------- only the platform owner sees analytics
create temp table feature_n as select count(*) n from analytics.features;
grant select on feature_n to authenticated;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
select pg_temp.expect_fail($q$select public.analytics_overview(current_date - 6, current_date)$q$, 'club admin opens platform analytics');
select pg_temp.expect_fail($q$select public.analytics_user_search('bob')$q$, 'club admin searches golfers');
select pg_temp.expect_fail($q$select count(*) from analytics.events$q$, 'reading the analytics tables directly');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.check((public.analytics_overview(current_date - 6, current_date)) ? 'kpis', 'owner sees the overview');
select pg_temp.check(jsonb_array_length(public.analytics_features(current_date - 6, current_date)) = (select n from feature_n), 'feature report lists every feature');
select pg_temp.check((select (x ->> 'users')::int >= 1 and (x ->> 'eligible')::int >= 1 from jsonb_array_elements(public.analytics_features(current_date - 6, current_date)) x where x ->> 'key' = 'live_leaderboard'), 'leaderboard usage counted against eligible members');
select pg_temp.check(public.analytics_funnels(current_date - 30, current_date + 30) ? 'game_ops', 'funnels run');
select pg_temp.check(public.analytics_retention('first_activity', 'week', current_date - 30, current_date) ? 'cohorts', 'retention runs');
select pg_temp.check(public.analytics_health(current_date - 6, current_date) ? 'summary', 'health runs');
select pg_temp.check(jsonb_array_length(public.analytics_clubs(current_date - 27, current_date)) >= 1, 'club comparison runs');
select pg_temp.check(public.analytics_quality(current_date - 6, current_date) ? 'reconciliation', 'data quality runs');
insert into ids select 'bob_key', analytics_user_key from (select x ->> 'user_key' analytics_user_key from jsonb_array_elements(public.analytics_user_search('bob')) x) z;
select pg_temp.check((public.analytics_user_detail((select v::uuid from ids where k = 'bob_key')) ->> 'name') = 'Bob Brown', 'owner can look up a golfer');
reset role;
select pg_temp.check((select count(*) from analytics.access_log where action in ('search', 'view')) = 2, 'every look is logged');

-- ---------- machine interface: read-only token, propose-only token, decisions stay with the owner
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
insert into ids select 'read', public.analytics_create_token('weekly routine', '{analytics:read}');
insert into ids select 'prop', public.analytics_create_token('agent', '{recommendations:propose}');
set local role anon;
select pg_temp.as_user(null);
select pg_temp.check((public.analytics_api((select v from ids where k = 'read'), 'weekly_report')) ? 'kpis', 'read token gets the weekly report');
select pg_temp.check(jsonb_array_length(public.analytics_api((select v from ids where k = 'read'), 'definitions') -> 'metrics') >= 10, 'definitions are machine-readable');
select pg_temp.expect_fail($q$select public.analytics_api('mga_wrong', 'weekly_report')$q$, 'wrong token');
select pg_temp.expect_fail($q$select public.analytics_api((select v from ids where k = 'read'), 'propose_recommendation', '{"title":"x"}')$q$, 'read token proposing');
select pg_temp.expect_fail($q$select public.analytics_api((select v from ids where k = 'prop'), 'weekly_report')$q$, 'propose token reading');
insert into ids select 'rec', public.analytics_api((select v from ids where k = 'prop'), 'propose_recommendation',
  '{"title":"Shorten sign-up","problem":"Many stop at handicaps","success_metric":"first_game_activation","guardrail_metrics":["error_rate"]}') ->> 'id';
select pg_temp.expect_fail($q$select public.analytics_recommendation_decide((select v::uuid from ids where k = 'rec'), 'approved', 'yes')$q$, 'signed-out caller approves');
reset role;
select pg_temp.check((select status from analytics.recommendations where id = (select v::uuid from ids where k = 'rec')) = 'proposed', 'agent proposals wait for the owner');
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.analytics_recommendation_decide((select v::uuid from ids where k = 'rec'), 'deferred', 'After the season', '{"branch":"feat/short-signup"}');
reset role;
select pg_temp.check((select status = 'deferred' and decision_reason = 'After the season' and branch = 'feat/short-signup' from analytics.recommendations where id = (select v::uuid from ids where k = 'rec')), 'owner decision, reason and branch recorded');
select pg_temp.check((select count(*) from analytics.recommendation_history where recommendation_id = (select v::uuid from ids where k = 'rec')) = 2, 'decision history kept');
select pg_temp.check(not exists (select 1 from analytics.api_tokens where token_hash like 'mga_%'), 'tokens stored only as hashes');
select pg_temp.check(exists (select 1 from analytics.metric_snapshots where metric_key = 'active_users'), 'weekly snapshots kept');

-- ---------- analytics never blocks the app
select analytics.emit(null, null, null);
select pg_temp.check(exists (select 1 from analytics.rejected_events where reason = 'database emitter failed'), 'a broken emit is logged, not raised');

-- ---------- forgetting a golfer
create temp table fk as select analytics.key_of('00000000-0000-0000-0000-0000000000b1') k;
select pg_temp.check(public.analytics_forget_user('00000000-0000-0000-0000-0000000000b1') > 0, 'forgetting deletes their events');
select pg_temp.check(not exists (select 1 from analytics.events e, fk where e.user_key = fk.k) and not exists (select 1 from analytics.daily_user d, fk where d.user_key = fk.k), 'nothing left under their key');
select pg_temp.check( not exists (select 1 from analytics.user_keys where user_id = '00000000-0000-0000-0000-0000000000b1'), 'golfer forgotten');
select 'ALL ANALYTICS TESTS PASSED';
rollback;
