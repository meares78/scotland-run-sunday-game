-- Club settings: drafts, validation, publish, history, restore (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','admin@x.test','{"first_name":"Ada","last_name":"Admin"}'),
 ('00000000-0000-0000-0000-0000000000a2','golfer@x.test','{"first_name":"Gus","last_name":"Golfer"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a1';
create temp table t as select id as club, (select id from public.game_series where short_name = 'Friday') as friday from public.clubs where slug = 'scotland-run';
grant select on t to authenticated;

create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end;
  raise exception 'FAIL: % was allowed', label;
end $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;

select pg_temp.check((select count(*) from public.club_config_versions where status = 'published' and version = 1) = 1, 'starting settings are version 1, published');

set local role authenticated;

-- golfers can't see or change settings
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
select pg_temp.check(not exists (select 1 from public.club_config_versions), 'golfer can''t read settings history');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', '{"branding": {"club_name": "Hacked"}}')$q$, 'golfer saves a draft');
update public.clubs set name = 'Hacked' where id = (select club from t);   -- RLS: changes nothing
do $$ begin if (select name from public.clubs where slug = 'scotland-run') <> 'Scotland Run' then raise exception 'FAIL: club renamed'; end if; raise notice 'PASS (blocked): golfer edits the club row'; end $$;

-- admin: bad settings are refused
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
create temp table s0 as select settings from public.clubs where slug = 'scotland-run';
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'Mars/Olympus', (select settings from s0))$q$, 'unknown time zone');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', (select settings from s0) || '{"payments": true}')$q$, 'unknown setting');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from s0), '{features,real_money}', 'true'))$q$, 'unknown feature');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from s0), '{features,vegas}', '"yes"'))$q$, 'feature that isn''t on/off');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from s0), '{branding,club_name}', '"  "'))$q$, 'blank club name');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from s0), '{main_day}', '3'))$q$, 'main day that isn''t a game day');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from s0), '{game_days}', '[]'))$q$, 'no game days');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from s0), '{game_days}', '[{"day": 0, "name": "A"}, {"day": 0, "name": "B"}]'))$q$, 'same day twice');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from s0), '{game_days}', '[{"day": 7, "name": "A"}]'))$q$, 'day 7');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from s0), '{season,rank_by}', '"birdies"'))$q$, 'unknown season ranking');

-- a good draft: nothing live changes until it's published
select pg_temp.check(public.save_club_draft((select club from t), 'America/Chicago',
  jsonb_set(jsonb_set(jsonb_set((select settings from s0), '{features,vegas}', 'false'), '{branding,club_name}', '"Scotland Run GC"'),
            '{main_day}', '5'), 'Trying Fridays') = 2, 'draft saved as version 2');
select pg_temp.check((select time_zone from public.clubs where slug = 'scotland-run') = 'America/New_York'
  and (select settings -> 'features' ->> 'vegas' from public.clubs where slug = 'scotland-run') = 'true', 'live settings unchanged by a draft');
-- saving again updates the same draft
select pg_temp.check(public.save_club_draft((select club from t), 'America/Chicago',
  (select settings from public.club_config_versions where status = 'draft'), 'Trying Fridays, again') = 2, 'one draft at a time (still version 2)');

-- publish
select pg_temp.check(public.publish_club_draft((select club from t)) = 2, 'published version 2');
select pg_temp.check((select name from public.clubs where slug = 'scotland-run') = 'Scotland Run GC'
  and (select time_zone from public.clubs where slug = 'scotland-run') = 'America/Chicago'
  and (select settings -> 'features' ->> 'vegas' from public.clubs where slug = 'scotland-run') = 'false'
  and (select settings ->> 'primary_series_id' from public.clubs where slug = 'scotland-run') = (select friday::text from t), 'club now runs on version 2');
select pg_temp.check((select status from public.club_config_versions where version = 1) = 'archived', 'version 1 archived, kept in history');
select pg_temp.check((select published_by from public.club_config_versions where version = 2) = '00000000-0000-0000-0000-0000000000a1', 'publisher recorded');
select pg_temp.expect_fail($q$select public.publish_club_draft((select club from t))$q$, 'publish with no draft');
select pg_temp.check(exists (select 1 from public.audit_log where table_name = 'clubs' and reason like 'Published club settings version 2%'), 'publish is in the audit log');
-- the club's own switch now blocks Vegas bets in the database
select pg_temp.check(not private.club_feature((select club from t), 'vegas'), 'Vegas switched off for the club');

-- restore version 1 (goes to a draft first), publish it: history keeps growing
select pg_temp.check(public.restore_club_version((select club from t), 1) = 3, 'restoring version 1 makes draft version 3');
select pg_temp.check((select note from public.club_config_versions where version = 3) = 'Restored from version 1', 'restore is labelled');
select public.publish_club_draft((select club from t));
select pg_temp.check((select name from public.clubs where slug = 'scotland-run') = 'Scotland Run'
  and (select time_zone from public.clubs where slug = 'scotland-run') = 'America/New_York', 'back on the original settings');
select pg_temp.check((select count(*) from public.club_config_versions) = 3, 'three versions in history');

-- discard
select public.save_club_draft((select club from t), 'America/New_York', (select settings from s0), 'scratch');
select public.discard_club_draft((select club from t));
select pg_temp.check(not exists (select 1 from public.club_config_versions where status = 'draft'), 'draft discarded');

-- ---------------- game days: any day of the week
reset role;
select pg_temp.check((select jsonb_agg(gd - 'closes' order by o) from public.clubs, jsonb_array_elements(settings -> 'game_days') with ordinality x(gd, o) where slug = 'scotland-run')
  = '[{"day": 2, "name": "Tuesday Game", "format": null}, {"day": 5, "name": "Friday Game", "format": null}, {"day": 6, "name": "Saturday Game", "format": null}, {"day": 0, "name": "Sunday Game", "format": "sunday-game"}]'::jsonb
  and (select settings ->> 'main_day' from public.clubs where slug = 'scotland-run') = '0', 'Scotland Run''s four days and main day are in its settings');
select public.ensure_upcoming_games();
create temp table tue as select id from public.game_series where short_name = 'Tuesday';
create temp table tue_games as select id, game_date from public.games where series_id = (select id from tue) and game_date >= current_date and not is_demo order by game_date;
-- someone signed up for the next Tuesday: that game must survive Tuesday being switched off
insert into public.registrations (game_id, user_id) select id, '00000000-0000-0000-0000-0000000000a2' from tue_games order by game_date limit 1;
grant select on tue, tue_games to authenticated;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
-- drop Tuesday, add Wednesday "Hump Day", make Wednesday the main day
select public.save_club_draft((select club from t), 'America/New_York',
  jsonb_set(jsonb_set((select settings from public.clubs where slug = 'scotland-run'), '{game_days}',
    '[{"day": 3, "name": "Hump Day", "format": "sunday-game"}, {"day": 5, "name": "Friday Game", "format": null}, {"day": 6, "name": "Saturday Game", "format": null}, {"day": 0, "name": "Sunday Game", "format": "sunday-game"}]'),
    '{main_day}', '3'), 'Wednesdays instead of Tuesdays');
select public.publish_club_draft((select club from t));
select pg_temp.check(exists (select 1 from public.game_series where day_of_week = 3 and active and name = 'Hump Day' and short_name = 'Wednesday'), 'Wednesday day created');
select pg_temp.check((select count(*) from public.games g join public.game_series s on s.id = g.series_id where s.day_of_week = 3 and g.game_date >= current_date) >= 4, 'Wednesday games scheduled');
select pg_temp.check((select (g.registration_closes_at at time zone 'America/New_York')::time from public.games g join public.game_series s on s.id = g.series_id where s.day_of_week = 3 limit 1) = '18:00', 'Wednesday sign-up closes 6pm the day before, like the other days');
select pg_temp.check(not (select active from public.game_series where id = (select id from tue)), 'Tuesday switched off (kept for history)');
select pg_temp.check((select count(*) from public.games where id in (select id from tue_games)) = 1, 'empty upcoming Tuesdays removed; the one with a sign-up kept');
select pg_temp.check((select settings ->> 'primary_series_id' from public.clubs where slug = 'scotland-run') = (select id::text from public.game_series where day_of_week = 3 and active), 'main day now points at Wednesday');
select pg_temp.check((select count(*) from public.game_series where active) = 4, 'four active days');
select pg_temp.check((select string_agg(short_name, ',' order by sort_order) from public.game_series where active) = 'Wednesday,Friday,Saturday,Sunday', 'days in calendar order');
-- put Tuesday back: same day record comes back on
select public.save_club_draft((select club from t), 'America/New_York',
  jsonb_set((select settings from public.clubs where slug = 'scotland-run'), '{game_days}',
    '[{"day": 2, "name": "Tuesday Game", "format": null}, {"day": 3, "name": "Hump Day", "format": "sunday-game"}, {"day": 5, "name": "Friday Game", "format": null}, {"day": 6, "name": "Saturday Game", "format": null}, {"day": 0, "name": "Sunday Game", "format": "sunday-game"}]'));
select public.publish_club_draft((select club from t));
select pg_temp.check((select active from public.game_series where id = (select id from tue)), 'Tuesday back on (same day record, history intact)');
select pg_temp.check((select count(*) from public.game_series where short_name = 'Tuesday') = 1, 'no duplicate Tuesday');

-- ---------------- game rules
reset role;
select pg_temp.check((select settings -> 'formats' -> 0 -> 'rules' ->> 'feeLowNetCents' from public.clubs where slug = 'scotland-run') = '2000'
  and (select settings -> 'formats' -> 0 -> 'rules' ->> 'allowancePct' from public.clubs where slug = 'scotland-run') = '100', 'today''s rules are in the settings');
create temp table r0 as select count(*) as n, (select id from public.rule_sets order by version limit 1) as v1 from public.rule_sets;
-- one upcoming game is past sign-up already: it must keep its rules
create temp table g_closed as select id from public.games where series_id = (select id from public.game_series where short_name = 'Sunday' and active)
  and game_date >= current_date and not is_demo order by game_date limit 1;
update public.games set state = 'registration_closed' where id = (select id from g_closed);
grant select on r0, g_closed to authenticated;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from public.clubs), '{formats,0,rules,feeLowNetCents}', '2050'))$q$, 'fee that isn''t whole dollars');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from public.clubs), '{formats,0,rules,unitCents}', '500'))$q$, 'rule that can''t be set here');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from public.clubs), '{formats,0,rules}', '{"feeLowNetCents": 0, "feeSkinsCents": 0, "feeTwosCents": 0}'))$q$, 'all fees $0');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from public.clubs), '{formats,0,rules,allowancePct}', '40'))$q$, 'allowance below 50%');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from public.clubs), '{formats,0,rules,paidFraction}', '0.9'))$q$, 'paying 90% of the field');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from public.clubs), '{formats,0,rules,skinsMaxToPar}', '0'))$q$, 'skins need par or better (not offered)');
-- publishing something else leaves the rules version alone
select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from public.clubs), '{branding,app_name}', '"Sunday Game!"'));
select public.publish_club_draft((select club from t));
select pg_temp.check((select count(*) from public.rule_sets) = (select n from r0), 'no new rules version when rules didn''t change');
-- change the low net fee, allowance and skins
select public.save_club_draft((select club from t), 'America/New_York',
  jsonb_set(jsonb_set(jsonb_set((select settings from public.clubs), '{formats,0,rules,feeLowNetCents}', '2500'), '{formats,0,rules,allowancePct}', '90'), '{formats,0,rules,skinsMaxToPar}', '-1'), '$25 low net');
select public.publish_club_draft((select club from t));
select pg_temp.check((select count(*) from public.rule_sets) = (select n from r0) + 1, 'new rules version created');
create temp table r2 as select * from public.rule_sets where version = 2;
select pg_temp.check((select (config ->> 'feeLowNetCents')::int = 2500 and fee_low_net_cents = 2500 and (config ->> 'allowancePct')::int = 90
  and config -> 'skinsMaxToPar' = '-1'::jsonb and config ->> 'feeSkinsCents' = '1000' and config ? 'rollover' from r2), 'new version has the changes and keeps everything else');
select pg_temp.check((select default_rule_set_id from public.game_series where short_name = 'Sunday' and active) = (select id from r2), 'Sunday uses the new rules');
select pg_temp.check(not exists (select 1 from public.games g join public.game_series gs on gs.id = g.series_id where gs.short_name = 'Sunday'
  and g.state = 'registration_open' and g.game_date >= current_date and g.rule_set_id <> (select id from r2)), 'Sunday games open for sign-up use the new rules');
select pg_temp.check((select rule_set_id from public.games where id = (select id from g_closed)) = (select v1 from r0), 'a game past sign-up keeps its rules');
select pg_temp.check((select (config ->> 'feeLowNetCents')::int from public.rule_sets where id = (select v1 from r0)) = 2000, 'old rules version untouched');

-- ---------------- formats: a Saturday Stableford, and the organizer's pick for one week
reset role;
create temp table sat_game as select g.id from public.games g join public.game_series gs on gs.id = g.series_id
  where gs.short_name = 'Saturday' and gs.active and g.state = 'registration_open' and g.game_date >= current_date order by g.game_date limit 1;
create temp table sun_games as select g.id, g.game_date from public.games g join public.game_series gs on gs.id = g.series_id
  where gs.short_name = 'Sunday' and gs.active and g.state = 'registration_open' and g.game_date >= current_date order by g.game_date;
grant select on sat_game, sun_games to authenticated;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
create temp table s1 as select settings from public.clubs;
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from s1), '{game_days,2,format}', '"nope"'))$q$, 'day using a format that isn''t set up');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from s1), '{formats}', (select settings -> 'formats' from s1) || (select settings -> 'formats' from s1)))$q$, 'two formats with the same key');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from s1), '{formats,0,rules,format}', '{"kind": "better_ball", "teamSize": 2, "ballsCount": 3, "basis": "net"}'))$q$, '3 balls counting in a 2-man team');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set(jsonb_set((select settings from s1), '{formats,0,rules,format}', '{"kind": "stableford", "basis": "net"}'), '{formats,0,rules,feeLowGrossCents}', '1000'))$q$, 'low gross pot with Stableford');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from s1), '{formats,0,rules,format}', '{"kind": "quota"}'))$q$, 'unknown game type');
-- add "Saturday Stableford" (net, skins, no twos) and play it on Saturdays
select public.save_club_draft((select club from t), 'America/New_York',
  jsonb_set(jsonb_set((select settings from s1), '{formats}', (select settings -> 'formats' from s1) || jsonb_build_array(jsonb_build_object(
      'key', 'sat-stableford', 'name', 'Saturday Stableford',
      'rules', '{"format": {"kind": "stableford", "basis": "net"}, "feeLowNetCents": 2000, "feeSkinsCents": 1000, "feeTwosCents": 0, "minPlayers": 6, "paidFraction": 0.3}'::jsonb))),
    '{game_days}', (select jsonb_agg(case when (d ->> 'day') = '6' then d || '{"format": "sat-stableford"}' else d end order by o)
                      from s1, jsonb_array_elements(s1.settings -> 'game_days') with ordinality x(d, o))), 'Saturday Stableford');
select public.publish_club_draft((select club from t));
create temp table rs_sat as select * from public.rule_sets where format_key = 'sat-stableford';
select pg_temp.check((select count(*) from rs_sat) = 1 and (select config -> 'format' ->> 'kind' from rs_sat) = 'stableford'
  and (select (config ->> 'feeTwosCents')::int from rs_sat) = 0 and (select config ? 'rollover' from rs_sat), 'Saturday Stableford rules created');
select pg_temp.check((select default_format from public.game_series where short_name = 'Saturday' and active) = 'sunday_game'
  and (select default_rule_set_id from public.game_series where short_name = 'Saturday' and active) = (select id from rs_sat), 'Saturday now scored in the app with Stableford');
select pg_temp.check((select rule_set_id from public.games where id = (select id from sat_game)) = (select id from rs_sat), 'open Saturday games follow');
select pg_temp.check((select count(*) from public.rule_sets where format_key = 'sunday-game') = 2, 'Sunday rules untouched by adding a format');
-- the organizer plays one Sunday as Stableford
select public.set_game_format((select id from sun_games order by game_date limit 1), 'sat-stableford');
select pg_temp.check((select rule_set_id = (select id from rs_sat) and format_chosen from public.games where id = (select id from sun_games order by game_date limit 1)), 'organizer picks Stableford for one Sunday');
-- a Sunday Game fee change doesn't move the game they picked; a Stableford change does (new version of their pick)
select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from public.clubs), '{formats,1,rules,feeSkinsCents}', '500'));
select public.publish_club_draft((select club from t));
select pg_temp.check((select r.version from public.games g join public.rule_sets r on r.id = g.rule_set_id where g.id = (select id from sun_games order by game_date limit 1)) = 2
  and (select r.format_key from public.games g join public.rule_sets r on r.id = g.rule_set_id where g.id = (select id from sun_games order by game_date limit 1)) = 'sat-stableford',
  'picked game moves to the new Stableford version');
select pg_temp.check((select rule_set_id from public.games where id = (select id from sun_games order by game_date offset 1 limit 1))
  = (select default_rule_set_id from public.game_series where short_name = 'Sunday' and active), 'other Sundays keep following the day');
-- back to the day's usual format; then "its own game"
select public.set_game_format((select id from sun_games order by game_date limit 1), null, true);
select pg_temp.check((select not format_chosen and rule_set_id = (select default_rule_set_id from public.game_series where short_name = 'Sunday' and active)
  from public.games where id = (select id from sun_games order by game_date limit 1)), 'back to the day''s usual format');
select public.set_game_format((select id from sat_game), null);
select pg_temp.check((select format from public.games where id = (select id from sat_game)) = 'day_format', 'organizer can make a week the day''s own game');
-- once groups are out, the format is locked
reset role;
insert into public.groups (game_id, name, published) select id, 'G1', true from sun_games order by game_date offset 2 limit 1;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_fail($q$select public.set_game_format((select id from sun_games order by game_date offset 2 limit 1), 'sat-stableford')$q$, 'format change after groups are out');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
select pg_temp.expect_fail($q$select public.set_game_format((select id from sat_game), 'sunday-game')$q$, 'golfer changes a game''s format');

select 'ALL CLUB CONFIG TESTS PASSED';
rollback;
