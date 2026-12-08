-- Push targets (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','admin@x.test','{"first_name":"Ada","last_name":"Admin"}'),
 ('00000000-0000-0000-0000-0000000000b1','g1@x.test','{"first_name":"Gus","last_name":"One"}'),
 ('00000000-0000-0000-0000-0000000000b2','g2@x.test','{"first_name":"Gil","last_name":"Two"}'),
 ('00000000-0000-0000-0000-0000000000c3','c3@x.test','{"first_name":"Cy","last_name":"Out"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a1';  -- club admin
select public.ensure_upcoming_games();
create temp table t_g as select id from public.games where not is_demo and series_id = (select id from public.game_series where name = 'Sunday Game') order by game_date limit 1;
grant select on t_g to authenticated;
insert into public.registrations (game_id, user_id) select id, u from t_g, unnest(array['00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b2']::uuid[]) u;
create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not cond then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
set local role authenticated;

-- devices
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1'); select public.save_push_subscription('https://push.test/g1', 'k1', 'a1');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2'); select public.save_push_subscription('https://push.test/g2', 'k2', 'a2');
select pg_temp.check((select count(*) from public.push_subscriptions) = 1, 'golfers see only their own devices');

-- g1 offers g2 a bet: g2 is notified, g1 is not
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
create temp table t_b as select public.propose_bet((select id from t_g), '00000000-0000-0000-0000-0000000000b2', 'net', 500, 500, 500, 0) as id;
grant select on t_b to authenticated;
select pg_temp.check((select array_agg(endpoint) from public.push_targets('bet', (select id from t_b))) = array['https://push.test/g2'], 'bet offer notifies the opponent only');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
select pg_temp.check(not exists (select 1 from public.push_targets('bet', (select id from t_b))), 'outsider gets no targets');
-- g2 turns bet alerts off
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
update public.profiles set notify_prefs = '{"bets": false}' where id = '00000000-0000-0000-0000-0000000000b2';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.check(not exists (select 1 from public.push_targets('bet', (select id from t_b))), 'alerts switched off are respected');
-- g2 accepts: g1 notified
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2'); select public.respond_bet((select id from t_b), 'accept');
select pg_temp.check((select array_agg(endpoint) from public.push_targets('bet', (select id from t_b))) = array['https://push.test/g1'], 'accept notifies the proposer');

-- payments: only a manager, only when marked
select pg_temp.check(not exists (select 1 from public.push_targets('entry_paid', (select id from t_g), '00000000-0000-0000-0000-0000000000b1')), 'golfer cannot trigger payment alerts');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.check(not exists (select 1 from public.push_targets('entry_paid', (select id from t_g), '00000000-0000-0000-0000-0000000000b1')), 'no alert before the mark exists');
select public.set_entry_paid((select id from t_g), '00000000-0000-0000-0000-0000000000b1', true);
select pg_temp.check((select array_agg(endpoint) from public.push_targets('entry_paid', (select id from t_g), '00000000-0000-0000-0000-0000000000b1')) = array['https://push.test/g1'], 'entry paid notifies that golfer');

-- new member alerts: only about yourself, to admins
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1'); select public.save_push_subscription('https://push.test/admin', 'ka', 'aa');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
select pg_temp.check((select array_agg(endpoint) from public.push_targets('new_member', '00000000-0000-0000-0000-0000000000c3')) = array['https://push.test/admin'], 'new member alert goes to admins');
select pg_temp.check(not exists (select 1 from public.push_targets('new_member', '00000000-0000-0000-0000-0000000000b1')), 'cannot announce someone else');
select pg_temp.check(public.mark_profile_complete() and not public.mark_profile_complete(), 'profile set-up alert fires once');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1'); select public.delete_push_subscription('https://push.test/admin');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');

-- a gone device is removed
select public.delete_push_subscription('https://push.test/g1');
reset role;
select pg_temp.check((select count(*) from public.push_subscriptions) = 1, 'gone device removed');
rollback;
