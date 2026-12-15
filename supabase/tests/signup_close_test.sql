-- Sign-up close time per game day (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000c1','admin@x.test','{"first_name":"Ada","last_name":"Admin"}'),
 ('00000000-0000-0000-0000-0000000000c2','golfer@x.test','{"first_name":"Gus","last_name":"Golfer"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000c1';
create temp table t as select c.id as club, c.time_zone tz, s.id as sun from public.clubs c join public.game_series s on s.club_id = c.id and s.active and s.day_of_week = 0 where c.slug = 'scotland-run';
grant select on t to authenticated;
create function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end; raise exception 'FAIL: % was allowed', label; end $$;
create function pg_temp.sunday_close(s jsonb) returns jsonb language sql as $$ select gd -> 'closes' from jsonb_array_elements(s -> 'game_days') gd where (gd ->> 'day')::int = 0 $$;
create function pg_temp.with_close(s jsonb, c jsonb) returns jsonb language sql as $$
  select jsonb_set(s, '{game_days}', (select jsonb_agg(case when (gd ->> 'day')::int = 0 then gd || jsonb_build_object('closes', c) else gd end order by o)
                                        from jsonb_array_elements(s -> 'game_days') with ordinality x(gd, o))) $$;

-- today's 6-hour offset became "the day before at 18:00" in the live settings
select pg_temp.check(pg_temp.sunday_close((select settings from public.clubs where id = (select club from t))) = '{"days_before": 1, "time": "18:00"}', 'live settings show Saturday 6 PM');
select pg_temp.check(private.close_offset(private.close_setting(interval '6 hours')) = interval '1 day' - interval '18 hours', 'offset round-trips');
select pg_temp.check(private.close_setting(interval '-7 hours') = '{"days_before": 0, "time": "07:00"}', 'game-day close reads back');

-- a game next Sunday, plus one whose field is locked
create temp table g as select id, game_date from public.games where series_id = (select sun from t) and state = 'registration_open' and not is_demo and game_date > current_date order by game_date limit 2;
update public.games set state = 'registration_closed' where id = (select id from g order by game_date desc limit 1);
create temp table before as select id, registration_closes_at from public.games where id in (select id from g);
grant select on g, before to authenticated;

set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', pg_temp.with_close((select settings from public.clubs where id = (select club from t)), '{"days_before": 0, "time": "07:00"}'))$q$, 'golfer changes the close time');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
create temp table s0 as select settings from public.clubs where id = (select club from t);
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', pg_temp.with_close((select settings from s0), '{"days_before": 7, "time": "18:00"}'))$q$, '7 days before');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', pg_temp.with_close((select settings from s0), '{"days_before": 1, "time": "6pm"}'))$q$, 'time not HH:MM');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', pg_temp.with_close((select settings from s0), '{"days_before": 1, "time": "18:00", "x": 1}'))$q$, 'extra close setting');

-- game day at 7:00 AM
select public.save_club_draft((select club from t), 'America/New_York', pg_temp.with_close((select settings from s0), '{"days_before": 0, "time": "07:00"}'));
select public.publish_club_draft((select club from t));
reset role;
select pg_temp.check((select registration_close_offset from public.game_series where id = (select sun from t)) = interval '-7 hours', 'Sunday now closes 7 AM game day');
select pg_temp.check((select registration_closes_at from public.games where id = (select id from g order by game_date limit 1))
  = ((select game_date from g order by game_date limit 1)::timestamp + interval '7 hours') at time zone (select tz from t), 'open game moved to 7 AM Sunday');
select pg_temp.check((select registration_closes_at from public.games where id = (select id from g order by game_date desc limit 1))
  = (select registration_closes_at from before where id = (select id from g order by game_date desc limit 1)), 'locked field left alone');
select pg_temp.check(pg_temp.sunday_close((select settings from public.clubs where id = (select club from t))) = '{"days_before": 0, "time": "07:00"}', 'live settings say so');
select pg_temp.check(exists (select 1 from analytics.events where event_name = 'signup_close_changed' and props = '{"days_before": 0, "hour": 7}'), 'change is measured, without names');

-- a close time already past doesn't move a game (it would shut sign-ups at once)
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select public.save_club_draft((select club from t), 'America/New_York', pg_temp.with_close((select settings from public.clubs where id = (select club from t)), '{"days_before": 6, "time": "00:00"}'));
select public.publish_club_draft((select club from t));
reset role;
select pg_temp.check((select registration_closes_at from public.games where id = (select id from g order by game_date limit 1)) > now()
  or (select game_date from g order by game_date limit 1) - 6 > current_date, 'never closes a game in the past');
select pg_temp.check((select count(*) from public.games where series_id = (select sun from t) and state = 'registration_open' and registration_closes_at <= now() and game_date > current_date
   and registration_closes_at = (game_date::timestamp at time zone (select tz from t)) - interval '6 days') = 0, 'no game was shut by the change');
\echo ALL SIGN-UP CLOSE TESTS PASSED
rollback;
