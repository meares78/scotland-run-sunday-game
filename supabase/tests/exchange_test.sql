-- Simulated betting exchange (local only). Play credits; no money.
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','admin@x.test','{"first_name":"Ada","last_name":"Admin"}'),
 ('00000000-0000-0000-0000-0000000000b1','p1@x.test','{"first_name":"Pat","last_name":"One"}'),
 ('00000000-0000-0000-0000-0000000000b2','p2@x.test','{"first_name":"Pam","last_name":"Two"}'),
 ('00000000-0000-0000-0000-0000000000b3','p3@x.test','{"first_name":"Pip","last_name":"Three"}'),
 ('00000000-0000-0000-0000-0000000000b4','p4@x.test','{"first_name":"Poe","last_name":"Four"}'),
 ('00000000-0000-0000-0000-0000000000c1','x1@x.test','{"first_name":"Xan","last_name":"One"}'),
 ('00000000-0000-0000-0000-0000000000c2','x2@x.test','{"first_name":"Xia","last_name":"Two"}'),
 ('00000000-0000-0000-0000-0000000000c3','x3@x.test','{"first_name":"Xu","last_name":"Three"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a1';  -- club admin
select public.ensure_upcoming_games();
create temp table t_g as select id from public.games where not is_demo and series_id = (select id from public.game_series where name = 'Sunday Game') order by game_date limit 1;
grant select on t_g to authenticated;
insert into public.registrations (game_id, user_id) select id, u from t_g,
  unnest(array['00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b2','00000000-0000-0000-0000-0000000000b3','00000000-0000-0000-0000-0000000000b4']::uuid[]) u;
create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end;
  raise exception 'FAIL: % was allowed', label;
end $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
create temp table t_ids (k text primary key, id uuid);
grant all on t_ids to authenticated;
create function pg_temp.id(k text) returns uuid language sql as $$ select id from t_ids where t_ids.k = $1 $$;
set local role authenticated;

-- underlying bets: 1v1 (p1 vs p2, net), 2v2 better ball (p1&p3 vs p2&p4, gross), another 1v1 (p3 vs p4) that gets called off
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
insert into t_ids select 'single', public.propose_bet((select id from t_g), '00000000-0000-0000-0000-0000000000b2', 'net', 500, 500, 500, 0);
insert into t_ids select 'team', public.propose_team_bet((select id from t_g), '00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b4', 'gross', 500, 500, 500, 0);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
insert into t_ids select 'other', public.propose_bet((select id from t_g), '00000000-0000-0000-0000-0000000000b4', 'gross', 100, 100, 100, 0);
select public.respond_bet(pg_temp.id('team'), 'accept');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2'); select public.respond_bet(pg_temp.id('single'), 'accept'); select public.respond_bet(pg_temp.id('team'), 'accept');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b4'); select public.respond_bet(pg_temp.id('team'), 'accept'); select public.respond_bet(pg_temp.id('other'), 'accept');

-- feature flag
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect_fail($q$select public.create_exchange_offer(pg_temp.id('single'), 'overall', 'a', 150, 60)$q$, 'offer while the exchange is off');
select pg_temp.expect_fail($q$select public.exchange_admin_settings('{"enabled": true}')$q$, 'non-admin turns the exchange on');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.exchange_admin_settings('{"enabled": true}', 'Testing');

-- eligibility and limits
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.expect_fail($q$select public.create_exchange_offer(pg_temp.id('single'), 'overall', 'a', 150, 60)$q$, 'player offers on own match');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
select pg_temp.expect_fail($q$select public.create_exchange_offer(pg_temp.id('team'), 'overall', 'b', 150, 60)$q$, 'teammate offers on own 2v2');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect_fail($q$select public.create_exchange_offer(pg_temp.id('single'), 'front', 'a', 150, 60)$q$, 'market that is switched off');
select pg_temp.expect_fail($q$select public.create_exchange_offer(pg_temp.id('single'), 'overall', 'a', 600, 10)$q$, 'odds outside the limits');
select pg_temp.expect_fail($q$select public.create_exchange_offer(pg_temp.id('single'), 'overall', 'a', 50, 10)$q$, 'odds between -100 and +100');
select pg_temp.expect_fail($q$select public.create_exchange_offer(pg_temp.id('single'), 'overall', 'a', 150, 101)$q$, 'stake over the per-offer limit');
select pg_temp.expect_fail($q$select public.create_exchange_offer(pg_temp.id('single'), 'overall', 'a', 200, 60)$q$, 'taker would risk over the limit');
insert into t_ids select 'o1', public.create_exchange_offer(pg_temp.id('single'), 'overall', 'a', 150, 60);   -- risks 60 to win 90
insert into t_ids select 'o2', public.create_exchange_offer(pg_temp.id('single'), 'overall', 'b', -120, 60);  -- second offer, same match: risks 60 to win 50
select pg_temp.check((select taker_risk from public.exchange_offers where id = pg_temp.id('o1')) = 90 and (select taker_risk from public.exchange_offers where id = pg_temp.id('o2')) = 50, 'odds math stored exactly (+150 -> 90, -120 -> 50)');

-- acceptance
select pg_temp.expect_fail($q$select public.accept_exchange_offer(pg_temp.id('o1'), 150, 60, 90)$q$, 'accept own offer');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select pg_temp.expect_fail($q$select public.accept_exchange_offer(pg_temp.id('o1'), 150, 60, 90)$q$, 'player takes an offer on own match');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select pg_temp.expect_fail($q$select public.accept_exchange_offer(pg_temp.id('o1'), 150, 60, 80)$q$, 'accept with terms that do not match');
select public.accept_exchange_offer(pg_temp.id('o1'), 150, 60, 90);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
select pg_temp.expect_fail($q$select public.accept_exchange_offer(pg_temp.id('o1'), 150, 60, 90)$q$, 'second taker on the same offer');
select public.accept_exchange_offer(pg_temp.id('o2'), -120, 60, 50);

-- terms are frozen, even for the database owner
reset role;
select pg_temp.expect_fail($q$update public.exchange_offers set odds = 300 where id = pg_temp.id('o1')$q$, 'change accepted terms directly');
select pg_temp.expect_fail($q$update public.exchange_offers set taker_id = '00000000-0000-0000-0000-0000000000c3' where id = pg_temp.id('o1')$q$, 'swap the taker');
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect_fail($q$insert into public.exchange_offers (bet_id, game_id, market, pick, odds, stake, taker_risk, creator_id) select pg_temp.id('single'), id, 'overall', 'a', 100, 1, 1, '00000000-0000-0000-0000-0000000000c1' from t_g$q$, 'write offers directly');
select pg_temp.expect_fail($q$insert into public.exchange_ledger (offer_id, user_id, credits, kind, round) values (pg_temp.id('o1'), '00000000-0000-0000-0000-0000000000c1', 1000, 'settlement', 9)$q$, 'mint credits directly');

-- cancel rules
insert into t_ids select 'o3', public.create_exchange_offer(pg_temp.id('team'), 'overall', 'a', 100, 50);
insert into t_ids select 'o4', public.create_exchange_offer(pg_temp.id('team'), 'overall', 'b', 100, 50);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select pg_temp.expect_fail($q$select public.cancel_exchange_offer(pg_temp.id('o3'))$q$, 'someone else cancels my offer');
select pg_temp.expect_fail($q$select public.cancel_exchange_offer(pg_temp.id('o1'))$q$, 'taker cancels an accepted offer');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect_fail($q$select public.cancel_exchange_offer(pg_temp.id('o1'))$q$, 'creator cancels an accepted offer');
select public.cancel_exchange_offer(pg_temp.id('o4'));
select pg_temp.check((select status from public.exchange_offers where id = pg_temp.id('o4')) = 'cancelled', 'creator cancels an open offer');
-- exposure: c1 has 60 + 60 + 50 = 170 at risk; another 100 ok, then over 300 blocked
insert into t_ids select 'o5', public.create_exchange_offer(pg_temp.id('team'), 'overall', 'a', -200, 100);
select pg_temp.expect_fail($q$select public.create_exchange_offer(pg_temp.id('team'), 'overall', 'a', 100, 40)$q$, 'more than 300 credits at risk at once');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
select public.accept_exchange_offer(pg_temp.id('o3'), 100, 50, 50);

-- underlying bet called off -> offers on it are voided
insert into t_ids select 'o6', public.create_exchange_offer(pg_temp.id('other'), 'overall', 'a', 100, 10);
reset role;
update public.bets set status = 'cancelled' where id = pg_temp.id('other');
set local role authenticated;
select count(*) from public.exchange_refresh();
select pg_temp.check((select status from public.exchange_offers where id = pg_temp.id('o6')) = 'voided', 'bet called off voids its offers');

-- lock: earliest of the 7am cutoff and the group tee time
reset role;
insert into public.groups (game_id, name, tee_time, published) select id, 'G1', '06:30', true from t_g;
insert into public.group_members (group_id, game_id, user_id) select g.id, g.game_id, '00000000-0000-0000-0000-0000000000b1' from public.groups g where g.game_id = (select id from t_g);
select pg_temp.check(private.exchange_lock_at(pg_temp.id('single')) = (((select game_date from public.games where id = (select id from t_g)) + time '06:30') at time zone 'America/New_York'), 'lock time uses the earlier tee time');
-- the round starts
update public.games set state = 'in_progress' where id = (select id from t_g);
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select pg_temp.expect_fail($q$select public.create_exchange_offer(pg_temp.id('single'), 'overall', 'a', 100, 10)$q$, 'new offer after the match starts');
select pg_temp.expect_fail($q$select public.accept_exchange_offer(pg_temp.id('o5'), -200, 100, 50)$q$, 'accept after the match starts');
select count(*) from public.exchange_refresh();
select pg_temp.check((select status from public.exchange_offers where id = pg_temp.id('o5')) = 'expired', 'open offer expires at the start');
select pg_temp.check((select status from public.exchange_offers where id = pg_temp.id('o1')) = 'locked', 'accepted offer locks at the start');

-- settlement only from official results, only by the organizer/admin
select pg_temp.expect_fail($q$select public.record_bet_results((select id from t_g), '[]')$q$, 'golfer records results');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_fail($q$select public.record_bet_results((select id from t_g), '[]')$q$, 'record results before they are official');
reset role; update public.games set state = 'finalized' where id = (select id from t_g); set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
-- single: side a wins the 18. team: halved overall
select count(*) from public.record_bet_results((select id from t_g), jsonb_build_array(
  jsonb_build_object('bet_id', pg_temp.id('single'), 'front', 'a', 'back', 'b', 'overall', 'a'),
  jsonb_build_object('bet_id', pg_temp.id('team'), 'front', 'b', 'back', 'a', 'overall', 'push')));
select pg_temp.check((select creator_result from public.exchange_offers where id = pg_temp.id('o1')) = 90 and (select taker_result from public.exchange_offers where id = pg_temp.id('o1')) = -90, 'o1 settles: creator +90, taker -90');
select pg_temp.check((select creator_result from public.exchange_offers where id = pg_temp.id('o2')) = -60 and (select taker_result from public.exchange_offers where id = pg_temp.id('o2')) = 60, 'o2 settles: creator -60, taker +60');
select pg_temp.check((select status from public.exchange_offers where id = pg_temp.id('o3')) = 'voided', 'tie voids the offer');
-- a halved match corrected to a win: the tie-voided offer goes under review, then re-settles
select count(*) from public.record_bet_results((select id from t_g), jsonb_build_array(jsonb_build_object('bet_id', pg_temp.id('team'), 'overall', 'a')));
select pg_temp.check((select status from public.exchange_offers where id = pg_temp.id('o3')) = 'under_review', 'tie corrected to a win -> under review');
select public.exchange_admin_resettle(pg_temp.id('o3'), 'Halved corrected to a win');
select pg_temp.check((select creator_result from public.exchange_offers where id = pg_temp.id('o3')) = 50, 'o3 re-settled: creator +50');
select count(*) from public.record_bet_results((select id from t_g), jsonb_build_array(jsonb_build_object('bet_id', pg_temp.id('team'), 'overall', 'push')));
select public.exchange_admin_resettle(pg_temp.id('o3'), 'Back to halved');
select pg_temp.check((select status from public.exchange_offers where id = pg_temp.id('o3')) = 'voided' and (select coalesce(sum(credits), 0) from public.exchange_ledger where offer_id = pg_temp.id('o3')) = 0, 'back to a tie: voided, credits returned');
select pg_temp.check((select coalesce(sum(credits), 0) from public.exchange_ledger) = 0, 'credits reconcile to zero');
-- processing the same result again changes nothing
reset role; create temp table t_n as select count(*) n from public.exchange_ledger; grant select on t_n to authenticated; set local role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select count(*) from public.record_bet_results((select id from t_g), jsonb_build_array(jsonb_build_object('bet_id', pg_temp.id('single'), 'overall', 'a')));
select pg_temp.check((select count(*) from public.exchange_ledger) = (select n from t_n), 'no duplicate settlement');
-- a corrected result puts settled offers under review; an admin re-settles with a reason
select count(*) from public.record_bet_results((select id from t_g), jsonb_build_array(jsonb_build_object('bet_id', pg_temp.id('single'), 'overall', 'b')));
select pg_temp.check((select status from public.exchange_offers where id = pg_temp.id('o1')) = 'under_review', 'corrected result -> under review');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect_fail($q$select public.exchange_admin_resettle(pg_temp.id('o1'), 'fix')$q$, 'golfer re-settles');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_fail($q$select public.exchange_admin_resettle(pg_temp.id('o1'), '')$q$, 're-settle without a reason');
select public.exchange_admin_resettle(pg_temp.id('o1'), 'Scorecard correction on hole 7');
select pg_temp.check((select creator_result from public.exchange_offers where id = pg_temp.id('o1')) = -60, 'o1 re-settled: creator now -60');
select pg_temp.check((select sum(credits) from public.exchange_ledger where user_id = '00000000-0000-0000-0000-0000000000c1' and offer_id = pg_temp.id('o1')) = -60, 'reversal + new settlement leave creator at -60');
select pg_temp.check((select coalesce(sum(credits), 0) from public.exchange_ledger) = 0, 'credits still reconcile after a correction');
-- incomplete match: pending until an admin voids it with a reason
reset role;
update public.games set state = 'groups_published' where id = (select id from t_g);
delete from public.group_members; delete from public.groups where game_id = (select id from t_g);
update public.exchange_settings set lock_time = '23:59';
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
insert into t_ids select 'o7', public.create_exchange_offer(pg_temp.id('team'), 'overall', 'a', 100, 10);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3'); select public.accept_exchange_offer(pg_temp.id('o7'), 100, 10, 10);
reset role; update public.games set state = 'finalized' where id = (select id from t_g); delete from public.bet_results where bet_id = pg_temp.id('team'); set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select count(*) from public.record_bet_results((select id from t_g), jsonb_build_array(jsonb_build_object('bet_id', pg_temp.id('team'), 'overall', 'void')));
select pg_temp.check((select status from public.exchange_offers where id = pg_temp.id('o7')) = 'pending_result', 'incomplete match -> pending result');
select public.exchange_admin_void(pg_temp.id('o7'), 'Match abandoned for rain');
select pg_temp.check((select status from public.exchange_offers where id = pg_temp.id('o7')) = 'voided', 'admin voids with a reason');
select pg_temp.check((select count(*) from public.exchange_events where reason like 'Voided by an admin: Match abandoned%' and actor = '00000000-0000-0000-0000-0000000000a1') = 1, 'admin action is in the audit trail');
-- feature flag off blocks activity again
select public.exchange_admin_settings('{"enabled": false}', 'Done testing');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select pg_temp.expect_fail($q$select public.create_exchange_offer(pg_temp.id('team'), 'overall', 'a', 100, 10)$q$, 'activity with the flag off');
rollback;
