-- Playing, not in the game (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000e1','in1@x.test','{"first_name":"Ian","last_name":"Ingame"}'),
 ('00000000-0000-0000-0000-0000000000e2','out1@x.test','{"first_name":"Otto","last_name":"Outside"}'),
 ('00000000-0000-0000-0000-0000000000e3','out2@x.test','{"first_name":"Olga","last_name":"Outside"}'),
 ('00000000-0000-0000-0000-0000000000e4','in2@x.test','{"first_name":"Ivy","last_name":"Ingame"}');
update public.profiles set handicap_index = 10.4 where id in ('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000e3');
select public.ensure_upcoming_games();
create temp table t_g as select g.id, g.club_id, g.course_version_id from public.games g
  where not g.is_demo and g.format = 'sunday_game' and g.game_date > current_date + 1
    and g.club_id = (select club_id from public.club_members where user_id = '00000000-0000-0000-0000-0000000000e2' limit 1)
  order by g.game_date limit 1;
create temp table t_tee as select id from public.tee_sets where course_version_id = (select course_version_id from t_g) order by sort_order limit 1;
grant select on t_g, t_tee to authenticated;
create function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end; raise exception 'FAIL: % was allowed', label; end $$;
create temp table t_ids (k text primary key, id uuid);
grant all on t_ids to authenticated;
insert into public.registrations (game_id, user_id) select (select id from t_g), u::uuid from unnest(array['00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000e4']) u;

set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
select pg_temp.expect_fail($q$select public.join_side_round((select id from t_g), (select id from t_tee))$q$, 'joining while the club has it off');
reset role;
update public.clubs set settings = jsonb_set(settings, '{features,side_rounds}', 'true') where id = (select club_id from t_g);
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
select pg_temp.expect_fail($q$select public.propose_bet((select id from t_g), '00000000-0000-0000-0000-0000000000e1', 'net', 500, 500, 500, 0, null, false)$q$, 'betting before saying you''re playing');
select public.join_side_round((select id from t_g), (select id from t_tee));
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3');
select public.join_side_round((select id from t_g), (select id from t_tee));
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select pg_temp.expect_fail($q$select public.join_side_round((select id from t_g), (select id from t_tee))$q$, 'joining outside when already in the game');
reset role;
-- strokes match the organizer's sums: CH = HI*slope/113 + (CR - par), rounded half up
select pg_temp.check((select r.course_handicap = floor((2 * (104 * t.slope + 113 * (round(t.course_rating * 10) - 10 * t.par)) + 1130) / 2260.0)
  and array_length(r.strokes, 1) = 18 from public.side_rounds r join public.tee_sets t on t.id = r.tee_set_id where r.user_id = '00000000-0000-0000-0000-0000000000e2'), 'handicap from index and tee');
select pg_temp.check(not exists (select 1 from public.registrations where game_id = (select id from t_g) and user_id = '00000000-0000-0000-0000-0000000000e2')
  and not exists (select 1 from public.participants where game_id = (select id from t_g) and user_id = '00000000-0000-0000-0000-0000000000e2'), 'not in the field');
select pg_temp.check(exists (select 1 from analytics.events where event_name = 'side_round_joined'), 'joining measured');

-- bets: outside v game, outside v outside, 2v2 mixed, Vegas mixed
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2');
insert into t_ids select 'b1', public.propose_bet((select id from t_g), '00000000-0000-0000-0000-0000000000e1', 'net', 500, 500, 500, 100, null, false);
insert into t_ids select 'b2', public.propose_bet((select id from t_g), '00000000-0000-0000-0000-0000000000e3', 'gross', 500, 500, 500, 0, null, false);
insert into t_ids select 'b3', public.propose_team_bet((select id from t_g), '00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000e4', 'net', 500, 500, 500, 0, null);
select pg_temp.expect_fail($q$select public.leave_side_round((select id from t_g))$q$, 'leaving with bets on the day');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select public.respond_bet((select id from t_ids where k = 'b1'), 'accept');
reset role;
select pg_temp.check((select count(*) from analytics.events where event_name = 'side_round_bet') = 3, 'bets with outside golfers measured');
select pg_temp.check(exists (select 1 from public.golfer_stroke_indexes(array[(select id from t_g)]) where user_id = '00000000-0000-0000-0000-0000000000e2'), 'stroke order for an outside golfer');

-- their own card: X allowed, someone else's card not; first score closes their bets
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3');
select public.save_side_score((select id from t_g), 1, 4);
select public.save_side_score((select id from t_g), 2, 0);
select pg_temp.expect_fail($q$select public.save_side_score((select id from t_g), 3, 25)$q$, 'a score over 20');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
select pg_temp.expect_fail($q$select public.save_side_score((select id from t_g), 1, 4)$q$, 'scoring an outside card when you''re in the game');
select pg_temp.check(private.bet_closed((select id from t_g), '00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-0000000000e2'), 'an outside score closes betting for that golfer');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3');
select pg_temp.expect_fail($q$select public.join_side_round((select id from t_g), (select id from t_tee))$q$, 'changing tee after starting');
select pg_temp.check((select count(*) from public.side_hole_scores) = 2, 'members can read outside cards');
reset role;

-- joining the game ends an unstarted outside round
update public.side_rounds set status = 'playing' where user_id = '00000000-0000-0000-0000-0000000000e2';
insert into public.registrations (game_id, user_id) values ((select id from t_g), '00000000-0000-0000-0000-0000000000e2');
select pg_temp.check((select status from public.side_rounds where user_id = '00000000-0000-0000-0000-0000000000e2') = 'left', 'signing up for the game ends the outside round');
select pg_temp.check(private.is_playing((select id from t_g), '00000000-0000-0000-0000-0000000000e2'), 'still playing (now in the game)');
\echo ALL SIDE ROUND TESTS PASSED
rollback;
