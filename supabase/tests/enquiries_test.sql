-- Club enquiries from membersgame.com (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000c1','owner@x.test','{"first_name":"Olive","last_name":"Owner","club":"scotland-run"}'),
 ('00000000-0000-0000-0000-0000000000a1','sradmin@x.test','{"first_name":"Sam","last_name":"Admin","club":"scotland-run"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a1';
insert into public.platform_owners (user_id) values ('00000000-0000-0000-0000-0000000000c1');
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end; raise exception 'FAIL: % was allowed', label; end $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
create function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
set local role anon;
select public.send_club_enquiry('Pat Pro', 'Pat@PineValley.test', '856-555-0100', 'Pine Valley CC', 'Clementon, NJ', '20-30', 'Saturday game, skins and twos.');
select pg_temp.check((select count(*) from public.club_enquiries) = 0, 'a visitor reads no enquiries');
select pg_temp.expect_fail($q$select public.send_club_enquiry('X', 'not-an-email', '', 'Club', '', '', '')$q$, 'bad email');
select public.send_club_enquiry('Pat Pro', 'pat@pinevalley.test', '', 'Pine Valley CC', '', '', 'again');
select public.send_club_enquiry('Pat Pro', 'pat@pinevalley.test', '', 'Pine Valley CC', '', '', 'and again');
select pg_temp.expect_fail($q$select public.send_club_enquiry('Pat Pro', 'pat@pinevalley.test', '', 'Pine Valley CC', '', '', 'spam')$q$, 'a 4th from the same email in a day');
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.check(not exists (select 1 from public.club_enquiries), 'a club admin sees no enquiries');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.check((select count(*) from public.club_enquiries) = 3 and (select email from public.club_enquiries order by created_at limit 1) = 'pat@pinevalley.test', 'the platform owner sees them (email tidied)');
update public.club_enquiries set handled = true;
select pg_temp.check((select bool_and(handled) from public.club_enquiries), 'owner marks them handled');
-- pricing page form (migration 45): extra fields, shared limits, analytics outcome with no personal details
set local role anon;
select public.send_pricing_enquiry('Casey', 'Lee', 'Casey@Oakmont.test', '', 'Oakmont GC', 'Oakmont, PA', 'Game organizer', '120', '2', 'club', true, 'founding', 'Tuesday and Sunday games.');
select pg_temp.expect_fail($q$select public.send_pricing_enquiry('C', 'L', 'bad', '', 'Club', '', '', '', '', 'club', false, 'demo', '')$q$, 'pricing form: bad email');
select pg_temp.expect_fail($q$select public.send_pricing_enquiry('C', 'L', 'c@x.test', '', 'Club', '', '', '', '', 'club', false, 'hack', '')$q$, 'pricing form: unknown intent');
select pg_temp.expect_fail($q$select public.send_pricing_enquiry('Pat', 'Pro', 'pat@pinevalley.test', '', 'Pine Valley CC', '', '', '', '', 'game', false, 'demo', '')$q$, 'pricing form shares the daily limit');
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.check((select name = 'Casey Lee' and email = 'casey@oakmont.test' and plan = 'club' and founding_interest and intent = 'founding' and source = 'pricing' and games = '2' and role = 'Game organizer'
                      from public.club_enquiries where club = 'Oakmont GC'), 'pricing enquiry saved with every field');
select pg_temp.check((select source from public.club_enquiries where club = 'Pine Valley CC' limit 1) = 'welcome', 'homepage enquiries are marked welcome');
reset role;
select pg_temp.check((select count(*) from analytics.events where event_name = 'club_enquiry_received') = 4, 'every saved enquiry is one analytics event');
select pg_temp.check((select props from analytics.events e join public.club_enquiries q on e.event_id = analytics.eid('club_enquiry_received:enquiry:' || q.id) where q.club = 'Oakmont GC')
                     = '{"plan": "club", "intent": "founding", "source": "pricing", "founding": true}'::jsonb, 'event carries plan/intent/founding only');
select pg_temp.check(not exists (select 1 from analytics.events where event_name = 'club_enquiry_received' and props::text ~* 'casey|oakmont|@'), 'no names, clubs or emails in the event');
select 'ALL ENQUIRY TESTS PASSED';
rollback;
