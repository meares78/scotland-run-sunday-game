-- Vegas bets (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','admin@x.test','{"first_name":"Ada","last_name":"Admin"}'),
 ('00000000-0000-0000-0000-0000000000b1','g1@x.test','{"first_name":"Gus","last_name":"One"}'),
 ('00000000-0000-0000-0000-0000000000b2','g2@x.test','{"first_name":"Gil","last_name":"Two"}'),
 ('00000000-0000-0000-0000-0000000000b3','g3@x.test','{"first_name":"Gim","last_name":"Three"}'),
 ('00000000-0000-0000-0000-0000000000b4','g4@x.test','{"first_name":"Gob","last_name":"Four"}'),
 ('00000000-0000-0000-0000-0000000000c5','c5@x.test','{"first_name":"Cy","last_name":"Out"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a1';  -- club admin
create temp table t_g as select id from public.games where not is_demo
  and series_id = (select id from public.game_series where name = 'Sunday Game') order by game_date limit 1;
insert into public.registrations (game_id, user_id) select id, u from t_g,
  unnest(array['00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b2',
               '00000000-0000-0000-0000-0000000000b3','00000000-0000-0000-0000-0000000000b4']::uuid[]) u;
grant select on t_g to authenticated;
create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end;
  raise exception 'FAIL: % was allowed', label;
end $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
set local role authenticated;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.expect_fail($q$select public.propose_vegas_bet((select id from t_g), '00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000b4', 0)$q$, 'no amount per point');
select pg_temp.expect_fail($q$select public.propose_vegas_bet((select id from t_g), '00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000c5', 25)$q$, 'opponent not in the game');
create temp table t_v as select public.propose_vegas_bet((select id from t_g), '00000000-0000-0000-0000-0000000000b2',
  '00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000b4', 25, 'Vegas, quarter a point') as id;
grant select on t_v to authenticated;
select pg_temp.check((select kind = 'gross' and point_cents = 25 and format = 'vegas' and cardinality(waiting_on) = 3 from public.bets where id = (select id from t_v)), 'Vegas offer: gross, 25 cents a point, waits on three');
-- a Nassau better ball between the same teams can live alongside it; a second Vegas can't
select public.propose_team_bet((select id from t_g), '00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000b4', 'net', 500, 500, 500, 0);
select pg_temp.expect_fail($q$select public.propose_vegas_bet((select id from t_g), '00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b4', '00000000-0000-0000-0000-0000000000b3', 50)$q$, 'second Vegas between the same teams');
-- partner accepts; an opponent counters with 50 cents a point; everyone else accepts again
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2'); select public.respond_bet((select id from t_v), 'accept');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3'); select public.respond_bet(p_bet => (select id from t_v), p_action => 'counter', p_point => 50);
select pg_temp.check((select point_cents = 50 and cardinality(waiting_on) = 3 from public.bets where id = (select id from t_v)), 'Vegas counter: 50 cents a point, everyone accepts again');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1'); select public.respond_bet((select id from t_v), 'accept');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2'); select public.respond_bet((select id from t_v), 'accept');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b4'); select public.respond_bet((select id from t_v), 'accept');
select pg_temp.check((select status = 'accepted' from public.bets where id = (select id from t_v)), 'Vegas on once all four accept');
-- the exchange doesn't take Vegas bets
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1'); select public.exchange_admin_settings('{"enabled": true}');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c5');
select pg_temp.expect_fail($q$select public.create_exchange_offer((select id from t_v), 'front', 'a', 100, 10)$q$, 'front-nine market on a Vegas bet');
select public.create_exchange_offer((select id from t_v), 'overall', 'a', 100, 10);
select pg_temp.check(true, 'Vegas winner offer on a Vegas bet');
reset role; update public.exchange_settings set markets = markets || '{"vegas": false}'; set local role authenticated;
select pg_temp.expect_fail($q$select public.create_exchange_offer((select id from t_v), 'overall', 'b', 100, 10)$q$, 'Vegas market switched off');
-- a direct Vegas row that isn't gross is refused
reset role;
select pg_temp.expect_fail($q$update public.bets set kind = 'net' where id = (select id from t_v)$q$, 'net Vegas');
rollback;
