-- Game-day tests: test-game reset and finalization. Run after rls_test.sql's setup style (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','admin@x.test','{"first_name":"Ada","last_name":"Admin"}'),
 ('00000000-0000-0000-0000-0000000000b1','g1@x.test','{"first_name":"Gus","last_name":"One"}'),
 ('00000000-0000-0000-0000-0000000000b2','g2@x.test','{"first_name":"Gil","last_name":"Two"}'),
 ('00000000-0000-0000-0000-0000000000c3','c3@x.test','{"first_name":"Cy","last_name":"Out"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a1';  -- club admin
select public.ensure_upcoming_games();
insert into public.registrations (game_id, user_id)
select id, u from (select id from public.games where not is_demo and series_id = (select id from public.game_series where name = 'Sunday Game') order by game_date limit 1) g,
  unnest(array['00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b2']::uuid[]) u;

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

-- 0. once the first game is finished, the test game copies the NEXT game's sign-ups
reset role;
update public.games set state = 'finalized' where id = (select id from public.games where not is_demo and series_id = (select id from public.game_series where name = 'Sunday Game') order by game_date limit 1);
insert into public.registrations (game_id, user_id)
  select id, '00000000-0000-0000-0000-0000000000c3' from public.games where not is_demo and series_id = (select id from public.game_series where name = 'Sunday Game') order by game_date offset 1 limit 1;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
set local role authenticated;
do $$ declare g uuid := public.reset_demo_game(); begin
  if exists (select 1 from public.registrations where game_id = g and user_id = '00000000-0000-0000-0000-0000000000b1') then raise exception 'FAIL: copied a finished game'; end if;
  if not exists (select 1 from public.registrations where game_id = g and user_id = '00000000-0000-0000-0000-0000000000c3') then raise exception 'FAIL: did not copy next game'; end if;
  raise notice 'PASS: test game copies the next unplayed game';
end $$;
reset role;
update public.games set state = 'registration_open' where not is_demo;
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

-- picking up: X is saved as 0 and measured; below 0 is refused
select pg_temp.check((select (public.save_hole_score(c.id, 2::smallint, 0::smallint, 0, gen_random_uuid())) ->> 'status' = 'applied'
  from public.scorecards c where c.game_id = (select id from t_demo) and c.user_id = '00000000-0000-0000-0000-0000000000b2'), 'X saved for a hole');
select pg_temp.check(exists (select 1 from public.hole_scores h join public.scorecards c on c.id = h.scorecard_id
  where c.game_id = (select id from t_demo) and c.user_id = '00000000-0000-0000-0000-0000000000b2' and h.hole_number = 2 and h.gross = 0), 'X stored as 0');
reset role;
select pg_temp.check(exists (select 1 from analytics.events where event_name = 'score_picked_up' and props ->> 'hole' = '2' and (props - 'hole' - 'subject_key') = '{}'), 'X measured, hole only (no names)');
set local role authenticated;
select pg_temp.expect_fail($q$select public.save_hole_score(c.id, 3::smallint, (-1)::smallint, 0, gen_random_uuid()) from public.scorecards c where c.game_id = (select id from t_demo) and c.user_id = '00000000-0000-0000-0000-0000000000b2'$q$, 'negative score');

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

-- 5. sign-off: scores are private until you sign; signatures required to finalize
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_fail($q$select public.finalize_game((select id from t_demo), '{}'::jsonb, 'h', 'v1')$q$, 'finalize before signatures');
-- the scorekeeper can't forge a signature with a direct update
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.expect_fail($q$update public.scorecards set signed_at = now() where game_id = (select id from t_demo)$q$, 'scorekeeper forges signature');
-- b1 can't sign someone else's card
select pg_temp.expect_fail($q$select public.sign_scorecard((select id from public.scorecards where game_id = (select id from t_demo) and user_id = '00000000-0000-0000-0000-0000000000b2'))$q$, 'golfer signs another card');
-- b2 flags a problem: card goes back to in progress with the note
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select public.dispute_scorecard((select id from public.scorecards where game_id = (select id from t_demo) and user_id = '00000000-0000-0000-0000-0000000000b2'), 'hole 1 was a 5');
do $$ begin
  if (select status::text || coalesce(dispute_note, '') from public.scorecards where game_id = (select id from t_demo) and user_id = '00000000-0000-0000-0000-0000000000b2') <> 'in_progresshole 1 was a 5'
  then raise exception 'FAIL: dispute'; end if;
  raise notice 'PASS: golfer flagged a problem, card reopened';
end $$;
-- keeper fixes and resubmits; b2 signs
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select public.save_hole_score(c.id, 1::smallint, 5::smallint, 1, gen_random_uuid())
  from public.scorecards c where c.game_id = (select id from t_demo) and c.user_id = '00000000-0000-0000-0000-0000000000b2';
update public.scorecards set status = 'submitted', submitted_at = now() where game_id = (select id from t_demo) and status = 'in_progress';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select public.sign_scorecard((select id from public.scorecards where game_id = (select id from t_demo) and user_id = '00000000-0000-0000-0000-0000000000b2'));
-- privacy: a3 (not in the game) can't see scores; b2 (signed) can
do $$ begin
  if (select count(*) from public.hole_scores) = 0 then raise exception 'FAIL: signed golfer sees no scores'; end if;
  raise notice 'PASS: signed golfer sees scores';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
do $$ begin
  if (select count(*) from public.hole_scores) <> 0 then raise exception 'FAIL: outsider sees live scores'; end if;
  raise notice 'PASS: unsigned outsider sees no live scores';
end $$;
-- the club's live leaderboard switch opens every card during the round
reset role;
update public.clubs set settings = jsonb_set(settings, '{features,live_scoring}', 'true') where id = (select club_id from public.games where id = (select id from t_demo));
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c3');
do $$ begin
  if (select count(*) from public.hole_scores) = 0 then raise exception 'FAIL: live leaderboard on, but outsider sees no scores'; end if;
  raise notice 'PASS: live leaderboard on: everyone sees every group';
end $$;
reset role;
update public.clubs set settings = jsonb_set(settings, '{features,live_scoring}', 'false') where id = (select club_id from public.games where id = (select id from t_demo));
set local role authenticated;
-- organizer edits a signed card -> signature cleared; organizer signs for golfers
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.save_hole_score(c.id, 1::smallint, 6::smallint, 2, gen_random_uuid())
  from public.scorecards c where c.game_id = (select id from t_demo) and c.user_id = '00000000-0000-0000-0000-0000000000b2';
do $$ begin
  if (select signed_at from public.scorecards where game_id = (select id from t_demo) and user_id = '00000000-0000-0000-0000-0000000000b2') is not null
  then raise exception 'FAIL: signature kept after change'; end if;
  raise notice 'PASS: score change cleared the signature';
end $$;
select public.sign_scorecard(id) from public.scorecards where game_id = (select id from t_demo);

-- 6. organizer finalizes; game locks; second finalize refused
select public.finalize_game((select id from t_demo), '{"ok":true}'::jsonb, 'h', 'v1');
do $$ begin
  if (select state from public.games where id = (select id from t_demo)) <> 'finalized' then raise exception 'FAIL: not finalized'; end if;
  if (select count(*) from public.result_runs where game_id = (select id from t_demo) and official) <> 1 then raise exception 'FAIL: result run'; end if;
  raise notice 'PASS: finalized with one official result';
end $$;
select pg_temp.expect_fail($q$select public.finalize_game((select id from t_demo), '{}'::jsonb, 'h', 'v1')$q$, 'finalize twice');

-- 7. reset wipes the finished test game and starts again
create temp table t_demo2 as select public.reset_demo_game() as id;
do $$ begin
  if exists (select 1 from public.games where id = (select id from t_demo)) then raise exception 'FAIL: old demo kept'; end if;
  if (select count(*) from public.games where is_demo) <> 1 then raise exception 'FAIL: demo count'; end if;
  if (select count(*) from public.games where not is_demo) < 32 then raise exception 'FAIL: real games touched'; end if;
  raise notice 'PASS: reset replaced the test game, real games untouched';
end $$;
rollback;
