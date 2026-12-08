-- Bets, game days, admin profile edits (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','admin@x.test','{"first_name":"Ada","last_name":"Admin"}'),
 ('00000000-0000-0000-0000-0000000000b1','g1@x.test','{"first_name":"Gus","last_name":"One"}'),
 ('00000000-0000-0000-0000-0000000000b2','g2@x.test','{"first_name":"Gil","last_name":"Two"}'),
 ('00000000-0000-0000-0000-0000000000c3','c3@x.test','{"first_name":"Cy","last_name":"Out"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a1';  -- club admin
create temp table t_sun as select id from public.games where not is_demo
  and series_id = (select id from public.game_series where name = 'Sunday Game') order by game_date limit 1;
create temp table t_tue as select id from public.games where not is_demo
  and series_id = (select id from public.game_series where name = 'Tuesday Game') order by game_date limit 1;
insert into public.registrations (game_id, user_id) select id, u from t_sun,
  unnest(array['00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b2']::uuid[]) u;
insert into public.registrations (game_id, user_id) select id, '00000000-0000-0000-0000-0000000000b1' from t_tue;
grant select on t_sun, t_tue to authenticated;

create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end;
  raise exception 'FAIL: % was allowed', label;
end $$;

-- days: a Tuesday game can't be moved to a Wednesday; 4 series with 8 weeks each
select pg_temp.expect_fail($q$update public.games set game_date = game_date + 1 where id = (select id from t_tue)$q$, 'game on the wrong day');
do $$ begin
  if (select count(*) from public.game_series) <> 4 then raise exception 'FAIL: series'; end if;
  if exists (select 1 from public.games g join public.game_series s on s.id = g.series_id where extract(dow from g.game_date) <> s.day_of_week) then raise exception 'FAIL: day mismatch'; end if;
  if (select format from public.games where id = (select id from t_tue)) <> 'day_format' then raise exception 'FAIL: tuesday format'; end if;
  raise notice 'PASS: four weekly series on the right days';
end $$;

set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select public.top_up_games();
do $$ begin raise notice 'PASS: golfers can top up the calendar'; end $$;

-- admin edits someone else's profile; a golfer can't
update public.profiles set first_name = 'Hacked' where id = '00000000-0000-0000-0000-0000000000b2';
do $$ begin
  if (select first_name from public.profiles where id = '00000000-0000-0000-0000-0000000000b2') = 'Hacked' then raise exception 'FAIL: golfer edited someone else'; end if;
  raise notice 'PASS (blocked): golfer can''t edit someone else''s profile';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
update public.profiles set handicap_index = 7.5 where id = '00000000-0000-0000-0000-0000000000b2';
do $$ begin
  if (select handicap_index from public.profiles where id = '00000000-0000-0000-0000-0000000000b2') <> 7.5 then raise exception 'FAIL: admin edit'; end if;
  raise notice 'PASS: admin edited a golfer''s profile';
end $$;

-- bets
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.expect_fail($q$select public.propose_bet((select id from t_sun), '00000000-0000-0000-0000-0000000000b1', 'net', 500, 500, 500, 100)$q$, 'bet yourself');
select pg_temp.expect_fail($q$select public.propose_bet((select id from t_sun), '00000000-0000-0000-0000-0000000000c3', 'net', 500, 500, 500, 100)$q$, 'bet someone not in the game');
select pg_temp.expect_fail($q$select public.propose_bet((select id from t_tue), '00000000-0000-0000-0000-0000000000b2', 'net', 500, 500, 500, 100)$q$, 'bet on a Tuesday-format game');
create temp table t_bet as select public.propose_bet((select id from t_sun), '00000000-0000-0000-0000-0000000000b2', 'net', 500, 500, 1000, 200) as id;
select pg_temp.expect_fail($q$select public.propose_bet((select id from t_sun), '00000000-0000-0000-0000-0000000000b2', 'gross', 100, 100, 100, 0)$q$, 'second bet with same golfer');
select pg_temp.expect_fail($q$select public.respond_bet((select id from t_bet), 'accept')$q$, 'proposer accepts own offer');
select pg_temp.expect_fail($q$insert into public.bets (game_id, proposer_id, opponent_id, kind, front_cents, status) values ((select id from t_sun), '00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000b2', 'net', 100, 'accepted')$q$, 'write a bet directly');
-- opponent counters, proposer accepts
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select public.respond_bet((select id from t_bet), 'counter', 'gross', 1000, 1000, 2000, 500);
select pg_temp.expect_fail($q$select public.respond_bet((select id from t_bet), 'accept')$q$, 'accept your own counter');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select public.respond_bet((select id from t_bet), 'accept');
do $$ declare b public.bets; begin
  select * into b from public.bets where id = (select id from t_bet);
  if b.status <> 'accepted' or b.kind <> 'gross' or b.overall_cents <> 2000 or b.counters <> 1 then raise exception 'FAIL: counter/accept %', b; end if;
  raise notice 'PASS: offer, counter, accept';
end $$;
select pg_temp.expect_fail($q$select public.respond_bet((select id from t_bet), 'cancel')$q$, 'golfer cancels an accepted bet');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
do $$ begin
  if (select count(*) from public.bets) <> 1 then raise exception 'FAIL: bets not visible to others'; end if;
  raise notice 'PASS: everyone can see bets';
end $$;
-- admin can void it
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.respond_bet((select id from t_bet), 'cancel');
-- once a round has started, no new bets
reset role;
insert into public.participants (game_id, user_id) select id, u from t_sun, unnest(array['00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b2']::uuid[]) u;
insert into public.groups (game_id, name, published) select id, 'Group 1', true from t_sun;
insert into public.group_members (group_id, game_id, user_id) select g.id, g.game_id, p.user_id from public.groups g join public.participants p on p.game_id = g.game_id where g.game_id = (select id from t_sun);
insert into public.scorecards (game_id, user_id, group_id) select game_id, user_id, group_id from public.group_members where game_id = (select id from t_sun);
insert into public.hole_scores (scorecard_id, hole_number, gross, last_mutation_id) select id, 1, 4, gen_random_uuid() from public.scorecards where user_id = '00000000-0000-0000-0000-0000000000b2' and game_id = (select id from t_sun);
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.expect_fail($q$select public.propose_bet((select id from t_sun), '00000000-0000-0000-0000-0000000000b2', 'net', 500, 500, 500, 100)$q$, 'bet after the round started');
rollback;
