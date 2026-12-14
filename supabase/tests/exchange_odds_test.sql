-- The exchange's own odds: 75% handicap, 25% recent form (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','admin@x.test','{"first_name":"Ada","last_name":"Admin"}'),
 ('00000000-0000-0000-0000-0000000000d1','q1@x.test','{"first_name":"Hot","last_name":"Form"}'),
 ('00000000-0000-0000-0000-0000000000d2','q2@x.test','{"first_name":"New","last_name":"Guy"}'),
 ('00000000-0000-0000-0000-0000000000d3','q3@x.test','{"first_name":"Low","last_name":"Cap"}'),
 ('00000000-0000-0000-0000-0000000000d4','q4@x.test','{"first_name":"High","last_name":"Cap"}'),
 ('00000000-0000-0000-0000-0000000000e1','x1@x.test','{"first_name":"Xan","last_name":"One"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a1';
update public.profiles set handicap_index = 10 where id in ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000d2');
update public.profiles set handicap_index = 4 where id = '00000000-0000-0000-0000-0000000000d3';
update public.profiles set handicap_index = 18 where id = '00000000-0000-0000-0000-0000000000d4';
select public.ensure_upcoming_games();
create temp table t_g as select id, club_id from public.games where not is_demo and format = 'sunday_game' and game_date > current_date + 1 order by game_date limit 1;
grant select on t_g to authenticated;
insert into public.registrations (game_id, user_id) select id, u from t_g,
  unnest(array['00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-0000000000d2','00000000-0000-0000-0000-0000000000d3','00000000-0000-0000-0000-0000000000d4']::uuid[]) u;

-- past rounds: Hot Form has 5 finished rounds scoring 6 strokes better than the club's usual; New Guy has 2
create function pg_temp.round(u uuid, n int, over float8) returns void language plpgsql as $$
declare g public.games; t public.tee_sets; gr uuid; c uuid; total int; i int;
begin
  set local session_replication_role = replica;
  select * into g from public.games where not is_demo and format = 'sunday_game' and game_date > current_date + 1
    and id not in (select id from t_g) order by game_date limit 1;
  update public.games set game_date = current_date - 7 * (n + 1), state = 'finalized' where id = g.id;
  select * into t from public.tee_sets where course_version_id = g.course_version_id order by sort_order limit 1;
  insert into public.groups (game_id, name, club_id) values (g.id, 'G', g.club_id) on conflict do nothing;
  select id into gr from public.groups where game_id = g.id limit 1;
  insert into public.scorecards (game_id, user_id, group_id, status, club_id) values (g.id, u, gr, 'submitted', g.club_id) returning id into c;
  insert into public.handicap_snapshots (game_id, user_id, tee_set_id, handicap_index, course_handicap, playing_handicap, strokes, club_id)
    values (g.id, u, t.id, 10, 11, 11, array_fill(0::smallint, array[18]), g.club_id);
  total := round((over + 10) * t.slope / 113 + t.course_rating);
  for i in 1..18 loop
    insert into public.hole_scores (scorecard_id, hole_number, gross, last_mutation_id, club_id)
    values (c, i, total / 18 + case when i <= total % 18 then 1 else 0 end, gen_random_uuid(), g.club_id);
  end loop;
  set local session_replication_role = origin;
end $$;
select pg_temp.round('00000000-0000-0000-0000-0000000000d1', i, -3.0) from generate_series(0, 4) i;
select pg_temp.round('00000000-0000-0000-0000-0000000000d2', i, 3.0) from generate_series(5, 6) i;

create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end;
  raise exception 'FAIL: % was allowed', label;
end $$;
create temp table t_ids (k text primary key, id uuid);
grant all on t_ids to authenticated;
create function pg_temp.id(k text) returns uuid language sql as $$ select id from t_ids where t_ids.k = $1 $$;
create function pg_temp.odds(k text, side text, m text default 'overall') returns int language sql as $$
  select (public.exchange_line(pg_temp.id(k)) -> 'markets' -> m ->> side)::int $$;
create function pg_temp.p(k text) returns float8 language sql as $$
  select (public.exchange_line(pg_temp.id(k)) -> 'markets' -> 'overall' ->> 'p_a')::float8 $$;
set local role authenticated;

-- bets: equal handicaps gross (form decides), low vs high gross, low vs high net, better ball
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
insert into t_ids select 'form', public.propose_bet((select id from t_g), '00000000-0000-0000-0000-0000000000d2', 'gross', 500, 500, 500, 0);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
insert into t_ids select 'gap', public.propose_bet((select id from t_g), '00000000-0000-0000-0000-0000000000d4', 'gross', 500, 500, 500, 0);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2');
insert into t_ids select 'team', public.propose_team_bet((select id from t_g), '00000000-0000-0000-0000-0000000000d4', '00000000-0000-0000-0000-0000000000d3', '00000000-0000-0000-0000-0000000000d1', 'gross', 500, 500, 500, 0);
select public.respond_bet(pg_temp.id('form'), 'accept');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d4'); select public.respond_bet(pg_temp.id('gap'), 'accept'); select public.respond_bet(pg_temp.id('team'), 'accept');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3'); select public.respond_bet(pg_temp.id('team'), 'accept');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1'); select public.respond_bet(pg_temp.id('team'), 'accept');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d3');
insert into t_ids select 'net', public.propose_bet((select id from t_g), '00000000-0000-0000-0000-0000000000d1', 'net', 500, 500, 500, 0);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1'); select public.respond_bet(pg_temp.id('net'), 'accept');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select pg_temp.check((public.exchange_line(pg_temp.id('form')) -> 'golfers' -> 0 ->> 'rounds')::int = 5 and (public.exchange_line(pg_temp.id('form')) -> 'golfers' -> 0 ->> 'uses_form')::boolean, 'form counts the last 5 finished rounds');
select pg_temp.check(not (public.exchange_line(pg_temp.id('form')) -> 'golfers' -> 1 ->> 'uses_form')::boolean, 'under 3 rounds: handicap only');
select pg_temp.check(pg_temp.odds('form', 'a') < 0 and pg_temp.odds('form', 'b') = -pg_temp.odds('form', 'a'), 'same handicap, better recent form: favourite, mirrored fair odds');
select pg_temp.check(pg_temp.odds('gap', 'a') < -500, 'gross 4 vs 18: heavy favourite (beyond the club''s -500 limit)');
select pg_temp.check(abs(pg_temp.p('net') - 0.5) < 0.2 and pg_temp.p('net') < 0.5, 'net match: strokes even it out; only form moves it (the in-form golfer is side b)');
select pg_temp.check(pg_temp.odds('team', 'b') < 0, 'better ball: the 4 + in-form 10 pair is favoured over 10 + 18');
select pg_temp.check(abs(pg_temp.odds('form', 'a', 'front')) < abs(pg_temp.odds('form', 'a')), 'a 9-hole match is closer to even than 18');

-- the 75/25 blend is exact: p = 0.75 * handicap view + 0.25 * form view (handicap view is even here)
reset role;
create temp table t_p as select private.ex_line(pg_temp.id('form')) -> 'markets' -> 'overall' ->> 'p_a' as blend;
update public.exchange_settings set odds_model = odds_model || '{"handicap_weight": 0}' where club_id = (select club_id from t_g);
insert into t_p select private.ex_line(pg_temp.id('form')) -> 'markets' -> 'overall' ->> 'p_a';
update public.exchange_settings set odds_model = odds_model || '{"handicap_weight": 0.75}', enabled = true where club_id = (select club_id from t_g);
select pg_temp.check(abs((select min(blend::float8) from t_p) - (0.75 * 0.5 + 0.25 * (select max(blend::float8) from t_p))) < 0.001, 'blend is 75% handicap + 25% form');

-- offers must use the app's line
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select pg_temp.expect_fail($q$select public.create_exchange_offer(pg_temp.id('form'), 'overall', 'a', 100, 10)$q$, 'offer at odds other than the line');
select pg_temp.expect_fail(format($q$select public.create_exchange_offer(pg_temp.id('gap'), 'overall', 'a', %s, 10)$q$, pg_temp.odds('gap', 'a')), 'match too one-sided for the club''s limits');
insert into t_ids select 'o1', public.create_exchange_offer(pg_temp.id('form'), 'overall', 'b', pg_temp.odds('form', 'b'), 10);
select pg_temp.check((select odds from public.exchange_offers where id = pg_temp.id('o1')) = pg_temp.odds('form', 'b'), 'offer stored at the app''s odds');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_fail($q$select public.exchange_admin_settings('{"odds_model": {"handicap_weight": 2}}')$q$, 'model weight outside 0 to 1');
select pg_temp.check(private.ex_american(0.5) = 100 and private.ex_american(0.6) = -150 and private.ex_american(0.4) = 150, 'fair American odds');
do $$ begin raise notice 'ALL EXCHANGE ODDS TESTS PASSED'; end $$;
rollback;
