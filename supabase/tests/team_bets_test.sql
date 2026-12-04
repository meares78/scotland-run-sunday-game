-- 2v2 better-ball bets (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','admin@x.test','{"first_name":"Ada","last_name":"Admin"}'),
 ('00000000-0000-0000-0000-0000000000b1','g1@x.test','{"first_name":"Gus","last_name":"One"}'),
 ('00000000-0000-0000-0000-0000000000b2','g2@x.test','{"first_name":"Gil","last_name":"Two"}'),
 ('00000000-0000-0000-0000-0000000000b3','g3@x.test','{"first_name":"Gim","last_name":"Three"}'),
 ('00000000-0000-0000-0000-0000000000b4','g4@x.test','{"first_name":"Gob","last_name":"Four"}'),
 ('00000000-0000-0000-0000-0000000000c5','c5@x.test','{"first_name":"Cy","last_name":"Out"}');
create temp table t_sun as select id from public.games where not is_demo
  and series_id = (select id from public.game_series where name = 'Sunday Game') order by game_date limit 1;
insert into public.registrations (game_id, user_id) select id, u from t_sun,
  unnest(array['00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b2',
               '00000000-0000-0000-0000-0000000000b3','00000000-0000-0000-0000-0000000000b4']::uuid[]) u;
grant select on t_sun to authenticated;
create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end;
  raise exception 'FAIL: % was allowed', label;
end $$;

set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.expect_fail($q$select public.propose_team_bet((select id from t_sun), '00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b3', 'net', 500, 500, 500, 100)$q$, 'same golfer twice');
select pg_temp.expect_fail($q$select public.propose_team_bet((select id from t_sun), '00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000c5', 'net', 500, 500, 500, 100)$q$, 'opponent not in the game');
-- a 1v1 between b1 and b3 can live alongside a 2v2
select public.propose_bet((select id from t_sun), '00000000-0000-0000-0000-0000000000b3', 'gross', 100, 100, 100, 0);
create temp table t_bet as select public.propose_team_bet((select id from t_sun), '00000000-0000-0000-0000-0000000000b2',
  '00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000b4', 'net', 500, 500, 1000, 100) as id;
grant select on t_bet to authenticated;
select pg_temp.expect_fail($q$select public.propose_team_bet((select id from t_sun), '00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b4', '00000000-0000-0000-0000-0000000000b3', 'gross', 100, 100, 100, 0)$q$, 'second bet between the same two teams');
select pg_temp.expect_fail($q$select public.respond_bet((select id from t_bet), 'accept')$q$, 'proposer accepts own offer');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c5');
select pg_temp.expect_fail($q$select public.respond_bet((select id from t_bet), 'accept')$q$, 'outsider accepts');

-- partner and one opponent accept: still offered
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2'); select public.respond_bet((select id from t_bet), 'accept');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3'); select public.respond_bet((select id from t_bet), 'accept');
select pg_temp.expect_fail($q$select public.respond_bet((select id from t_bet), 'accept')$q$, 'accept twice');
do $$ begin
  if (select status from public.bets where id = (select id from t_bet)) <> 'offered' then raise exception 'FAIL: accepted too early'; end if;
  if (select waiting_on from public.bets where id = (select id from t_bet)) <> array['00000000-0000-0000-0000-0000000000b4']::uuid[] then raise exception 'FAIL: waiting_on'; end if;
  raise notice 'PASS: waits for everyone';
end $$;
-- last opponent counters: everyone else must accept again
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b4');
select public.respond_bet((select id from t_bet), 'counter', 'gross', 1000, 1000, 1000, 0);
do $$ begin
  if (select cardinality(waiting_on) from public.bets where id = (select id from t_bet)) <> 3 then raise exception 'FAIL: counter reset'; end if;
  if (select kind from public.bets where id = (select id from t_bet)) <> 'gross' then raise exception 'FAIL: counter terms'; end if;
  raise notice 'PASS: counter resets approvals';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1'); select public.respond_bet((select id from t_bet), 'accept');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2'); select public.respond_bet((select id from t_bet), 'accept');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3'); select public.respond_bet((select id from t_bet), 'accept');
do $$ begin
  if (select status from public.bets where id = (select id from t_bet)) <> 'accepted' then raise exception 'FAIL: not accepted'; end if;
  raise notice 'PASS: accepted once all four agree';
end $$;
select pg_temp.expect_fail($q$select public.respond_bet((select id from t_bet), 'cancel')$q$, 'player cancels accepted team bet');

-- decline by any one kills a new offer
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
create temp table t_bet2 as select public.propose_team_bet((select id from t_sun), '00000000-0000-0000-0000-0000000000b1',
  '00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b4', 'gross', 100, 100, 100, 0) as id;
do $$ begin raise notice 'PASS: the same four can bet again in a different pairing'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b4'); select public.respond_bet((select id from t_bet2), 'decline');
do $$ begin
  if (select status from public.bets where id = (select id from t_bet2)) <> 'declined' then raise exception 'FAIL: decline'; end if;
  raise notice 'PASS: one decline ends the offer';
end $$;
rollback;
