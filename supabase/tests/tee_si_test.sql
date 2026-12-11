-- Per-tee hole handicaps (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','admin@x.test','{"first_name":"Ada","last_name":"Admin"}'),
 ('00000000-0000-0000-0000-0000000000b1','green@x.test','{"first_name":"Gus","last_name":"Green"}'),
 ('00000000-0000-0000-0000-0000000000b2','white@x.test','{"first_name":"Wes","last_name":"White"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a1';
select public.ensure_upcoming_games();
create temp table t as select c.id as course from public.courses c;
create temp table ids (k text primary key, v uuid);
grant select on t to authenticated; grant all on ids to authenticated;
create function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end; raise exception 'FAIL: % was allowed', label; end $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;

set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
insert into ids select 'v', public.start_course_draft((select course from t));
create temp table p as select jsonb_build_object(
  'holes', (select jsonb_agg(jsonb_build_object('hole', hole_number, 'par', par, 'si_men', stroke_index_men) order by hole_number) from public.holes where course_version_id = (select v from ids where k = 'v')),
  'tees', (select jsonb_agg(jsonb_build_object('name', ts.name, 'gender', ts.gender, 'rating', ts.course_rating, 'slope', ts.slope, 'verified', ts.verified, 'yards', '[]'::jsonb,
           'si', case when ts.name = 'Green' and ts.gender = 'M' then '[3,15,9,5,13,7,17,11,1,4,14,10,6,16,8,18,12,2]'::jsonb else '[]'::jsonb end) order by ts.sort_order)
           from public.tee_sets ts where ts.course_version_id = (select v from ids where k = 'v'))) as j;
select pg_temp.expect_fail($q$select public.save_course_draft((select v from ids where k = 'v'), jsonb_set((select j from p), '{tees,0,si}', '[1,2,3]'))$q$, 'a tee row with 3 holes');
select pg_temp.expect_fail($q$select public.save_course_draft((select v from ids where k = 'v'), jsonb_set((select j from p), '{tees,0,si}', '[1,1,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18]'))$q$, 'a tee row with 1 twice');
select public.save_course_draft((select v from ids where k = 'v'), (select j from p));
select public.publish_course_draft((select v from ids where k = 'v'));
select pg_temp.check((select count(*) from public.tee_hole_stroke_indexes) = 18, 'Green has its own row');
insert into ids select 'v2', public.start_course_draft((select course from t));
select pg_temp.check((select count(*) from public.tee_hole_stroke_indexes ts join public.tee_sets s on s.id = ts.tee_set_id where s.course_version_id = (select v from ids where k = 'v2')) = 18, 'the next draft copies it');
select public.discard_course_draft((select v from ids where k = 'v2'));
reset role;

-- a game on the new version: Gus on Green (own row), Wes on White (course row)
create temp table g as select id from public.games where course_version_id = (select v from ids where k = 'v') and state = 'registration_open' order by game_date limit 1;
grant select on g to authenticated;
insert into public.registrations (game_id, user_id) select id, u from g, unnest(array['00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b2']::uuid[]) u;
insert into public.handicap_snapshots (game_id, user_id, handicap_index, tee_set_id, course_handicap, playing_handicap, allowance_pct, strokes)
select (select id from g), '00000000-0000-0000-0000-0000000000b1', 4, id, 4, 4, 100, array_fill(0, array[18]) from public.tee_sets where course_version_id = (select v from ids where k = 'v') and name = 'Green' and gender = 'M';
insert into public.handicap_snapshots (game_id, user_id, handicap_index, tee_set_id, course_handicap, playing_handicap, allowance_pct, strokes)
select (select id from g), '00000000-0000-0000-0000-0000000000b2', 4, id, 4, 4, 100, array_fill(0, array[18]) from public.tee_sets where course_version_id = (select v from ids where k = 'v') and name = 'White' and gender = 'M';
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.check((select stroke_indexes from public.golfer_stroke_indexes(array[(select id from g)]) where user_id = '00000000-0000-0000-0000-0000000000b1')
  = '{3,15,9,5,13,7,17,11,1,4,14,10,6,16,8,18,12,2}'::smallint[], 'Green golfer plays to the Green row');
select pg_temp.check((select stroke_indexes from public.golfer_stroke_indexes(array[(select id from g)]) where user_id = '00000000-0000-0000-0000-0000000000b2')
  = (select array_agg(stroke_index_men order by hole_number) from public.holes where course_version_id = (select v from ids where k = 'v')), 'White golfer plays to the course row');
reset role;
select pg_temp.check(private.stroke_allocation(4, '{3,15,9,5,13,7,17,11,1,4,14,10,6,16,8,18,12,2}'::smallint[]) = '{1,0,0,0,0,0,0,0,1,1,0,0,0,0,0,0,0,1}'::smallint[], 'a 4 on Green gets strokes on holes 1, 9, 10, 18');
select 'ALL TEE HANDICAP TESTS PASSED';
rollback;
