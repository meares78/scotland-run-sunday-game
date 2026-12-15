-- Leo bets (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000d1','l1@x.test','{"first_name":"Lou","last_name":"One"}'),
 ('00000000-0000-0000-0000-0000000000d2','l2@x.test','{"first_name":"Lee","last_name":"Two"}'),
 ('00000000-0000-0000-0000-0000000000d3','l3@x.test','{"first_name":"Lex","last_name":"Three"}'),
 ('00000000-0000-0000-0000-0000000000d4','l4@x.test','{"first_name":"Lin","last_name":"Four"}');
select public.ensure_upcoming_games();
create temp table t_w as select id, club_id, row_number() over (order by game_date) as n from public.games
  where not is_demo and format = 'sunday_game' and game_date > current_date + 1
    and club_id = (select club_id from public.club_members where user_id = '00000000-0000-0000-0000-0000000000d1' limit 1)
  order by game_date limit 2;
grant select on t_w to authenticated;
create function pg_temp.w(i int) returns uuid language sql as $$ select id from t_w where n = i $$;
create function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end; raise exception 'FAIL: % was allowed', label; end $$;
create temp table t_ids (k text primary key, id uuid);
grant all on t_ids to authenticated;
select pg_temp.check((select (settings -> 'features' ->> 'leo')::boolean = false from public.clubs where id = (select club_id from t_w limit 1)), 'Leo starts switched off');
insert into public.registrations (game_id, user_id) select pg_temp.w(i), u::uuid from generate_series(1, 2) i,
  unnest(array['00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-0000000000d2','00000000-0000-0000-0000-0000000000d3','00000000-0000-0000-0000-0000000000d4']) u;

set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
select pg_temp.expect_fail($q$select public.propose_leo_bet(pg_temp.w(1), '00000000-0000-0000-0000-0000000000d2', 'net', 400, 200, 100)$q$, 'Leo while the club has it off');

reset role;
update public.clubs set settings = jsonb_set(settings, '{features,leo}', 'true') where id = (select club_id from t_w limit 1);
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
select pg_temp.expect_fail($q$select public.propose_leo_bet(pg_temp.w(1), '00000000-0000-0000-0000-0000000000d2', 'net', 0, 200, 100)$q$, 'no amount for the nines');

-- 4/2/1, weekly, countered to 5/2/1, accepted
insert into t_ids select 'b1', public.propose_leo_bet(pg_temp.w(1), '00000000-0000-0000-0000-0000000000d2', 'net', 400, 200, 100, null, null, 'Leo', true);
select pg_temp.check((select front_cents = 400 and back_cents = 400 and overall_cents = 0 and press_cents = 200 and birdie_cents = 100 from public.bets where id = (select id from t_ids where k = 'b1')), '4/2/1 stored as two nines, presses, birdies, no 18');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2');
select pg_temp.expect_fail($q$select public.respond_bet((select id from t_ids where k = 'b1'), 'counter', 'net', 500, 500, 500, 100)$q$, 'a Nassau counter with an 18-hole match');
select public.counter_leo_bet((select id from t_ids where k = 'b1'), 'gross', 500, 200, 100);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
select public.respond_bet((select id from t_ids where k = 'b1'), 'accept');
select pg_temp.check((select status = 'accepted' and kind = 'gross' and front_cents = 500 and press_cents = 200 from public.bets where id = (select id from t_ids where k = 'b1')), 'countered terms accepted');
select pg_temp.check((select press_cents = 200 and front_cents = 500 and overall_cents = 0 from public.standing_bets where source_bet_id = (select id from t_ids where k = 'b1')), 'weekly Leo keeps its press');
reset role;
select private.apply_standing_bets(pg_temp.w(2));
select pg_temp.check((select count(*) from public.bets where game_id = pg_temp.w(2) and status = 'accepted' and press_cents = 200 and overall_cents = 0 and recurring) = 1, 'next week''s copy is a Leo too');
select pg_temp.check((select count(*) from analytics.events where event_name = 'leo_bet_accepted') = 2 and (select count(*) from analytics.events where event_name = 'leo_bet_offered' and props = '{"kind": "net", "team": false, "recurring": true}') = 1, 'offers and agreements measured, without names or amounts');

-- 2v2 Leo
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
select pg_temp.expect_fail($q$select public.propose_leo_bet(pg_temp.w(1), '00000000-0000-0000-0000-0000000000d3', 'net', 400, 200, 100, '00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000d4', null, true)$q$, 'weekly 2v2');
insert into t_ids select 'b2', public.propose_leo_bet(pg_temp.w(1), '00000000-0000-0000-0000-0000000000d3', 'net', 400, 200, 100, '00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000d4');
select pg_temp.check((select format = 'better_ball' and press_cents = 200 and overall_cents = 0 from public.bets where id = (select id from t_ids where k = 'b2')), '2v2 Leo is better ball');

-- not on the exchange
reset role;
select pg_temp.expect_fail($q$insert into public.exchange_offers (bet_id, game_id, market, pick, odds, stake, taker_risk, creator_id) values ((select id from t_ids where k = 'b1'), pg_temp.w(1), 'front', 'a', 100, 10, 10, '00000000-0000-0000-0000-0000000000d3')$q$, 'exchange offer on a Leo');

-- switching it off stops new ones
update public.clubs set settings = jsonb_set(settings, '{features,leo}', 'false') where id = (select club_id from t_w limit 1);
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
select pg_temp.expect_fail($q$select public.propose_leo_bet(pg_temp.w(2), '00000000-0000-0000-0000-0000000000d4', 'net', 400, 200, 100)$q$, 'Leo after the club turns it off');
-- Leo 18: its own switch
reset role;
select pg_temp.check((select (settings -> 'features' ->> 'leo18')::boolean = false from public.clubs where id = (select club_id from t_w limit 1)), 'Leo 18 starts switched off');
update public.clubs set settings = jsonb_set(jsonb_set(settings, '{features,leo18}', 'true'), '{features,leo}', 'false') where id = (select club_id from t_w limit 1);
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
select pg_temp.expect_fail($q$select public.propose_leo_bet(pg_temp.w(1), '00000000-0000-0000-0000-0000000000d4', 'net', 400, 200, 100)$q$, 'a Leo while only Leo 18 is on');
insert into t_ids select 'b3', public.propose_leo_bet(pg_temp.w(1), '00000000-0000-0000-0000-0000000000d4', 'gross', 1000, 500, 100, null, null, null, true, true);
select pg_temp.check((select overall_cents = 1000 and front_cents = 0 and back_cents = 0 and press_cents = 500 from public.bets where id = (select id from t_ids where k = 'b3')), '10/5/1 stored as an 18-hole match plus later matches');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d4');
select public.counter_leo_bet((select id from t_ids where k = 'b3'), 'gross', 2000, 1000, 100);
select pg_temp.check((select overall_cents = 2000 and front_cents = 0 and press_cents = 1000 from public.bets where id = (select id from t_ids where k = 'b3')), 'a counter stays a Leo 18');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
select public.respond_bet((select id from t_ids where k = 'b3'), 'accept');
reset role;
select private.apply_standing_bets(pg_temp.w(2));
select pg_temp.check((select count(*) from public.bets where game_id = pg_temp.w(2) and status = 'accepted' and overall_cents = 2000 and front_cents = 0 and press_cents = 1000) = 1, 'weekly Leo 18 copies as a Leo 18');
select pg_temp.check((select count(*) from analytics.events where event_name = 'leo18_bet_accepted') = 2 and (select count(*) from analytics.events where event_name = 'leo18_bet_offered') = 1, 'Leo 18 measured on its own');
select pg_temp.expect_fail($q$update public.bets set front_cents = 100 where id = (select id from t_ids where k = 'b3')$q$, 'a Leo 18 with nines too');
\echo ALL LEO TESTS PASSED
rollback;
