-- Hole options (two greens on a hole): course draft, per-game choice, strokes (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','admin@x.test','{"first_name":"Ada","last_name":"Admin"}'),
 ('00000000-0000-0000-0000-0000000000a2','golfer@x.test','{"first_name":"Gus","last_name":"Golfer"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a1';
select public.ensure_upcoming_games();
create temp table t as select c.id as course, v.id as v1 from public.courses c join public.course_versions v on v.course_id = c.id and v.is_current;
create temp table past as select id from public.games where state = 'registration_open' order by game_date limit 1;
update public.games set state = 'finalized', finalized_at = now() where id = (select id from past);
grant select on t, past to authenticated;
create function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end; raise exception 'FAIL: % was allowed', label; end $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;

select pg_temp.check(private.stroke_allocation(20, array[8,4,12,18,2,14,10,6,16,11,13,3,9,15,17,7,1,5]::smallint[]) = array[1,1,1,1,2,1,1,1,1,1,1,1,1,1,1,1,2,1]::smallint[], 'strokes for a 20 (2 on SI 1-2)');
select pg_temp.check(private.stroke_allocation(-2, array[8,4,12,18,2,14,10,6,16,11,13,3,9,15,17,7,1,5]::smallint[]) = array[0,0,0,-1,0,0,0,0,0,0,0,0,0,0,-1,0,0,0]::smallint[], 'plus 2 gives back on SI 17-18');

set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
create temp table d as select public.start_course_draft((select course from t)) as v2;
create temp table p as select jsonb_build_object(
  'holes', (select jsonb_agg(jsonb_build_object('hole', hole_number, 'par', par, 'si_men', stroke_index_men) order by hole_number) from public.holes where course_version_id = (select v2 from d)),
  'tees', (select jsonb_agg(jsonb_build_object('name', ts.name, 'gender', ts.gender, 'rating', ts.course_rating, 'slope', ts.slope, 'verified', ts.verified,
             'yards', coalesce((select jsonb_agg(y.yards order by y.hole_number) from public.tee_hole_yardages y where y.tee_set_id = ts.id), '[]')) order by ts.sort_order)
           from public.tee_sets ts where ts.course_version_id = (select v2 from d))) as j;
create temp table opt as select '[{"key":"hole-2-green","name":"Hole 2 green","default":"right","choices":[
   {"key":"right","name":"Right green","si":{"2":6,"8":4},"yards":{"2":-30}},
   {"key":"left","name":"Left green","si":{},"yards":{}}]}]'::jsonb as o;
select pg_temp.expect_fail($q$select public.save_course_draft((select v2 from d), (select j from p) || jsonb_build_object('hole_options', jsonb_set((select o from opt), '{0,choices,0,si}', '{"2":6}')))$q$, 'a choice that leaves stroke index 6 twice');
select pg_temp.expect_fail($q$select public.save_course_draft((select v2 from d), (select j from p) || jsonb_build_object('hole_options', jsonb_set((select o from opt), '{0,default}', '"middle"')))$q$, 'default that is not a choice');
select pg_temp.expect_fail($q$select public.save_course_draft((select v2 from d), (select j from p) || jsonb_build_object('hole_options', (select o from opt) || jsonb_set((select o from opt), '{0,key}', '"again"')))$q$, 'two options changing the same holes');
select public.save_course_draft((select v2 from d), (select j from p) || jsonb_build_object('hole_options', (select o from opt)));
select pg_temp.check((select hole_options from public.course_versions where id = (select v2 from d)) = (select o from opt), 'option saved on the draft');
select public.publish_course_draft((select v2 from d));
create temp table d3 as select public.start_course_draft((select course from t)) as v3;
select pg_temp.check((select v3 from d3) <> (select v2 from d) and (select hole_options from public.course_versions where id = (select v3 from d3)) = (select o from opt), 'the next draft carries the option');
select public.discard_course_draft((select v3 from d3));

create temp table g as select id from public.games where course_version_id = (select v2 from d) and state = 'registration_open' order by game_date limit 1;
grant select on g to authenticated;
select pg_temp.check((select array_agg(stroke_index order by hole_number) from public.game_holes(array[(select id from g)]))[2:8] = array[6,12,18,2,14,10,4]::smallint[], 'new games default to the right green: hole 2 is 6, hole 8 is 4');
select pg_temp.check((select array_agg(stroke_index order by hole_number) from public.game_holes(array[(select id from past)]))[2:8] = array[4,12,18,2,14,10,6]::smallint[], 'a played game keeps the left green numbers');
reset role;
select pg_temp.check((select yards_change from private.apply_hole_choices((select v2 from d), '{}') where hole_number = 2) = -30, 'right green is 30 yards shorter');

-- a golfer with handicaps set, then the organizer switches to the left green
insert into public.registrations (game_id, user_id) select id, '00000000-0000-0000-0000-0000000000a2' from g;
insert into public.handicap_snapshots (game_id, user_id, handicap_index, tee_set_id, course_handicap, playing_handicap, allowance_pct, strokes)
select (select id from g), '00000000-0000-0000-0000-0000000000a2', 3.4, ts.id, 4, 4, 100, private.stroke_allocation(4, (select array_agg(stroke_index order by hole_number) from public.game_holes(array[(select id from g)])))
  from public.tee_sets ts where ts.course_version_id = (select v2 from d) and ts.name = 'White' and ts.gender = 'M';
set local role authenticated;
select pg_temp.check((select strokes[2] = 0 and strokes[8] = 1 from public.handicap_snapshots where game_id = (select id from g)), 'a 4 gets a stroke on 8 (SI 4), not on 2');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
select pg_temp.expect_fail($q$select public.set_game_hole_choice((select id from g), 'hole-2-green', 'left')$q$, 'golfer changes the green');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_fail($q$select public.set_game_hole_choice((select id from g), 'hole-2-green', 'middle')$q$, 'a choice that does not exist');
select pg_temp.expect_fail($q$select public.set_game_hole_choice((select id from past), 'hole-2-green', 'left')$q$, 'changing a played game');
select public.set_game_hole_choice((select id from g), 'hole-2-green', 'left');
select pg_temp.check((select array_agg(stroke_index order by hole_number) from public.game_holes(array[(select id from g)]))[2:8] = array[4,12,18,2,14,10,6]::smallint[], 'left green picked: hole 2 is 4, hole 8 is 6');
select pg_temp.check((select strokes[2] = 1 and strokes[8] = 0 from public.handicap_snapshots where game_id = (select id from g)), 'the golfer''s stroke moved from 8 to 2');
select public.set_game_hole_choice((select id from g), 'hole-2-green', 'right');
select pg_temp.check((select strokes[2] = 0 and strokes[8] = 1 from public.handicap_snapshots where game_id = (select id from g)), 'and back again');
select 'ALL HOLE OPTION TESTS PASSED';
rollback;
