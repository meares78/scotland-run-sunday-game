-- Members-only sign-up: member list, join mode, join requests (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','admin@x.test','{"first_name":"Ada","last_name":"Admin","club":"scotland-run"}'),
 ('00000000-0000-0000-0000-0000000000b1','already@x.test','{"first_name":"Al","last_name":"Ready","club":"scotland-run"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a1';
create function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end; raise exception 'FAIL: % was allowed', label; end $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
create function pg_temp.member(e text) returns boolean language sql as $$
  select exists (select 1 from public.club_members m join public.profiles p on p.id = m.user_id where p.email = e); $$;

select pg_temp.check((select join_mode from public.clubs where slug = 'scotland-run') = 'open', 'clubs start open (as before)');
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.expect_fail($q$select public.import_member_list('5c07a1d0-5c07-4a1d-8000-000000000001', '[{"first":"X","last":"Y","email":"x@y.z"}]')$q$, 'golfer imports the list');
select pg_temp.expect_fail($q$select public.set_join_mode('5c07a1d0-5c07-4a1d-8000-000000000001', 'list')$q$, 'golfer changes the sign-up rule');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_fail($q$select public.set_join_mode('5c07a1d0-5c07-4a1d-8000-000000000001', 'list')$q$, 'members-only before a list exists');
select pg_temp.check(public.import_member_list('5c07a1d0-5c07-4a1d-8000-000000000001', '[
  {"first":"Greg","last":"Abbott","email":"GregAbbott21@gmail.com ","phone":"610-662-2484"},
  {"first":"Easton","last":"Alcorn","email":"","phone":"856-889-3910"},
  {"first":"Anthony","last":"Beach","email":"jodyrph@verizon.net","phone":"856-229-3903"},
  {"first":"Michael","last":"Beach","email":"jodyrph@verizon.net","phone":"856-229-3903"},
  {"first":"Admin","last":"Ada","email":"admin@x.test"},
  {"first":"","last":"","email":""}]') = '{"now": 5, "before": 0, "golfers_not_on_list": 1}', 'import: 5 people (blank row dropped), 1 golfer not on it');
select pg_temp.check((select email from public.club_roster where last_name = 'Abbott') = 'gregabbott21@gmail.com' and (select phone from public.club_roster where last_name = 'Abbott') = '6106622484', 'emails and phones tidied');
select pg_temp.check((select count(*) from public.club_roster where email = 'jodyrph@verizon.net') = 2, 'a shared household email is fine');
select public.set_join_mode('5c07a1d0-5c07-4a1d-8000-000000000001', 'list');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.check(not exists (select 1 from public.club_roster), 'golfers can''t read the member list');
reset role;

-- sign-ups in members-only mode
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000c1','gregabbott21@gmail.com','{"first_name":"Greg","last_name":"Abbott","club":"scotland-run"}'),
 ('00000000-0000-0000-0000-0000000000c2','stranger@x.test','{"first_name":"Sam","last_name":"Stranger","club":"scotland-run"}'),
 ('00000000-0000-0000-0000-0000000000c3','other.email@x.test','{"first_name":"Michael","last_name":"Beach","club":"scotland-run"}');
select pg_temp.check(pg_temp.member('gregabbott21@gmail.com'), 'on the list: joins straight away');
select pg_temp.check(not pg_temp.member('stranger@x.test') and (select status from public.join_requests where user_id = '00000000-0000-0000-0000-0000000000c2') = 'pending', 'not on the list: join request');
select pg_temp.check(pg_temp.member('already@x.test'), 'existing golfers not on the list keep access');

set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select pg_temp.check(not exists (select 1 from public.games), 'waiting: sees no games');
select pg_temp.check((select status from public.join_requests) = 'pending', 'waiting: sees their own request');
select pg_temp.check(public.request_to_join('5c07a1d0-5c07-4a1d-8000-000000000001') = 'requested', 'asking again stays a request');
select pg_temp.expect_fail($q$select public.decide_join_request((select id from public.join_requests), true)$q$, 'approving yourself');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.check((select count(*) from public.join_requests where status = 'pending') = 2, 'admin sees 2 requests');
select pg_temp.check((select first_name from public.profiles where id = '00000000-0000-0000-0000-0000000000c2') = 'Sam', 'admin sees who is asking');
select public.decide_join_request((select id from public.join_requests where user_id = '00000000-0000-0000-0000-0000000000c2'), false);
select pg_temp.check(not pg_temp.member('stranger@x.test'), 'declined: not a member');
select public.decide_join_request((select id from public.join_requests where user_id = '00000000-0000-0000-0000-0000000000c3'), true);
select pg_temp.check(pg_temp.member('other.email@x.test'), 'approved: a member');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
select public.request_to_join('5c07a1d0-5c07-4a1d-8000-000000000001');
select pg_temp.check((select status from public.join_requests) = 'pending', 'declined golfer can ask again');
-- a re-import that adds their email lets them straight in
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.import_member_list('5c07a1d0-5c07-4a1d-8000-000000000001', '[{"first":"Sam","last":"Stranger","email":"stranger@x.test"},{"first":"Greg","last":"Abbott","email":"gregabbott21@gmail.com"}]');
select pg_temp.check(pg_temp.member('stranger@x.test') and (select status from public.join_requests where user_id = '00000000-0000-0000-0000-0000000000c2') = 'approved', 're-import with their email: in');
select pg_temp.check(pg_temp.member('gregabbott21@gmail.com') and pg_temp.member('other.email@x.test'), 'nobody removed by a re-import');
-- invites still work whatever the mode
select public.invite_to_club('5c07a1d0-5c07-4a1d-8000-000000000001', array['invited@x.test']);
reset role;
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000c4','invited@x.test','{"club":"scotland-run"}');
select pg_temp.check(pg_temp.member('invited@x.test'), 'invited: joins in members-only mode');
-- back to open
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.set_join_mode('5c07a1d0-5c07-4a1d-8000-000000000001', 'open');
reset role;
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000c5','walkin@x.test','{"club":"scotland-run"}');
select pg_temp.check(pg_temp.member('walkin@x.test'), 'open again: anyone joins');
select 'ALL MEMBER LIST TESTS PASSED';
rollback;
