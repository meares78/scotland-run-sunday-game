-- Rounds on set dates (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000f1','tripadmin@x.test','{"first_name":"Tara","last_name":"Admin"}'),
 ('00000000-0000-0000-0000-0000000000f2','tripper@x.test','{"first_name":"Tim","last_name":"Tripper"}');
create temp table t as select c.id club, (select id from public.course_versions where club_id = c.id and is_current limit 1) cv,
  (select format_key from public.rule_sets where club_id = c.id order by created_at limit 1) fk
  from public.clubs c where c.id = (select club_id from public.club_members where user_id = '00000000-0000-0000-0000-0000000000f1' limit 1);
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000f1';
grant select on t to authenticated;
create function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end; raise exception 'FAIL: % was allowed', label; end $$;
create temp table ids (k text primary key, id uuid); grant all on ids to authenticated;

set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2');
select pg_temp.expect_fail($q$select public.add_round((select club from t), current_date + 30, '07:40', (select cv from t), (select fk from t))$q$, 'a member scheduling a round');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
insert into ids select 'am', public.add_round((select club from t), current_date + 30, '07:40', (select cv from t), (select fk from t), 'Palmer');
insert into ids select 'next', public.add_round((select club from t), current_date + 31, '09:00', (select cv from t), (select fk from t), 'Nicklaus', false);
insert into ids select 'tbd', public.add_round((select club from t), current_date + 32, null, (select cv from t), (select fk from t), 'ChampionsGate', false);
select public.set_round_time((select id from ids where k = 'tbd'), '08:10');
insert into ids select 'pm', public.add_round((select club from t), current_date + 30, '13:40', (select cv from t), (select fk from t), 'Watson', false);
select pg_temp.expect_fail($q$select public.add_round((select club from t), current_date - 1, '07:40', (select cv from t), (select fk from t))$q$, 'a tee time in the past');
select pg_temp.expect_fail($q$select public.add_round((select club from t), current_date + 30, '07:40', (select cv from t), 'no-such-format')$q$, 'an unknown format');
reset role;
select pg_temp.check((select count(*) from public.games where id in (select id from ids) and game_date = current_date + 30) = 2, '36 holes: two rounds on one day');
select pg_temp.check((select tee_time from public.games where id = (select id from ids where k = 'tbd')) = '08:10'
  and (select registration_closes_at from public.games where id = (select id from ids where k = 'tbd')) = ((current_date + 32) + time '08:10') at time zone private.club_tz((select club from t)), 'tee time set later');
select pg_temp.check((select label from public.games where id = (select id from ids where k = 'am')) = 'Palmer'
  and (select tee_time from public.games where id = (select id from ids where k = 'pm')) = '13:40', 'label and tee time kept');
select pg_temp.check((select registration_closes_at from public.games where id = (select id from ids where k = 'am'))
  = ((current_date + 30) + time '07:40') at time zone private.club_tz((select club from t)), 'sign-ups close at the tee time');
select pg_temp.check((select count(*) from public.registrations where game_id = (select id from ids where k = 'am')) =
  (select count(*) from public.club_members m join public.profiles p on p.id = m.user_id where m.club_id = (select club from t) and m.status = 'active' and not p.is_guest and not p.is_demo), 'everyone signed up for the morning round');
select pg_temp.check((select count(*) from public.registrations where game_id = (select id from ids where k = 'pm')) = 0, 'afternoon left open');
select public.ensure_upcoming_games();
select pg_temp.check((select count(*) from public.games g join public.game_series s on s.id = g.series_id where s.name like 'Scheduled round %') = 4, 'never repeats weekly');
select pg_temp.check((select count(distinct series_id) from public.games where id in (select id from ids)) = 4, 'each round on its own weekday slot');

-- removing: fine before scores; not with an open bet; not for weekly games
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
select public.remove_round((select id from ids where k = 'pm'));
select pg_temp.expect_fail($q$select public.remove_round((select g.id from public.games g join public.game_series s on s.id = g.series_id where s.active and g.club_id = (select club from t) limit 1))$q$, 'removing a weekly game');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2');
select pg_temp.expect_fail($q$select public.remove_round((select id from ids where k = 'am'))$q$, 'a member removing a round');
reset role;
select pg_temp.check(not exists (select 1 from public.games where id = (select id from ids where k = 'pm')), 'round removed');
select pg_temp.check((select count(*) from analytics.events where event_name = 'round_scheduled') = 4
  and (select props ->> 'signed_up_all' from analytics.events where event_name = 'round_scheduled' and game_id = (select id from ids where k = 'am')) = 'true'
  and (select count(*) from analytics.events where event_name = 'round_removed') = 1, 'scheduling is measured');

-- trip setting
select pg_temp.expect_fail($q$select private.check_club_settings((select club from t), 'America/New_York', (select settings from public.clubs where id = (select club from t)) || jsonb_build_object('trip', jsonb_build_object('name', '')))$q$, 'a trip with no name');
select private.check_club_settings((select club from t), 'America/New_York', (select settings from public.clubs where id = (select club from t)) || jsonb_build_object('trip', jsonb_build_object('name', 'Reunion 2027')));
select pg_temp.check(true, 'a named trip is accepted');
\echo ALL SCHEDULED ROUND TESTS PASSED
rollback;
