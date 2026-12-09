-- Money mode: platform owner only; new clubs start in credits; Scotland Run stays in dollars (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000c1','owner@x.test','{"first_name":"Olive","last_name":"Owner","club":"scotland-run"}'),
 ('00000000-0000-0000-0000-0000000000a1','sradmin@x.test','{"first_name":"Sam","last_name":"Admin","club":"scotland-run"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a1';
insert into public.platform_owners (user_id) values ('00000000-0000-0000-0000-0000000000c1');
create function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end; raise exception 'FAIL: % was allowed', label; end $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
select pg_temp.check((select money_mode from public.clubs where slug = 'scotland-run') = 'money', 'Scotland Run stays in dollars');
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_fail($q$select public.platform_set_money_mode('5c07a1d0-5c07-4a1d-8000-000000000001', 'credits')$q$, 'club admin changes money mode');
update public.clubs set money_mode = 'credits' where slug = 'scotland-run';
select pg_temp.check((select money_mode from public.clubs where slug = 'scotland-run') = 'money', 'a club admin writing the column directly changes nothing');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select public.create_club('Pine Valley', 'pine-valley', 'America/Chicago', '', true);
select pg_temp.check((select money_mode from public.clubs where slug = 'pine-valley') = 'credits', 'new clubs start in credits');
select pg_temp.check((select money_mode from public.platform_clubs() where slug = 'pine-valley') = 'credits', 'platform list shows it');
select pg_temp.expect_fail($q$select public.platform_set_money_mode((select id from public.clubs where slug = 'pine-valley'), 'bitcoin')$q$, 'unknown mode');
select public.platform_set_money_mode((select id from public.clubs where slug = 'pine-valley'), 'money');
select pg_temp.check((select money_mode from public.clubs where slug = 'pine-valley') = 'money', 'owner switches Pine to dollars');
reset role;
select pg_temp.expect_fail($q$select private.check_club_rules('{"feeLowNetCents": 150}')$q$, 'fee message');
select 'ALL MONEY MODE TESTS PASSED';
rollback;
