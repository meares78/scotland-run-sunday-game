-- Personalization storage (local only): off by default, unreachable by app roles, a golfer's rows only in their own
-- clubs, forget works, and nothing in the schema touches game, scoring, handicap, bet, payout or membership data.
\set ON_ERROR_STOP 1
begin;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end; raise exception 'FAIL: % was allowed', label; end $$;
create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;

-- Scotland Run golfers, then a second club and its golfer
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-00000000f0a1','pz1@x.test','{"first_name":"Ann","last_name":"One"}'),
 ('00000000-0000-0000-0000-00000000f0a2','pz2@x.test','{"first_name":"Bob","last_name":"Two"}');
insert into public.clubs (id, slug, name, time_zone, settings) values
 ('0000000c-0000-4000-8000-0000000000f1', 'pz-test', 'PZ Test', 'America/Denver', '{}');
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-00000000f0b1','pzb@x.test','{"first_name":"Cat","last_name":"Three","club":"pz-test"}');
create temp table ids as select
  (select id from public.clubs where slug = 'scotland-run') sr,
  '0000000c-0000-4000-8000-0000000000f1'::uuid pz,
  '00000000-0000-0000-0000-00000000f0a1'::uuid a1,
  '00000000-0000-0000-0000-00000000f0a2'::uuid a2,
  '00000000-0000-0000-0000-00000000f0b1'::uuid b1;
grant select on ids to authenticated;

-- off by default, empty
select pg_temp.check((select not app_enabled from personalization.settings), 'personalization is off platform-wide by default');
select pg_temp.check((select count(*) from personalization.registry) = 0 and (select count(*) from personalization.profiles) = 0, 'schema starts empty');

-- membership: rows only for members of that club
select pg_temp.check(exists (select 1 from public.club_members m, ids where m.club_id = ids.sr and m.user_id = ids.a1), 'setup: Ann is a Scotland Run member');
insert into personalization.user_preferences (club_id, user_id, pinned) select sr, a1, '{sign_card}' from ids;
insert into personalization.user_preferences (club_id, user_id) select pz, b1 from ids;
insert into personalization.profiles (club_id, user_id, calc_version, confidence) select sr, a1, 'p0', 0.2 from ids;
insert into personalization.decisions (decision_id, club_id, user_id, expires_at) select gen_random_uuid(), sr, a1, now() + interval '1 day' from ids;
select pg_temp.expect_fail($q$insert into personalization.user_preferences (club_id, user_id) select pz, a1 from ids$q$, 'a row for a club the golfer doesn''t belong to');
select pg_temp.expect_fail($q$update personalization.profiles set club_id = (select pz from ids) where user_id = (select a1 from ids)$q$, 'moving a profile to another club');
select pg_temp.expect_fail($q$insert into personalization.feature_affinity (club_id, user_id, feature_key, time_window) select sr, a1, 'x', '1y' from ids$q$, 'an unknown time window');
select pg_temp.expect_fail($q$insert into personalization.registry (feature_key, display, component, mandatory, dismissible) values ('bad', 'Bad', 'Bad', true, true)$q$, 'a mandatory component that can be dismissed');
select pg_temp.expect_fail($q$insert into personalization.profiles (club_id, user_id, calc_version, confidence) select pz, b1, 'p0', 1.5 from ids$q$, 'confidence above 1');

-- versioned config: one draft and one published at most
insert into personalization.config_versions (version, status, config) values (1, 'published', '{"weights":{"context":30}}'), (2, 'draft', '{}');
select pg_temp.expect_fail($q$insert into personalization.config_versions (version, status, config) values (3, 'published', '{}')$q$, 'a second published config');
select pg_temp.expect_fail($q$insert into personalization.config_versions (version, status, config) values (4, 'draft', '{}')$q$, 'a second draft config');

-- app roles can't reach the schema at all
set local role authenticated;
select pg_temp.as_user((select a1::text from ids));
select pg_temp.expect_fail('select * from personalization.user_preferences', 'a signed-in golfer reading the schema directly');
select pg_temp.expect_fail('select * from personalization.decisions', 'a signed-in golfer reading decisions directly');
select pg_temp.expect_fail($q$update personalization.settings set app_enabled = true$q$, 'a golfer switching personalization on platform-wide');
select pg_temp.expect_fail($q$select public.personalization_forget_user((select b1 from ids))$q$, 'a golfer forgetting someone else');
reset role;
set local role anon;
select pg_temp.expect_fail('select * from personalization.profiles', 'an anonymous visitor reading profiles');
reset role;

-- row-level security policies, if a read grant is ever added: own rows in own clubs only
grant usage on schema personalization to authenticated;
grant select on personalization.user_preferences, personalization.profiles to authenticated;
set local role authenticated;
select pg_temp.as_user((select a1::text from ids));
select pg_temp.check((select count(*) from personalization.user_preferences) = 1, 'RLS: Ann sees only her own preferences');
select pg_temp.as_user((select b1::text from ids));
select pg_temp.check((select count(*) from personalization.user_preferences) = 1
                     and (select club_id from personalization.user_preferences) = (select pz from ids), 'RLS: the PZ golfer sees only their PZ row');
select pg_temp.check((select count(*) from personalization.profiles) = 0, 'RLS: the PZ golfer can''t see a Scotland Run profile');
select pg_temp.as_user((select a2::text from ids));
select pg_temp.check((select count(*) from personalization.user_preferences) = 0, 'RLS: Bob sees nobody else''s preferences');
reset role;
revoke select on personalization.user_preferences, personalization.profiles from authenticated;
revoke usage on schema personalization from authenticated;

-- a golfer can forget their own data; the platform owner anyone's
set local role authenticated;
select pg_temp.as_user((select a1::text from ids));
select pg_temp.check(public.personalization_forget_user((select a1 from ids)) = 3, 'Ann forgets her own preferences, profile and decision');
reset role;
select pg_temp.check(not exists (select 1 from personalization.user_preferences, ids where user_id = a1)
                     and not exists (select 1 from personalization.decisions, ids where user_id = a1), 'nothing of Ann''s is left');
select pg_temp.check(exists (select 1 from public.audit_log where table_name = 'personalization' and action = 'forget'), 'forgetting is in the audit log');
select pg_temp.check(exists (select 1 from personalization.user_preferences, ids where user_id = b1), 'the other club''s golfer is untouched');

-- account deletion cascades
delete from auth.users where id = '00000000-0000-0000-0000-00000000f0b1';
select pg_temp.check(not exists (select 1 from personalization.user_preferences where user_id = '00000000-0000-0000-0000-00000000f0b1'), 'a deleted account leaves no personalization rows');

-- the boundary: nothing in the schema refers to game, scoring, handicap, bet, payout or membership-changing tables
select pg_temp.check(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where (n.nspname = 'personalization' or p.proname like 'personalization\_%')
     and p.prosrc ~* '(insert into|update|delete from)\s+public\.(games|scores|hole_scores|scorecards|handicap_snapshots|bets|exchange_\w+|payouts|ledger\w*|club_members|platform_owners|rule_sets)\M'),
  'no personalization function writes to game, score, handicap, bet, payout or membership tables');
select pg_temp.check(not exists (
  select 1 from pg_constraint c join pg_namespace n on n.oid = c.connamespace
   where c.contype = 'f' and n.nspname <> 'personalization' and c.confrelid::regclass::text like 'personalization.%'),
  'no existing table depends on the personalization schema (it can be dropped cleanly)');

-- the 14 events are registered (migration 51)
select pg_temp.check((select count(*) from analytics.event_registry where name like 'personalization\_%') = 14, 'the 14 personalization events are registered');
select pg_temp.check((select bool_and(category = 'personalization') from analytics.event_registry where name like 'personalization\_%'), 'personalization events share one category');

rollback;
