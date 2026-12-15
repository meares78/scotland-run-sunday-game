-- Making members admins (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-00000000aa01','boss@x.test','{"first_name":"Bo","last_name":"Boss"}'),
 ('00000000-0000-0000-0000-00000000aa02','mem@x.test','{"first_name":"Mo","last_name":"Mem"}'),
 ('00000000-0000-0000-0000-00000000aa03','other@x.test','{"first_name":"Ot","last_name":"Her"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-00000000aa01';
update public.club_members set role = 'member' where user_id <> '00000000-0000-0000-0000-00000000aa01'
  and club_id = (select club_id from public.club_members where user_id = '00000000-0000-0000-0000-00000000aa01' limit 1);
create temp table t_c as select club_id as id from public.club_members where user_id = '00000000-0000-0000-0000-00000000aa01' limit 1;
grant select on t_c to authenticated;
create function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end; raise exception 'FAIL: % was allowed', label; end $$;
create function pg_temp.role(u text) returns text language sql as $$ select role::text from public.club_members where club_id = (select id from t_c) and user_id = u::uuid $$;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-00000000aa02');
select pg_temp.expect_fail($q$select public.set_member_role((select id from t_c), '00000000-0000-0000-0000-00000000aa02', 'admin')$q$, 'a member makes themself an admin');
select pg_temp.as_user('00000000-0000-0000-0000-00000000aa01');
select pg_temp.expect_fail($q$select public.set_member_role((select id from t_c), '00000000-0000-0000-0000-00000000aa01', 'member')$q$, 'the only admin steps down');
select public.set_member_role((select id from t_c), '00000000-0000-0000-0000-00000000aa02', 'admin');
select pg_temp.check(pg_temp.role('00000000-0000-0000-0000-00000000aa02') = 'admin', 'admin makes a member an admin');
select pg_temp.as_user('00000000-0000-0000-0000-00000000aa02');
select public.set_member_role((select id from t_c), '00000000-0000-0000-0000-00000000aa01', 'member');
select pg_temp.check(pg_temp.role('00000000-0000-0000-0000-00000000aa01') = 'member', 'the new admin can switch the old one back to a member');
select pg_temp.expect_fail($q$select public.set_member_role((select id from t_c), '00000000-0000-0000-0000-00000000aa02', 'member')$q$, 'last admin again: blocked');
reset role;
select pg_temp.check((select count(*) from analytics.events where event_name = 'member_role_changed') = 2, 'role changes are measured');
do $$ begin raise notice 'ALL MEMBER ROLE TESTS PASSED'; end $$;
rollback;
