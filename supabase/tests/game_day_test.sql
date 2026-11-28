-- Game-day tests: test-game reset and finalization. Run after rls_test.sql's setup style (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','admin@x.test','{"first_name":"Ada","last_name":"Admin"}'),
 ('00000000-0000-0000-0000-0000000000b1','g1@x.test','{"first_name":"Gus","last_name":"One"}'),
 ('00000000-0000-0000-0000-0000000000b2','g2@x.test','{"first_name":"Gil","last_name":"Two"}');
insert into public.app_admins values ('00000000-0000-0000-0000-0000000000a1');
select public.ensure_upcoming_games();
insert into public.registrations (game_id, user_id)
select id, u from (select id from public.games where not is_demo order by game_date limit 1) g,
  unnest(array['00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b2']::uuid[]) u;

create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end;
  raise exception 'FAIL: % was allowed', label;
end $$;
set local role authenticated;

-- 1. a golfer cannot reset the test game
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.expect_fail('select public.reset_demo_game()', 'golfer resets test game');

-- 2. admin resets: a demo game with the 2 sign-ups + the admin, admin organizes
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
create temp table t_demo as select public.reset_demo_game() as id;
do $$ begin
  if (select count(*) from public.registrations where game_id = (select id from t_demo)) <> 3 then raise exception 'FAIL: demo sign-ups'; end if;
  if not exists (select 1 from public.organizer_assignments where game_id = (select id from t_demo) and active) then raise exception 'FAIL: demo organizer'; end if;
  if (select extract(dow from game_date) from public.games where id = (select id from t_demo)) <> 0 then raise exception 'FAIL: demo not on a Sunday'; end if;
  raise notice 'PASS: test game created';
end $$;

-- 3. play it: field, group, keeper, card, a score
insert into public.participants (game_id, user_id)
  select (select id from t_demo), user_id from public.registrations where game_id = (select id from t_demo);
insert into public.groups (game_id, name, published) select id, 'Group 1', true from t_demo;
insert into public.group_members (group_id, game_id, user_id)
  select g.id, g.game_id, p.user_id from public.groups g join public.participants p on p.game_id = g.game_id where g.game_id = (select id from t_demo);
insert into public.scorekeeper_assignments (group_id, user_id)
  select id, '00000000-0000-0000-0000-0000000000b1' from public.groups where game_id = (select id from t_demo);
insert into public.scorecards (game_id, user_id, group_id)
  select gm.game_id, gm.user_id, gm.group_id from public.group_members gm where gm.game_id = (select id from t_demo);
select public.save_hole_score(c.id, 1::smallint, 4::smallint, 0, gen_random_uuid())
  from public.scorecards c where c.game_id = (select id from t_demo) and c.user_id = '00000000-0000-0000-0000-0000000000b2';

-- 4. finalize refused while cards are open; refused for a golfer
select pg_temp.expect_fail($q$select public.finalize_game((select id from t_demo), '{}'::jsonb, 'h', 'v1')$q$, 'finalize with open cards');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
update public.scorecards set status = 'submitted', submitted_at = now(), submitted_by = '00000000-0000-0000-0000-0000000000b1'
 where game_id = (select id from t_demo);
do $$ begin
  if exists (select 1 from public.scorecards where game_id = (select id from t_demo) and status <> 'submitted') then raise exception 'FAIL: scorekeeper submit'; end if;
  raise notice 'PASS: scorekeeper submitted cards';
end $$;
select pg_temp.expect_fail($q$select public.finalize_game((select id from t_demo), '{}'::jsonb, 'h', 'v1')$q$, 'golfer finalizes');

-- 5. organizer finalizes; game locks; second finalize refused
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.finalize_game((select id from t_demo), '{"ok":true}'::jsonb, 'h', 'v1');
do $$ begin
  if (select state from public.games where id = (select id from t_demo)) <> 'finalized' then raise exception 'FAIL: not finalized'; end if;
  if (select count(*) from public.result_runs where game_id = (select id from t_demo) and official) <> 1 then raise exception 'FAIL: result run'; end if;
  raise notice 'PASS: finalized with one official result';
end $$;
select pg_temp.expect_fail($q$select public.finalize_game((select id from t_demo), '{}'::jsonb, 'h', 'v1')$q$, 'finalize twice');

-- 6. reset wipes the finished test game and starts again
create temp table t_demo2 as select public.reset_demo_game() as id;
do $$ begin
  if exists (select 1 from public.games where id = (select id from t_demo)) then raise exception 'FAIL: old demo kept'; end if;
  if (select count(*) from public.games where is_demo) <> 1 then raise exception 'FAIL: demo count'; end if;
  if (select count(*) from public.games where not is_demo) < 8 then raise exception 'FAIL: real games touched'; end if;
  raise notice 'PASS: reset replaced the test game, real games untouched';
end $$;
rollback;
