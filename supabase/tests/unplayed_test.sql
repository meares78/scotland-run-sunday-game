-- Past games with no scores are closed; everything else is left alone (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','admin@x.test','{"first_name":"Ada","last_name":"Admin"}'),
 ('00000000-0000-0000-0000-0000000000b1','g1@x.test','{"first_name":"Gus","last_name":"One"}');
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;

create temp table s as select id, default_course_version_id cv, default_rule_set_id rs from public.game_series where short_name = 'Sunday';
-- three past Sundays: empty, signed up only, and one with a score entered; plus a past test game
create temp table d as select (current_date - extract(dow from current_date)::int - 7 * k)::date as game_date, k from generate_series(1, 3) k;
insert into public.games (series_id, game_date, course_version_id, rule_set_id, registration_closes_at)
select s.id, d.game_date, s.cv, s.rs, d.game_date::timestamp from s, d;
insert into public.games (series_id, game_date, course_version_id, rule_set_id, registration_closes_at, is_demo)
select s.id, (select game_date from d where k = 3), s.cv, s.rs, now(), true from s;
create temp table g as select id, game_date, (select k from d where d.game_date = games.game_date) k from public.games where not is_demo and game_date < current_date;
insert into public.registrations (game_id, user_id) select id, '00000000-0000-0000-0000-0000000000b1' from g where k = 2;
-- the third one was played: groups, a card and a score
update public.games set state = 'groups_published' where id = (select id from g where k = 3);
insert into public.groups (id, game_id, name) select '0000000a-0000-4000-8000-000000000001', id, 'Group 1' from g where k = 3;
insert into public.scorecards (id, game_id, user_id, group_id)
select '0000000a-0000-4000-8000-000000000002', id, '00000000-0000-0000-0000-0000000000b1', '0000000a-0000-4000-8000-000000000001' from g where k = 3;
insert into public.hole_scores (scorecard_id, hole_number, gross, version, last_mutation_id) values ('0000000a-0000-4000-8000-000000000002', 1, 4, 1, gen_random_uuid());
select public.ensure_upcoming_games();

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1"}', true);
select pg_temp.check(public.close_unplayed_games() = 2, 'two unplayed past games closed');
reset role;
select pg_temp.check((select state from public.games where id = (select id from g where k = 1)) = 'cancelled', 'empty past game closed');
select pg_temp.check((select state from public.games where id = (select id from g where k = 2)) = 'cancelled', 'past game with sign-ups but no scores closed');
select pg_temp.check(exists (select 1 from public.registrations where game_id = (select id from g where k = 2)), 'its sign-ups are kept on record');
select pg_temp.check((select state from public.games where id = (select id from g where k = 3)) = 'groups_published', 'past game with scores left for the organizer to finish');
select pg_temp.check((select state from public.games where is_demo) = 'registration_open', 'test game left alone');
select pg_temp.check(not exists (select 1 from public.games where game_date >= current_date and state = 'cancelled'), 'today and future games untouched');
select pg_temp.check(exists (select 1 from public.audit_log where table_name = 'games' and reason like 'Closed: the date passed%'), 'closing is in the audit log');
select pg_temp.check(public.close_unplayed_games() = 0, 'running it again changes nothing');

select 'ALL UNPLAYED TESTS PASSED';
rollback;
