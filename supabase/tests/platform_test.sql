-- Platform owner, Create a club, invites, a blank club's first days (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000c1','cmeares78@gmail.com','{"first_name":"Chris","last_name":"Meares","club":"scotland-run"}'),
 ('00000000-0000-0000-0000-0000000000a1','sradmin@x.test','{"first_name":"Sam","last_name":"Admin","club":"scotland-run"}'),
 ('00000000-0000-0000-0000-0000000000e1','existing@x.test','{"first_name":"Ed","last_name":"Existing","club":"scotland-run"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a1';
insert into public.platform_owners (user_id) values ('00000000-0000-0000-0000-0000000000c1');
create function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end; raise exception 'FAIL: % was allowed', label; end $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
create temp table ids (k text primary key, v uuid);
grant all on ids to authenticated;

set local role authenticated;
-- a club admin is not the platform owner
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_fail($q$select public.create_club('Pine Valley', 'pine-valley', 'America/Chicago', 'pro@pine.test')$q$, 'club admin creates a club');
select pg_temp.check((select count(*) from public.platform_clubs()) = 0, 'club admin sees no platform list');
select pg_temp.expect_fail($q$select public.platform_set_exchange('5c07a1d0-5c07-4a1d-8000-000000000001', true)$q$, 'club admin uses the platform switch');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect_fail($q$select public.create_club('Pine Valley', 'Pine Valley!', 'America/Chicago', 'pro@pine.test')$q$, 'bad short name');
select pg_temp.expect_fail($q$select public.create_club('Pine Valley', 'scotland-run', 'America/Chicago', 'pro@pine.test')$q$, 'short name taken');
select pg_temp.expect_fail($q$select public.create_club('Scotland Runners', 'scotlandrun', 'America/Chicago', 'pro@pine.test')$q$, 'same web address as Scotland Run');
select pg_temp.expect_fail($q$select public.create_club('Pine Valley', 'pine-valley', 'Mars/Olympus', 'pro@pine.test')$q$, 'unknown time zone');
insert into ids select 'pine', public.create_club('Pine Valley', 'pine-valley', 'America/Chicago', 'Pro@Pine.test', true);
select pg_temp.check((select name from public.clubs where id = (select v from ids where k = 'pine')) = 'Pine Valley', 'club created');
select pg_temp.check((select status from public.club_config_versions where club_id = (select v from ids where k = 'pine')) = 'published', 'with published settings');
select pg_temp.check((select role from public.club_members where club_id = (select v from ids where k = 'pine') and user_id = '00000000-0000-0000-0000-0000000000c1') = 'admin', 'owner added as admin');
select pg_temp.check(exists (select 1 from public.club_invites where club_id = (select v from ids where k = 'pine') and email = 'pro@pine.test' and role = 'admin' and accepted_at is null), 'first admin invited by email');
select pg_temp.check((select enabled from public.exchange_settings where club_id = (select v from ids where k = 'pine')) = false, 'exchange starts off');
select pg_temp.check((select count(*) from public.platform_clubs()) = 2, 'owner sees both clubs');
select public.platform_set_exchange((select v from ids where k = 'pine'), true);
select pg_temp.check(private.exchange_enabled((select v from ids where k = 'pine')), 'owner switches Pine''s exchange on');
select public.platform_set_exchange((select v from ids where k = 'pine'), false);

-- invites: an existing account joins now; new emails wait
select pg_temp.check((public.invite_to_club((select v from ids where k = 'pine'), array['existing@x.test', 'new1@x.test', 'NEW2@x.test ', 'not-an-email'])) = '{"joined": 1, "waiting": 2, "bad": ["not-an-email"]}', 'invite: 1 joined, 2 waiting, 1 bad');
select pg_temp.check(exists (select 1 from public.club_members where club_id = (select v from ids where k = 'pine') and user_id = '00000000-0000-0000-0000-0000000000e1'), 'existing golfer joined Pine (and stays in Scotland Run)');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_fail($q$select public.invite_to_club((select v from ids where k = 'pine'), array['sneaky@x.test'])$q$, 'Scotland Run admin invites to Pine');
select pg_temp.check(not exists (select 1 from public.club_invites where club_id = (select v from ids where k = 'pine')), 'Scotland Run admin can''t see Pine''s invites');
reset role;

-- sign-ups: invited -> only the invited club; not invited -> the club the app passed
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000f1','new1@x.test','{"first_name":"Nina","last_name":"New","club":"scotland-run"}'),
 ('00000000-0000-0000-0000-0000000000f2','pro@pine.test','{"first_name":"Pat","last_name":"Pro","club":"scotland-run"}'),
 ('00000000-0000-0000-0000-0000000000f3','walkin@x.test','{"first_name":"Walt","last_name":"Walkin","club":"scotland-run"}');
select pg_temp.check((select array_agg(c.slug) from public.club_members m join public.clubs c on c.id = m.club_id where m.user_id = '00000000-0000-0000-0000-0000000000f1') = '{pine-valley}', 'invited golfer joins Pine only');
select pg_temp.check((select role from public.club_members where user_id = '00000000-0000-0000-0000-0000000000f2') = 'admin', 'invited admin joins as admin');
select pg_temp.check((select array_agg(c.slug) from public.club_members m join public.clubs c on c.id = m.club_id where m.user_id = '00000000-0000-0000-0000-0000000000f3') = '{scotland-run}', 'everyone else joins as before');
select pg_temp.check((select accepted_by from public.club_invites where email = 'new1@x.test') = '00000000-0000-0000-0000-0000000000f1', 'invite marked joined');

-- Pine's admin builds the club: game days need a course first
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2');
select pg_temp.check((select count(*) from public.club_invites where club_id = (select v from ids where k = 'pine')) = 4, 'Pine admin sees Pine''s invites');
select public.save_club_draft((select v from ids where k = 'pine'), 'America/Chicago', jsonb_build_object(
  'branding', jsonb_build_object('club_name', 'Pine Valley', 'app_name', 'Golf'),
  'formats', '[{"key":"saturday-game","name":"Saturday Game","rules":{"feeLowNetCents":1000,"feeSkinsCents":500,"feeTwosCents":0,"minPlayers":4}}]'::jsonb,
  'game_days', '[{"day":6,"name":"Saturday Game","format":"saturday-game"}]'::jsonb, 'main_day', 6), 'first days');
select pg_temp.expect_fail($q$select public.publish_club_draft((select v from ids where k = 'pine'))$q$, 'game days before a course');
insert into ids select 'pv', public.create_course((select v from ids where k = 'pine'), 'Pine Valley GC', 'Clementon', 'NJ');
select public.save_course_draft((select v from ids where k = 'pv'), jsonb_build_object(
  'holes', (select jsonb_agg(jsonb_build_object('hole', i, 'par', 4, 'si_men', i)) from generate_series(1, 18) i),
  'tees', '[{"name":"Blue","gender":"M","rating":72.0,"slope":130,"verified":true,"yards":[]}]'::jsonb));
select public.publish_course_draft((select v from ids where k = 'pv'));
select public.publish_club_draft((select v from ids where k = 'pine'));
select pg_temp.check((select count(*) from public.game_series where club_id = (select v from ids where k = 'pine') and active) = 1, 'Pine has its Saturday');
select pg_temp.check((select count(*) from public.games g join public.game_series s on s.id = g.series_id where s.club_id = (select v from ids where k = 'pine')) >= 7, 'Saturday games scheduled');
select pg_temp.check((select r.fee_low_net_cents from public.game_series s join public.rule_sets r on r.id = s.default_rule_set_id where s.club_id = (select v from ids where k = 'pine')) = 1000, 'with Pine''s own $10 low net');
select pg_temp.check((select s.default_course_version_id from public.game_series s where s.club_id = (select v from ids where k = 'pine')) = (select v from ids where k = 'pv'), 'on Pine''s course');
select pg_temp.check(not exists (select 1 from public.games where club_id = '5c07a1d0-5c07-4a1d-8000-000000000001'), 'Pine admin still sees no Scotland Run games');
-- the club admin can still switch its own exchange
select public.exchange_admin_settings('{"enabled": true}', 'trying it', (select v from ids where k = 'pine'));
select pg_temp.check(private.exchange_enabled((select v from ids where k = 'pine')), 'Pine admin switches its exchange on');
select pg_temp.check(not private.exchange_enabled('5c07a1d0-5c07-4a1d-8000-000000000001'), 'Scotland Run''s exchange untouched');
-- cancel an invite
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select public.cancel_club_invite((select id from public.club_invites where email = 'new2@x.test'));
select pg_temp.check(not exists (select 1 from public.club_invites where email = 'new2@x.test'), 'invite cancelled');
select pg_temp.expect_fail($q$select public.cancel_club_invite((select id from public.club_invites where email = 'new1@x.test'))$q$, 'cancel an invite already used');
select 'ALL PLATFORM TESTS PASSED';
rollback;
