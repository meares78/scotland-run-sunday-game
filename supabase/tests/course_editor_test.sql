-- Course editor: drafts, checks, publishing (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','admin@x.test','{"first_name":"Ada","last_name":"Admin"}'),
 ('00000000-0000-0000-0000-0000000000a2','golfer@x.test','{"first_name":"Gus","last_name":"Golfer"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a1';
select public.ensure_upcoming_games();
create temp table t as select c.id as course, v.id as v1, c.club_id as club from public.courses c join public.course_versions v on v.course_id = c.id and v.is_current;
-- one upcoming Sunday has handicaps locked in already: it must stay on its version
create temp table g_locked as select g.id from public.games g join public.game_series s on s.id = g.series_id
  where s.short_name = 'Sunday' and g.game_date >= current_date order by g.game_date limit 1;
insert into public.registrations (game_id, user_id) select id, '00000000-0000-0000-0000-0000000000a2' from g_locked;
insert into public.handicap_snapshots (game_id, user_id, handicap_index, tee_set_id, course_handicap, playing_handicap, allowance_pct, strokes)
select (select id from g_locked), '00000000-0000-0000-0000-0000000000a2', 10, ts.id, 11, 11, 100, array_fill(0, array[18])
  from public.tee_sets ts where ts.course_version_id = (select v1 from t) and ts.name = 'White' and ts.gender = 'M';
grant select on t, g_locked to authenticated;

create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end;
  raise exception 'FAIL: % was allowed', label;
end $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;

select pg_temp.check((select is_current from public.course_versions where id = (select v1 from t)), 'Scotland Run''s course version is current');
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
select pg_temp.expect_fail($q$select public.start_course_draft((select course from t))$q$, 'golfer starts a course draft');
select pg_temp.expect_fail($q$select public.create_course((select club from t), 'Hacker Hills')$q$, 'golfer adds a course');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
create temp table d as select public.start_course_draft((select course from t)) as v2;
select pg_temp.check((select v2 from d) = public.start_course_draft((select course from t)), 'one draft at a time');
select pg_temp.check((select count(*) from public.holes where course_version_id = (select v2 from d)) = 18
  and (select count(*) from public.tee_sets where course_version_id = (select v2 from d)) = (select count(*) from public.tee_sets where course_version_id = (select v1 from t))
  and (select count(*) from public.tee_hole_yardages y join public.tee_sets ts on ts.id = y.tee_set_id where ts.course_version_id = (select v2 from d))
    = (select count(*) from public.tee_hole_yardages y join public.tee_sets ts on ts.id = y.tee_set_id where ts.course_version_id = (select v1 from t)),
  'draft copies the holes, tees and yardages');

-- the draft as the editor would send it
create temp table p as select jsonb_build_object(
  'course', jsonb_build_object('name', 'Scotland Run Golf Club', 'city', 'Williamstown', 'state', 'NJ'),
  'status', 'approved',
  'holes', (select jsonb_agg(jsonb_build_object('hole', hole_number, 'par', par, 'si_men', stroke_index_men) order by hole_number) from public.holes where course_version_id = (select v2 from d)),
  'tees', (select jsonb_agg(jsonb_build_object('name', ts.name, 'gender', ts.gender, 'rating', ts.course_rating, 'slope', ts.slope, 'verified', ts.verified,
             'yards', coalesce((select jsonb_agg(y.yards order by y.hole_number) from public.tee_hole_yardages y where y.tee_set_id = ts.id), '[]')) order by ts.sort_order)
           from public.tee_sets ts where ts.course_version_id = (select v2 from d))) as j;
select pg_temp.expect_fail($q$select public.save_course_draft((select v2 from d), jsonb_set((select j from p), '{holes}', ((select j from p) -> 'holes') - 17))$q$, '17 holes');
select pg_temp.expect_fail($q$select public.save_course_draft((select v2 from d), jsonb_set((select j from p), '{holes,1,si_men}', ((select j from p) -> 'holes' -> 0 -> 'si_men')))$q$, 'stroke index used twice');
select pg_temp.expect_fail($q$select public.save_course_draft((select v2 from d), jsonb_set((select j from p), '{holes,0,par}', '7'))$q$, 'par 7');
select pg_temp.expect_fail($q$select public.save_course_draft((select v2 from d), jsonb_set((select j from p), '{tees,0,rating}', '90'))$q$, 'rating 90');
select pg_temp.expect_fail($q$select public.save_course_draft((select v2 from d), jsonb_set((select j from p), '{tees,0,slope}', '160'))$q$, 'slope 160');
select pg_temp.expect_fail($q$select public.save_course_draft((select v2 from d), jsonb_set((select j from p), '{tees,0,yards}', '[400, 380]'))$q$, 'yardage for 2 holes');
select pg_temp.expect_fail($q$select public.save_course_draft((select v2 from d), jsonb_set((select j from p), '{tees,1}', (select j from p) -> 'tees' -> 0))$q$, 'same tees listed twice');
select pg_temp.expect_fail($q$select public.save_course_draft((select v2 from d), jsonb_set((select j from p), '{tees}', '[]'))$q$, 'no tees');
select pg_temp.expect_fail($q$select public.save_course_draft((select v1 from t), (select j from p))$q$, 'editing the version games use');

-- a real edit: White (men) rating 69.5 -> 69.8; Black/Blue gets yardages
update p set j = jsonb_set(j, '{tees}', (select jsonb_agg(case
    when x ->> 'name' = 'White' and x ->> 'gender' = 'M' then x || '{"rating": 69.8}'
    when x ->> 'name' = 'Black/Blue' then x || '{"yards": [520,400,380,190,410,400,380,420,170,540,400,410,180,400,190,410,420,560]}'
    else x end order by o) from jsonb_array_elements(j -> 'tees') with ordinality e(x, o)));
select public.save_course_draft((select v2 from d), (select j from p));
select pg_temp.check((select course_rating from public.tee_sets where course_version_id = (select v2 from d) and name = 'White' and gender = 'M') = 69.8, 'draft saved');
select pg_temp.check((select total_yards from public.tee_sets where course_version_id = (select v2 from d) and name = 'Black/Blue') = 6780, 'total yards added up');
select pg_temp.check((select par from public.tee_sets where course_version_id = (select v2 from d) and name = 'White' and gender = 'M') = 71, 'tee par from the holes');
select pg_temp.check((select course_rating from public.tee_sets where course_version_id = (select v1 from t) and name = 'White' and gender = 'M') = 69.5, 'games still use the old rating until publishing');

-- publish
select pg_temp.check(public.publish_course_draft((select v2 from d)) > 0, 'publish moved open games');
select pg_temp.check((select is_current from public.course_versions where id = (select v2 from d)) and not (select is_current from public.course_versions where id = (select v1 from t)), 'draft is now current');
select pg_temp.check(not exists (select 1 from public.game_series s join public.course_versions x on x.id = s.default_course_version_id where x.course_id = (select course from t) and x.id <> (select v2 from d)), 'every day plays the new version');
select pg_temp.check((select course_version_id from public.games where id = (select id from g_locked)) = (select v1 from t), 'a game with handicaps locked in keeps its version');
select pg_temp.check(not exists (select 1 from public.games where state = 'registration_open' and game_date >= current_date and id <> (select id from g_locked)
  and course_version_id <> (select v2 from d)), 'other open games use the new version');
select pg_temp.check((select course_rating from public.tee_sets where course_version_id = (select v1 from t) and name = 'White' and gender = 'M') = 69.5, 'old version untouched');
select pg_temp.expect_fail($q$select public.save_course_draft((select v2 from d), (select j from p))$q$, 'editing a published version');
select pg_temp.check((select v2 from d) <> public.start_course_draft((select course from t)), 'next edit starts a new draft');

-- a new course; discarding its only draft removes it
create temp table nc as select public.create_course((select club from t), 'Pine Test CC', 'Pinehurst', 'NC') as v;
select pg_temp.check(exists (select 1 from public.courses where name = 'Pine Test CC'), 'new course added');
select pg_temp.expect_fail($q$select public.publish_course_draft((select v from nc))$q$, 'publish a course with no holes');
select public.discard_course_draft((select v from nc));
select pg_temp.check(not exists (select 1 from public.courses where name = 'Pine Test CC'), 'discarding a new course''s draft removes it');

select 'ALL COURSE EDITOR TESTS PASSED';
rollback;
