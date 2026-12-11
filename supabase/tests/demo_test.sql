-- Demo club restore (local only; run after supabase/demo/demo_setup.sql)
\set ON_ERROR_STOP 1
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end; raise exception 'FAIL: % was allowed', label; end $$;
create temp table before as select g.id, g.game_date from public.games g join public.clubs c on c.id = g.club_id where c.slug = 'demo';
select public.capture_demo(1);
create temp table n0 as select tbl, count(*) n from private.demo_rows group by tbl;
select pg_temp.check((select n from n0 where tbl = 'profiles') = 17, 'template has 17 golfers');
select pg_temp.check((select n from n0 where tbl = 'games') = 8 and (select n from n0 where tbl = 'holes') = 18, 'template has the games and the course');

-- a visitor messes things up
update public.profiles set first_name = 'Rude' where email = 'mark.delaney@pinehollow.example';
delete from public.games where id = (select id from before order by game_date limit 1);
update auth.users set encrypted_password = 'changed', email = 'someone@else.test' where email = 'demo@membersgame.com';
insert into public.profiles (id, email, first_name, last_name, is_guest, guest_of, guest_club_id)
select gen_random_uuid(), 'guest@x.test', 'Gus', 'Guest', true, m.user_id, m.club_id from private.demo_meta m;

-- recent template: only the sign-in comes back
set role anon;
select pg_temp.check(public.demo_restore() = false, 'anyone can call restore; data too recent to reset');
reset role;
select pg_temp.check((select encrypted_password from auth.users u join private.demo_meta m on m.user_id = u.id) = (select password_hash from private.demo_meta)
  and (select u.email from auth.users u join private.demo_meta m on m.user_id = u.id) = 'demo@membersgame.com', 'the demo sign-in is put back on every call');

-- forced (SQL editor): everything back, a week earlier (template dated a week ahead)
select pg_temp.check(public.demo_restore(true), 'owner forces a reset');
select pg_temp.check((select first_name from public.profiles where email = 'mark.delaney@pinehollow.example') = 'Mark', 'golfer name back');
select pg_temp.check(not exists (select 1 from public.profiles where email = 'guest@x.test'), 'visitor''s guest gone');
select pg_temp.check((select count(*) from public.games g join private.demo_meta m on m.club_id = g.club_id) = 8, 'all 8 games back');
select pg_temp.check((select array_agg(g.game_date + 7 order by g.game_date) from public.games g join private.demo_meta m on m.club_id = g.club_id)
  = (select array_agg(game_date order by game_date) from before), 'games moved a week earlier');
select pg_temp.check((select count(*) from public.club_members m join private.demo_meta d on d.club_id = m.club_id) = 17
  and (select role from public.club_members m join private.demo_meta d on d.club_id = m.club_id and d.user_id = m.user_id) = 'admin', 'members back, demo account still admin');
select pg_temp.check((select name from public.clubs where slug = 'demo') = 'Pine Hollow' and (select settings -> 'branding' ->> 'club_name' from public.clubs where slug = 'demo') = 'Pine Hollow', 'club settings back');

-- triggers work again after the restore, and the demo account stays home
select pg_temp.expect_fail($q$insert into public.club_members (club_id, user_id) select c.id, m.user_id from public.clubs c, private.demo_meta m where c.slug <> 'demo' limit 1$q$, 'demo account joining a real club');
select pg_temp.expect_fail($q$insert into public.join_requests (club_id, user_id) select c.id, m.user_id from public.clubs c, private.demo_meta m where c.slug <> 'demo' limit 1$q$, 'demo account asking to join a real club');
select pg_temp.check(current_setting('session_replication_role') = 'origin', 'triggers back on');

-- the export carries everything needed to set it up elsewhere
select pg_temp.check(jsonb_array_length(public.export_demo() -> 'users') = 17 and jsonb_array_length(public.export_demo() -> 'rows') = (select count(*) from private.demo_rows), 'export has accounts and template');
set role anon;
select pg_temp.expect_fail($q$select public.export_demo()$q$, 'anonymous export');
reset role;
select 'ALL DEMO TESTS PASSED';
