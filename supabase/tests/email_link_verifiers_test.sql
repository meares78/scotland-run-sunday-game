\set ON_ERROR_STOP 1
begin;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
set local role anon;
select public.keep_email_link_verifier('11111111-1111-1111-1111-111111111111', 'abcdefghijklmnopqrstuvwxyz0123456789/PASSWORD_RECOVERY');
select pg_temp.check(public.take_email_link_verifier('11111111-1111-1111-1111-111111111111') like 'abcdef%', 'handed back once');
select pg_temp.check(public.take_email_link_verifier('11111111-1111-1111-1111-111111111111') is null, 'only once');
select pg_temp.check(public.take_email_link_verifier('22222222-2222-2222-2222-222222222222') is null, 'unknown id');
do $$ begin perform 1 from private.email_link_verifiers; raise exception 'FAIL: anon read the table'; exception when insufficient_privilege then raise notice 'PASS (blocked): reading the table'; end $$;
reset role;
insert into private.email_link_verifiers values ('33333333-3333-3333-3333-333333333333', 'abcdefghijklmnopqrstuvwxyz0123', now() - interval '25 hours');
select pg_temp.check(public.take_email_link_verifier('33333333-3333-3333-3333-333333333333') is null, 'expired after 24 hours');
\echo ALL EMAIL LINK TESTS PASSED
rollback;
