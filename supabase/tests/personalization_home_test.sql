-- Adaptive homepage (local only): rollout switches, a golfer's own choices, decision log, isolation and the dashboard.
\set ON_ERROR_STOP 1
begin;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end; raise exception 'FAIL: % was allowed', label; end $$;
create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;

insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-00000000e0a0','own@x.test','{"first_name":"Olly","last_name":"Owner"}'),
 ('00000000-0000-0000-0000-00000000e0a1','g1@x.test','{"first_name":"Gil","last_name":"One"}'),
 ('00000000-0000-0000-0000-00000000e0a2','g2@x.test','{"first_name":"Gus","last_name":"Two"}');
insert into public.platform_owners (user_id) values ('00000000-0000-0000-0000-00000000e0a0');
insert into public.clubs (id, slug, name, time_zone, settings) values ('0000000c-0000-4000-8000-0000000000e1', 'ph-test', 'PH Test', 'America/Phoenix', '{}');
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-00000000e0b1','phb@x.test','{"first_name":"Pam","last_name":"Other","club":"ph-test"}');
create temp table ids as select (select id from public.clubs where slug = 'scotland-run') sr, '0000000c-0000-4000-8000-0000000000e1'::uuid ph,
  '00000000-0000-0000-0000-00000000e0a0'::uuid own, '00000000-0000-0000-0000-00000000e0a1'::uuid g1,
  '00000000-0000-0000-0000-00000000e0a2'::uuid g2, '00000000-0000-0000-0000-00000000e0b1'::uuid b1;
grant select on ids to authenticated;

-- the homepage components and configuration ship with the migration
select pg_temp.check((select count(*) from personalization.registry) = 15, 'fifteen homepage components are registered');
select pg_temp.check((select array_agg(feature_key order by default_priority desc) from personalization.registry where not personalized_only)
  = '{complete_profile,bet_offer,sign_card,game_day_live,test_game,alerts_prompt,next_game,my_upcoming,bets_tile}', 'default order reproduces today''s homepage');
select pg_temp.check((select bool_and(wagering) from personalization.registry where feature_key in ('bet_offer', 'bets_tile'))
  and not exists (select 1 from personalization.registry where wagering and feature_key not in ('bet_offer', 'bets_tile')), 'only bet components are marked wagering');
select pg_temp.check((select count(*) from personalization.config_versions where status = 'published') = 1
  and (select (select sum(value::int) from jsonb_each_text(config -> 'weights')) from personalization.config_versions where status = 'published') = 100, 'published config v1: weights sum to 100');

set local role authenticated;

-- off by default for everyone
select pg_temp.as_user((select g1::text from ids));
select pg_temp.check((public.personalization_state((select sr from ids)) ->> 'enabled')::boolean = false
  and public.personalization_state((select sr from ids)) ->> 'reason' = 'off', 'off platform-wide by default');
select pg_temp.expect_fail($q$select public.personalization_admin('{"app_enabled": true}')$q$, 'a golfer switching personalization on');
select pg_temp.expect_fail($q$select public.analytics_personalization(current_date - 6, current_date)$q$, 'a golfer opening the personalization dashboard');
select pg_temp.check((public.personalization_state((select ph from ids)) ->> 'enabled')::boolean = false, 'nothing for a club the golfer isn''t in');

-- the owner switches it on, then for one golfer
select pg_temp.as_user((select own::text from ids));
select public.personalization_admin('{"app_enabled": true}');
select pg_temp.as_user((select g1::text from ids));
select pg_temp.check(public.personalization_state((select sr from ids)) ->> 'reason' = 'club_off', 'app on, but no club or golfer in the rollout yet');
select pg_temp.as_user((select own::text from ids));
select pg_temp.check((public.personalization_admin(jsonb_build_object('user', (select g1 from ids), 'enabled', true)) -> 'users' -> 0 ->> 'enabled')::boolean, 'owner adds one golfer to the rollout');
select pg_temp.as_user((select g1::text from ids));
select pg_temp.check((public.personalization_state((select sr from ids)) ->> 'enabled')::boolean, 'that golfer gets the personalized homepage');
select pg_temp.check(jsonb_array_length(public.personalization_state((select sr from ids)) -> 'registry') = 15, 'state carries the registry');
select pg_temp.check((public.personalization_state((select sr from ids)) -> 'config' ->> 'version')::int = 1, 'state carries the published config');
select pg_temp.as_user((select g2::text from ids));
select pg_temp.check(public.personalization_state((select sr from ids)) ->> 'reason' = 'club_off', 'another golfer at the same club still has the standard homepage');

-- a golfer's own choices
select pg_temp.as_user((select g1::text from ids));
select pg_temp.check(public.personalization_save((select sr from ids), 'pin', 'my_stats', 'true') -> 'pinned' = '["my_stats"]', 'pin a card');
select pg_temp.check(public.personalization_save((select sr from ids), 'pin', 'bets_tile', 'true') -> 'pinned' = '["my_stats", "bets_tile"]', 'pin the bets tile (the only way it shows when personalized)');
select pg_temp.expect_fail($q$select public.personalization_save((select sr from ids), 'pin', 'sign_card', 'true')$q$, 'pinning an obligation (it''s always first anyway)');
select pg_temp.expect_fail($q$select public.personalization_save((select sr from ids), 'hide', 'sign_card', null)$q$, 'hiding a card to sign');
select pg_temp.expect_fail($q$select public.personalization_save((select sr from ids), 'hide', 'next_game', null)$q$, 'hiding the next game');
select pg_temp.expect_fail($q$select public.personalization_save((select sr from ids), 'pin', 'nonsense', 'true')$q$, 'an unknown card');
select pg_temp.check(public.personalization_save((select sr from ids), 'hide', 'my_stats', null) -> 'dismissed' ? 'my_stats', 'hide a card');
select pg_temp.check(not (public.personalization_state((select sr from ids)) -> 'prefs' -> 'pinned') ? 'my_stats', 'hiding a pinned card unpins it');
select pg_temp.check(not (public.personalization_save((select sr from ids), 'show', 'my_stats') -> 'dismissed' ? 'my_stats'), 'show it again');
select pg_temp.check(public.personalization_save((select sr from ids), 'order', null, '["season_standings", "sign_card", "my_upcoming", "bogus"]') -> 'manual_order'
  = '["season_standings", "my_upcoming"]', 'manual order keeps only reorderable cards');
select pg_temp.check(public.personalization_save((select sr from ids), 'seen_intro') -> 'dismissed' ? '_intro', 'the one-time intro note is remembered');
select pg_temp.check((public.personalization_save((select sr from ids), 'enabled', null, 'false') ->> 'enabled')::boolean = false, 'turn personalization off');
select pg_temp.check(public.personalization_state((select sr from ids)) ->> 'reason' = 'user_off'
  and (public.personalization_state((select sr from ids)) ->> 'available')::boolean, 'off for this golfer, and the screen can still offer to turn it back on');
select public.personalization_save((select sr from ids), 'enabled', null, 'true');
select pg_temp.expect_fail($q$select public.personalization_save((select ph from ids), 'pin', 'my_stats', 'true')$q$, 'saving choices at a club the golfer isn''t in');

-- decision log: written for the signed-in golfer only, reused as the last order
select public.personalization_log_decision((select sr from ids), jsonb_build_object('decision_id', '11111111-1111-4111-8111-111111111111',
  'signature', 'sig-a', 'order', '["sign_card", "next_game"]'::jsonb, 'config_version', 1, 'latency_ms', 4, 'selected', '[]'::jsonb));
select public.personalization_log_decision((select sr from ids), jsonb_build_object('decision_id', '33333333-3333-4333-8333-333333333333',
  'signature', 'sig-a', 'order', 'not a list', 'config_version', 'x', 'latency_ms', 4, 'selected', 5));
reset role;
select pg_temp.check((select context -> 'order' = '[]' and config_version is null from personalization.decisions where decision_id = '33333333-3333-4333-8333-333333333333'),
  'a malformed decision is stored safely rather than failing');
set local role authenticated;
select pg_temp.as_user((select g1::text from ids));
select pg_temp.check(public.personalization_state((select sr from ids)) -> 'last' ->> 'signature' = 'sig-a', 'the last decision comes back for reuse');
select pg_temp.as_user((select g2::text from ids));
select pg_temp.check(public.personalization_state((select sr from ids)) -> 'last' is null or jsonb_typeof(public.personalization_state((select sr from ids)) -> 'last') = 'null', 'another golfer never sees it');
select pg_temp.as_user((select b1::text from ids));
select pg_temp.expect_fail($q$select public.personalization_log_decision((select sr from ids), '{"decision_id": "22222222-2222-4222-8222-222222222222"}')$q$, 'logging a decision at a club the golfer isn''t in');

-- reset: choices cleared, personalization stays on, the next homepage starts fresh
select pg_temp.as_user((select g1::text from ids));
select public.personalization_reset((select sr from ids));
select pg_temp.check(public.personalization_state((select sr from ids)) -> 'prefs' -> 'pinned' = '[]'
  and public.personalization_state((select sr from ids)) -> 'prefs' -> 'manual_order' = '[]'
  and (public.personalization_state((select sr from ids)) ->> 'enabled')::boolean, 'reset clears choices and stays on');
select pg_temp.check(jsonb_typeof(public.personalization_state((select sr from ids)) -> 'last') = 'null', 'reset retires the last order');

-- club rollout
select pg_temp.as_user((select own::text from ids));
select public.personalization_admin(jsonb_build_object('club', (select sr from ids), 'enabled', true));
select pg_temp.as_user((select g2::text from ids));
select pg_temp.check((public.personalization_state((select sr from ids)) ->> 'enabled')::boolean, 'turning on the club reaches every member');
select pg_temp.as_user((select b1::text from ids));
select pg_temp.check(public.personalization_state((select ph from ids)) ->> 'reason' = 'club_off', 'the other club is untouched');

reset role;
-- measurement: each choice recorded once, with no names or amounts
select pg_temp.check((select count(*) from analytics.events where event_name = 'personalization_feature_pinned') = 2, 'pins recorded');
select pg_temp.check((select count(*) from analytics.events where event_name = 'personalization_recommendation_dismissed') = 1, 'hide recorded');
select pg_temp.check((select count(*) from analytics.events where event_name = 'personalization_disabled') = 2, 'off and back on recorded');
select pg_temp.check((select count(*) from analytics.events where event_name = 'personalization_reset') = 1, 'reset recorded');
select pg_temp.check((select count(*) from analytics.events where event_name = 'personalization_decision_generated' and props ->> 'decision_id' = '11111111-1111-4111-8111-111111111111') = 1, 'decision recorded with its id');
select pg_temp.check(not exists (select 1 from analytics.events where event_name like 'personalization\_%'
  and props::text ~* '(first_name|last_name|email|Gil|Gus|cents)'), 'no names, emails or amounts in personalization events');
select pg_temp.check((select count(*) from public.audit_log where table_name like 'personalization.%') = 3, 'every rollout change is in the audit log');

-- the owner's dashboard
set local role authenticated;
select pg_temp.as_user((select own::text from ids));
select pg_temp.check((public.analytics_personalization(current_date - 6, current_date) -> 'summary' ->> 'decisions')::int >= 0, 'owner opens the personalization dashboard');
reset role;

-- the boundary holds for the new functions too
select pg_temp.check(not exists (
  select 1 from pg_proc p where (p.proname like 'personalization\_%' or p.proname = 'analytics_personalization')
     and p.prosrc ~* '(insert into|update|delete from)\s+public\.(games|scores|hole_scores|scorecards|handicap_snapshots|bets|exchange_\w+|payouts|ledger\w*|club_members|platform_owners|rule_sets|registrations|groups)\M'),
  'no personalization function writes to game, score, bet, payout or membership tables');

rollback;
