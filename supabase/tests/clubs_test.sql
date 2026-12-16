-- Multi-club isolation (local only). Scotland Run (from the migrations) plus a second fake club, "Pine Test".
\set ON_ERROR_STOP 1
begin;
-- Scotland Run golfers (joined automatically: one club exists when they sign up)
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','sradmin@x.test','{"first_name":"Ada","last_name":"Admin"}'),
 ('00000000-0000-0000-0000-0000000000a2','sr2@x.test','{"first_name":"Sam","last_name":"Run"}'),
 ('00000000-0000-0000-0000-0000000000a3','sr3@x.test','{"first_name":"Sue","last_name":"Run"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a1';

-- second club with its own course, rules, day and game
insert into public.clubs (id, slug, name, time_zone, settings) values
 ('0000000c-0000-4000-8000-00000000000b', 'pine-test', 'Pine Test', 'America/Chicago', '{"features": {"vegas": false}}');
insert into public.courses (id, club_id, name) values ('0000000c-0000-4000-8000-0000000000c1', '0000000c-0000-4000-8000-00000000000b', 'Pine Test CC');
insert into public.course_versions (id, course_id, version) values ('0000000c-0000-4000-8000-0000000000c2', '0000000c-0000-4000-8000-0000000000c1', 1);
insert into public.tee_sets (course_version_id, name, gender, course_rating, slope, par)
select '0000000c-0000-4000-8000-0000000000c2', name, gender, course_rating, slope, par from public.tee_sets
 where course_version_id = (select default_course_version_id from public.game_series where name = 'Sunday Game') limit 1;
insert into public.holes (course_version_id, hole_number, par, stroke_index_men, stroke_index_women)
select '0000000c-0000-4000-8000-0000000000c2', hole_number, par, stroke_index_men, stroke_index_women from public.holes
 where course_version_id = (select default_course_version_id from public.game_series where name = 'Sunday Game');
insert into public.rule_sets (id, club_id, name, version, fee_low_net_cents, fee_skins_cents, fee_twos_cents, min_players, config)
select '0000000c-0000-4000-8000-0000000000c3', '0000000c-0000-4000-8000-00000000000b', 'Pine Weekly', 1, fee_low_net_cents, fee_skins_cents, fee_twos_cents, min_players, config
  from public.rule_sets where name = 'Sunday Game';
insert into public.game_series (id, club_id, name, short_name, course_id, day_of_week, default_rule_set_id, default_course_version_id, weeks_ahead)
values ('0000000c-0000-4000-8000-0000000000c4', '0000000c-0000-4000-8000-00000000000b', 'Pine Weekly', 'Weekly',
        '0000000c-0000-4000-8000-0000000000c1', 3, '0000000c-0000-4000-8000-0000000000c3', '0000000c-0000-4000-8000-0000000000c2', 2);
select public.ensure_upcoming_games('0000000c-0000-4000-8000-0000000000c4');
insert into public.exchange_settings (club_id, enabled) values ('0000000c-0000-4000-8000-00000000000b', false);

-- Pine golfers sign up with their club in the sign-up details (two clubs now, so no automatic club)
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000b1','padmin@x.test','{"first_name":"Pat","last_name":"Pine","club":"pine-test"}'),
 ('00000000-0000-0000-0000-0000000000b2','p2@x.test','{"first_name":"Pia","last_name":"Pine","club":"pine-test"}'),
 ('00000000-0000-0000-0000-0000000000b3','p3@x.test','{"first_name":"Pip","last_name":"Pine","club":"pine-test"}'),
 ('00000000-0000-0000-0000-0000000000b4','p4@x.test','{"first_name":"Poe","last_name":"Pine","club":"pine-test"}'),
 ('00000000-0000-0000-0000-0000000000c9','nobody@x.test','{"first_name":"No","last_name":"Club"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000b1';

create temp table t as select
  (select id from public.games where series_id = (select id from public.game_series where name = 'Sunday Game') and not is_demo
     and state = 'registration_open' and registration_closes_at > now() order by game_date limit 1) as sr_game,
  (select id from public.games where series_id = '0000000c-0000-4000-8000-0000000000c4' and game_date > current_date + 1 order by game_date limit 1) as pine_game;
grant select on t to authenticated;
insert into public.registrations (game_id, user_id) select sr_game, u from t,
  unnest(array['00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-0000000000a3']::uuid[]) u;
insert into public.registrations (game_id, user_id) select pine_game, u from t,
  unnest(array['00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b2',
               '00000000-0000-0000-0000-0000000000b3','00000000-0000-0000-0000-0000000000b4']::uuid[]) u;

create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end;
  raise exception 'FAIL: % was allowed', label;
end $$;
-- an update RLS silently skips (0 rows) or that errors both count as blocked
create function pg_temp.expect_no_rows(sql text, label text) returns void language plpgsql as $$
declare n int;
begin
  begin execute sql; get diagnostics n = row_count; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end;
  if n > 0 then raise exception 'FAIL: % changed % rows', label, n; end if;
  raise notice 'PASS (blocked, 0 rows): %', label;
end $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;

-- setup checks (as the database owner)
select pg_temp.check((select club_id from public.games where id = (select pine_game from t)) = '0000000c-0000-4000-8000-00000000000b', 'Pine game got Pine club from its day');
select pg_temp.check((select count(*) from public.club_members where user_id = '00000000-0000-0000-0000-0000000000b2') = 1
  and exists (select 1 from public.club_members where user_id = '00000000-0000-0000-0000-0000000000b2' and club_id = '0000000c-0000-4000-8000-00000000000b'),
  'sign-up with a club joins that club only');
select pg_temp.check(not exists (select 1 from public.club_members where user_id = '00000000-0000-0000-0000-0000000000c9'), 'sign-up with no club (two clubs exist) joins none');
select pg_temp.check((select (registration_closes_at at time zone 'America/Chicago')::time from public.games where id = (select pine_game from t)) = '18:00',
  'Pine sign-up closes 6pm the day before in Chicago time');
select pg_temp.expect_fail($q$insert into public.registrations (game_id, user_id) select pine_game, '00000000-0000-0000-0000-0000000000a2' from t$q$, 'Scotland Run golfer added to a Pine game');
select pg_temp.expect_fail($q$insert into public.games (series_id, game_date, course_version_id, rule_set_id, registration_closes_at)
  values ('0000000c-0000-4000-8000-0000000000c4', current_date + 70 + ((7 + 3 - extract(dow from current_date + 70)::int) % 7),
          '0000000c-0000-4000-8000-0000000000c2', (select id from public.rule_sets where name = 'Sunday Game'), now() + interval '60 days')$q$,
  'Pine game using Scotland Run rules');
-- a row can't be moved to another club
update public.registrations set club_id = '0000000c-0000-4000-8000-00000000000b'
 where game_id = (select sr_game from t) and user_id = '00000000-0000-0000-0000-0000000000a2';
select pg_temp.check((select club_id from public.registrations where game_id = (select sr_game from t) and user_id = '00000000-0000-0000-0000-0000000000a2')
  = '5c07a1d0-5c07-4a1d-8000-000000000001', 'club_id always follows the game');

set local role authenticated;

-- ---------------- a Scotland Run golfer sees only Scotland Run
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
select pg_temp.check(not exists (select 1 from public.games where club_id <> '5c07a1d0-5c07-4a1d-8000-000000000001'), 'SR golfer sees no Pine games');
select pg_temp.check(exists (select 1 from public.games where id = (select sr_game from t)), 'SR golfer sees SR games');
select pg_temp.check(not exists (select 1 from public.game_series where id = '0000000c-0000-4000-8000-0000000000c4'), 'SR golfer sees no Pine days');
select pg_temp.check(not exists (select 1 from public.courses where id = '0000000c-0000-4000-8000-0000000000c1'), 'SR golfer sees no Pine course');
select pg_temp.check(not exists (select 1 from public.registrations where club_id <> '5c07a1d0-5c07-4a1d-8000-000000000001'), 'SR golfer sees no Pine sign-ups');
select pg_temp.check(not exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-0000000000b2'), 'SR golfer can''t see Pine golfers'' profiles');
select pg_temp.check(exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-0000000000a3'), 'SR golfer sees SR golfers');
select pg_temp.check(not exists (select 1 from public.club_members where club_id = '0000000c-0000-4000-8000-00000000000b'), 'SR golfer can''t list Pine members');
select pg_temp.check((select count(*) from public.exchange_settings) = 1, 'SR golfer sees only SR exchange settings');
select pg_temp.check((select count(*) from public.clubs) = 2, 'club names are public (for the sign-in page)');
select pg_temp.expect_fail($q$insert into public.registrations (game_id, user_id) select pine_game, '00000000-0000-0000-0000-0000000000a2' from t$q$, 'SR golfer signs up for a Pine game');
select pg_temp.expect_fail($q$select public.propose_bet((select pine_game from t), '00000000-0000-0000-0000-0000000000b2', 'gross', 500, 500, 500, 0)$q$, 'SR golfer bets a Pine golfer');
select pg_temp.expect_fail($q$insert into public.organizer_assignments (game_id, user_id) select pine_game, '00000000-0000-0000-0000-0000000000a2' from t$q$, 'SR golfer organizes a Pine game');
select pg_temp.expect_no_rows($q$update public.profiles set first_name = 'X' where id = '00000000-0000-0000-0000-0000000000b2'$q$, 'SR golfer edits a Pine profile');
select pg_temp.expect_fail($q$insert into public.club_members (club_id, user_id) values ('0000000c-0000-4000-8000-00000000000b', '00000000-0000-0000-0000-0000000000a2')$q$, 'golfer adds themselves to another club');
select pg_temp.expect_no_rows($q$update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a2'$q$, 'golfer makes themselves admin');

-- ---------------- the Scotland Run admin can't run Pine
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.check(exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-0000000000a2'), 'SR admin sees SR golfers');
select pg_temp.expect_fail($q$select public.set_entry_paid((select pine_game from t), '00000000-0000-0000-0000-0000000000b2', true)$q$, 'SR admin marks a Pine entry fee');
select pg_temp.expect_no_rows($q$update public.games set state = 'cancelled' where id = (select pine_game from t)$q$, 'SR admin cancels a Pine game');
select pg_temp.expect_no_rows($q$update public.courses set name = 'X' where id = '0000000c-0000-4000-8000-0000000000c1'$q$, 'SR admin edits the Pine course');
select pg_temp.expect_fail($q$select public.exchange_admin_settings('{"enabled": true}', 'x', '0000000c-0000-4000-8000-00000000000b')$q$, 'SR admin turns on Pine''s exchange');
select pg_temp.expect_fail($q$select public.reset_demo_game('0000000c-0000-4000-8000-00000000000b')$q$, 'SR admin resets Pine''s test game');
select pg_temp.expect_no_rows($q$update public.clubs set name = 'X' where id = '0000000c-0000-4000-8000-00000000000b'$q$, 'SR admin renames Pine');
select pg_temp.expect_no_rows($q$update public.profiles set first_name = 'X' where id = '00000000-0000-0000-0000-0000000000b2'$q$, 'SR admin edits a Pine profile');
select pg_temp.check((select count(*) from public.audit_log where club_id = '0000000c-0000-4000-8000-00000000000b') = 0, 'SR admin reads no Pine audit rows');
-- and can still run Scotland Run
select public.set_entry_paid((select sr_game from t), '00000000-0000-0000-0000-0000000000a2', true);
select public.exchange_admin_settings('{"max_stake": 100}', 'no-op');   -- no club given: their one admin club
select public.reset_demo_game();
select pg_temp.check(exists (select 1 from public.games where is_demo), 'SR admin resets SR test game');
select pg_temp.check((select club_id from public.games where is_demo) = '5c07a1d0-5c07-4a1d-8000-000000000001', 'test game is in SR');
select pg_temp.check((select g.series_id from public.games g where g.is_demo)
  = (select (settings ->> 'primary_series_id')::uuid from public.clubs where slug = 'scotland-run'), 'test game uses the club''s main day');
update public.profiles set phone = '555' where id = '00000000-0000-0000-0000-0000000000a2';
select pg_temp.check((select phone from public.profiles where id = '00000000-0000-0000-0000-0000000000a2') = '555', 'SR admin edits an SR profile');

-- ---------------- Pine runs on its own switches
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select pg_temp.check(not exists (select 1 from public.games where club_id = '5c07a1d0-5c07-4a1d-8000-000000000001'), 'Pine golfer sees no SR games');
select pg_temp.expect_fail($q$select public.propose_vegas_bet((select pine_game from t), '00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000b4', 100)$q$, 'Vegas bet where the club turned Vegas off');
select pg_temp.check(public.propose_bet((select pine_game from t), '00000000-0000-0000-0000-0000000000b3', 'gross', 500, 500, 500, 0) is not null, 'Pine golfers can make 1v1 bets');
select pg_temp.check((select club_id from public.bets where proposer_id = '00000000-0000-0000-0000-0000000000b2') = '0000000c-0000-4000-8000-00000000000b', 'bet is in Pine');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
select public.respond_bet((select id from public.bets where proposer_id = '00000000-0000-0000-0000-0000000000b2'), 'accept');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b4');
select pg_temp.expect_fail($q$select public.create_exchange_offer((select id from public.bets where proposer_id = '00000000-0000-0000-0000-0000000000b2'), 'overall', 'a', 110, 10)$q$, 'exchange offer while Pine''s exchange is off');
-- turning on Pine's exchange is Pine's admin's call, and doesn't touch Scotland Run's
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select public.exchange_admin_settings('{"enabled": true}', 'Pine tries the exchange');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b4');
-- the app sets the odds (migration 41): an offer must quote the current line
select pg_temp.check(public.create_exchange_offer((select id from public.bets where proposer_id = '00000000-0000-0000-0000-0000000000b2'), 'overall', 'a',
  (public.exchange_line((select id from public.bets where proposer_id = '00000000-0000-0000-0000-0000000000b2')) -> 'markets' -> 'overall' ->> 'a')::int, 10) is not null,
  'offer once Pine turns its exchange on');
select pg_temp.check((select club_id from public.exchange_offers where creator_id = '00000000-0000-0000-0000-0000000000b4') = '0000000c-0000-4000-8000-00000000000b', 'offer is in Pine');
reset role;
create temp table t_off as select id, bet_id, odds, stake, taker_risk from public.exchange_offers where creator_id = '00000000-0000-0000-0000-0000000000b4';
grant select on t_off to authenticated;
select pg_temp.check(not (select enabled from public.exchange_settings where club_id = '5c07a1d0-5c07-4a1d-8000-000000000001'), 'SR exchange still off');
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
select pg_temp.check(not exists (select 1 from public.exchange_offers where club_id <> '5c07a1d0-5c07-4a1d-8000-000000000001'), 'SR golfer can''t see Pine offers');
select pg_temp.check(not exists (select 1 from public.bets where club_id = '0000000c-0000-4000-8000-00000000000b'), 'SR golfer can''t see Pine bets');
-- the offer's real terms, so the only reason it can fail is the club boundary
select pg_temp.expect_fail($q$select public.accept_exchange_offer(o.id, o.odds, o.stake, o.taker_risk) from t_off o$q$, 'SR golfer takes a Pine offer');
select pg_temp.check((select count(*) from public.exchange_match_status(array(select bet_id from t_off))) = 0, 'no Pine match status for SR golfer');

-- ---------------- new-member alerts go to the new golfer's own club admins
reset role;
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values
 ('00000000-0000-0000-0000-0000000000a1', 'https://push.test/sr', 'k', 'a'),
 ('00000000-0000-0000-0000-0000000000b1', 'https://push.test/pine', 'k', 'a');
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b4');
select pg_temp.check((select array_agg(user_id) from public.push_targets('new_member', '00000000-0000-0000-0000-0000000000b4'))
  = array['00000000-0000-0000-0000-0000000000b1']::uuid[], 'Pine sign-up alerts only Pine''s admin');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
select pg_temp.check((select array_agg(user_id) from public.push_targets('new_member', '00000000-0000-0000-0000-0000000000a3'))
  = array['00000000-0000-0000-0000-0000000000a1']::uuid[], 'SR sign-up alerts only SR''s admin');

select 'ALL CLUB TESTS PASSED';
rollback;
