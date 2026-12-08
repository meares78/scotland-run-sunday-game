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
select pg_temp.check((select settings -> 'game_days' from public.clubs where slug = 'scotland-run')
  = '[{"day": 2, "name": "Tuesday Game"}, {"day": 5, "name": "Friday Game"}, {"day": 6, "name": "Saturday Game"}, {"day": 0, "name": "Sunday Game"}]'::jsonb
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
    '[{"day": 3, "name": "Hump Day"}, {"day": 5, "name": "Friday Game"}, {"day": 6, "name": "Saturday Game"}, {"day": 0, "name": "Sunday Game"}]'),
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
    '[{"day": 2, "name": "Tuesday Game"}, {"day": 3, "name": "Hump Day"}, {"day": 5, "name": "Friday Game"}, {"day": 6, "name": "Saturday Game"}, {"day": 0, "name": "Sunday Game"}]'));
select public.publish_club_draft((select club from t));
select pg_temp.check((select active from public.game_series where id = (select id from tue)), 'Tuesday back on (same day record, history intact)');
select pg_temp.check((select count(*) from public.game_series where short_name = 'Tuesday') = 1, 'no duplicate Tuesday');

-- ---------------- game rules
reset role;
select pg_temp.check((select settings -> 'rules' ->> 'feeLowNetCents' from public.clubs where slug = 'scotland-run') = '2000'
  and (select settings -> 'rules' ->> 'allowancePct' from public.clubs where slug = 'scotland-run') = '100', 'today''s rules are in the settings');
create temp table r0 as select count(*) as n, (select id from public.rule_sets order by version limit 1) as v1 from public.rule_sets;
-- one upcoming game is past sign-up already: it must keep its rules
create temp table g_closed as select id from public.games where series_id = (select id from public.game_series where short_name = 'Sunday' and active)
  and game_date >= current_date and not is_demo order by game_date limit 1;
update public.games set state = 'registration_closed' where id = (select id from g_closed);
grant select on r0, g_closed to authenticated;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from public.clubs), '{rules,feeLowNetCents}', '2050'))$q$, 'fee that isn''t whole dollars');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from public.clubs), '{rules,unitCents}', '500'))$q$, 'rule that can''t be set here');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from public.clubs), '{rules}', '{"feeLowNetCents": 0, "feeSkinsCents": 0, "feeTwosCents": 0}'))$q$, 'all fees $0');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from public.clubs), '{rules,allowancePct}', '40'))$q$, 'allowance below 50%');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from public.clubs), '{rules,paidFraction}', '0.9'))$q$, 'paying 90% of the field');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from public.clubs), '{rules,skinsMaxToPar}', '0'))$q$, 'skins need par or better (not offered)');
-- publishing something else leaves the rules version alone
select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from public.clubs), '{branding,app_name}', '"Sunday Game!"'));
select public.publish_club_draft((select club from t));
select pg_temp.check((select count(*) from public.rule_sets) = (select n from r0), 'no new rules version when rules didn''t change');
-- change the low net fee, allowance and skins
select public.save_club_draft((select club from t), 'America/New_York',
  jsonb_set(jsonb_set(jsonb_set((select settings from public.clubs), '{rules,feeLowNetCents}', '2500'), '{rules,allowancePct}', '90'), '{rules,skinsMaxToPar}', '-1'), '$25 low net');
select public.publish_club_draft((select club from t));
select pg_temp.check((select count(*) from public.rule_sets) = (select n from r0) + 1, 'new rules version created');
create temp table r2 as select * from public.rule_sets where version = 2;
select pg_temp.check((select (config ->> 'feeLowNetCents')::int = 2500 and fee_low_net_cents = 2500 and (config ->> 'allowancePct')::int = 90
  and config -> 'skinsMaxToPar' = '-1'::jsonb and config ->> 'feeSkinsCents' = '1000' and config ? 'rollover' from r2), 'new version has the changes and keeps everything else');
select pg_temp.check(not exists (select 1 from public.game_series where default_rule_set_id <> (select id from r2)), 'every day uses the new rules');
select pg_temp.check(not exists (select 1 from public.games where state = 'registration_open' and game_date >= current_date and rule_set_id <> (select id from r2)), 'games open for sign-up use the new rules');
select pg_temp.check((select rule_set_id from public.games where id = (select id from g_closed)) = (select v1 from r0), 'a game past sign-up keeps its rules');
select pg_temp.check((select (config ->> 'feeLowNetCents')::int from public.rule_sets where id = (select v1 from r0)) = 2000, 'old rules version untouched');

select 'ALL CLUB CONFIG TESTS PASSED';
rollback;
