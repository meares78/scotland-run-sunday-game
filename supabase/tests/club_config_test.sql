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
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from s0), '{primary_series_id}', '"00000000-0000-4000-8000-000000000000"'))$q$, 'main day from another club');
select pg_temp.expect_fail($q$select public.save_club_draft((select club from t), 'America/New_York', jsonb_set((select settings from s0), '{season,rank_by}', '"birdies"'))$q$, 'unknown season ranking');

-- a good draft: nothing live changes until it's published
select pg_temp.check(public.save_club_draft((select club from t), 'America/Chicago',
  jsonb_set(jsonb_set(jsonb_set((select settings from s0), '{features,vegas}', 'false'), '{branding,club_name}', '"Scotland Run GC"'),
            '{primary_series_id}', to_jsonb((select friday from t)::text)), 'Trying Fridays') = 2, 'draft saved as version 2');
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

select 'ALL CLUB CONFIG TESTS PASSED';
rollback;
