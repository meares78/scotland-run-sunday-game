-- Suspend / remove members; guests (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','admin@x.test','{"first_name":"Ada","last_name":"Admin","club":"scotland-run"}'),
 ('00000000-0000-0000-0000-0000000000b1','bob@x.test','{"first_name":"Bob","last_name":"Brown","club":"scotland-run"}'),
 ('00000000-0000-0000-0000-0000000000b2','cal@x.test','{"first_name":"Cal","last_name":"Clark","club":"scotland-run"}'),
 ('00000000-0000-0000-0000-0000000000b3','dan@x.test','{"first_name":"Dan","last_name":"Day","club":"scotland-run"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a1';
update public.profiles set phone = '(609) 555-0101', venmo_handle = 'bob-b', ghin_number = '1234567', handicap_index = 10 where id = '00000000-0000-0000-0000-0000000000b1';
select public.ensure_upcoming_games();
create temp table t as select g.id as game from public.games g join public.game_series s on s.id = g.series_id
  where s.short_name = 'Sunday' and g.state = 'registration_open' and g.registration_closes_at > now() order by g.game_date limit 1;
create temp table ids (k text primary key, v uuid);
grant select on t to authenticated; grant all on ids to authenticated;
create function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end; raise exception 'FAIL: % was allowed', label; end $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;

-- everyone signs up; Bob and Cal have a bet
insert into public.registrations (game_id, user_id) select game, u from t, unnest(array['00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b2','00000000-0000-0000-0000-0000000000b3']::uuid[]) u;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
insert into ids select 'bet', public.propose_bet((select game from t), '00000000-0000-0000-0000-0000000000b2', 'gross', 500, 500, 500, 0);

-- ---------- guests
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
insert into ids select 'guest', public.add_guest((select game from t), 'gary', 'guest', 12.4, 'White');
select pg_temp.check((select is_guest and guest_of = '00000000-0000-0000-0000-0000000000b2' and first_name = 'Gary' and handicap_index = 12.4 from public.profiles where id = (select v from ids where k = 'guest')), 'Cal brings Gary (name tidied)');
select pg_temp.check((select group_note from public.registrations where user_id = (select v from ids where k = 'guest')) = 'Guest of Cal Clark', 'shown as Cal''s guest');
select pg_temp.check((select public.add_guest((select game from t), 'Gary', 'Guest', 11.0)) = (select v from ids where k = 'guest'), 'same guest again is reused');
select pg_temp.check((select handicap_index from public.profiles where id = (select v from ids where k = 'guest')) = 11.0, '…with the new handicap');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
select pg_temp.check((select first_name from public.profiles where id = (select v from ids where k = 'guest')) = 'Gary', 'other members see the guest''s name');
select pg_temp.expect_fail($q$select public.add_guest((select game from t), 'Pat', 'Pal', 8, null, '00000000-0000-0000-0000-0000000000b1')$q$, 'member adds a guest for someone else');
select pg_temp.expect_fail($q$select public.remove_guest((select game from t), (select v from ids where k = 'guest'))$q$, 'another member takes Cal''s guest out');
select pg_temp.expect_fail($q$select public.propose_bet((select game from t), (select v from ids where k = 'guest'), 'gross', 500, 500, 500, 0)$q$, 'bet against a guest');
select pg_temp.expect_fail($q$select public.add_guest((select game from t), 'Ann', 'Other', 70)$q$, 'handicap 70');
reset role;
select pg_temp.expect_fail($q$insert into public.organizer_assignments (game_id, user_id) select game, (select v from ids where k = 'guest') from t$q$, 'guest as organizer');
select pg_temp.expect_fail($q$insert into public.profiles (first_name, last_name, email) values ('No', 'Login', 'x@y.z')$q$, 'a non-guest profile with no account');
set local role authenticated;
-- the organizer adds a guest after sign-ups close: straight into the field
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
reset role;
update public.games set state = 'registration_closed' where id = (select game from t);
insert into public.participants (game_id, user_id) select game_id, user_id from public.registrations where game_id = (select game from t) and status = 'registered';
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
select pg_temp.expect_fail($q$select public.add_guest((select game from t), 'Late', 'Guy', 5)$q$, 'member adds a guest after sign-ups close');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
insert into ids select 'late', public.add_guest((select game from t), 'Larry', 'Late', 5, 'Blue', '00000000-0000-0000-0000-0000000000b3');
select pg_temp.check(exists (select 1 from public.participants where user_id = (select v from ids where k = 'late') and status = 'active'), 'organizer''s late guest is in the field');
select public.remove_guest((select game from t), (select v from ids where k = 'late'));
select pg_temp.check((select status from public.participants where user_id = (select v from ids where k = 'late')) = 'withdrawn', 'organizer takes the guest out');
reset role;
update public.games set state = 'registration_open' where id = (select game from t);
delete from public.participants where game_id = (select game from t);
set local role authenticated;

-- ---------- suspend
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.expect_fail($q$select public.set_member_status('5c07a1d0-5c07-4a1d-8000-000000000001', '00000000-0000-0000-0000-0000000000b2', true)$q$, 'golfer suspends someone');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_fail($q$select public.set_member_status('5c07a1d0-5c07-4a1d-8000-000000000001', '00000000-0000-0000-0000-0000000000a1', true)$q$, 'admin suspends themself');
select public.set_member_status('5c07a1d0-5c07-4a1d-8000-000000000001', '00000000-0000-0000-0000-0000000000b1', true, 'Unpaid dues');
select pg_temp.check((select status from public.registrations where game_id = (select game from t) and user_id = '00000000-0000-0000-0000-0000000000b1') = 'withdrawn', 'suspended: open sign-up withdrawn');
select pg_temp.check((select status from public.bets where id = (select v from ids where k = 'bet')) = 'cancelled', 'suspended: bet on an unplayed game called off');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.check(not exists (select 1 from public.games), 'suspended golfer sees no games');
select pg_temp.check((select status from public.club_members where user_id = '00000000-0000-0000-0000-0000000000b1') = 'suspended', 'but can see they''re suspended');
select pg_temp.expect_fail($q$insert into public.registrations (game_id, user_id) select game, '00000000-0000-0000-0000-0000000000b1' from t$q$, 'suspended golfer signs up');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.set_member_status('5c07a1d0-5c07-4a1d-8000-000000000001', '00000000-0000-0000-0000-0000000000b1', false);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.check(exists (select 1 from public.games), 'reinstated: sees games again');

-- ---------- remove (history stays)
reset role;
-- a played game with Dan in it
create temp table past as select g.id from public.games g join public.game_series s on s.id = g.series_id where s.short_name = 'Sunday' and g.id <> (select game from t) order by g.game_date limit 1;
grant select on past to authenticated;
insert into public.registrations (game_id, user_id) select id, '00000000-0000-0000-0000-0000000000b3' from past;
update public.games set state = 'finalized', finalized_at = now() where id = (select id from past);
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.remove_member('5c07a1d0-5c07-4a1d-8000-000000000001', '00000000-0000-0000-0000-0000000000b3', 'Left the club');
select pg_temp.check(not exists (select 1 from public.club_members where user_id = '00000000-0000-0000-0000-0000000000b3'), 'Dan removed');
select pg_temp.check(exists (select 1 from public.registrations where game_id = (select id from past) and user_id = '00000000-0000-0000-0000-0000000000b3'), 'his past game still lists him');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select pg_temp.check((select first_name from public.profiles where id = '00000000-0000-0000-0000-0000000000b3') = 'Dan', 'members still see his name on history');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
select pg_temp.check(not exists (select 1 from public.games), 'Dan sees nothing');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.remove_member('5c07a1d0-5c07-4a1d-8000-000000000001', '00000000-0000-0000-0000-0000000000b1');
select pg_temp.check((select phone is null and venmo_handle is null and ghin_number is null from public.profiles where id = '00000000-0000-0000-0000-0000000000b1'), 'removed (no other club): phone, Venmo, GHIN wiped');
select pg_temp.expect_fail($q$select public.remove_member('5c07a1d0-5c07-4a1d-8000-000000000001', '00000000-0000-0000-0000-0000000000a1')$q$, 'admin removes themself');
-- invited again: back in, no longer former
select public.invite_to_club('5c07a1d0-5c07-4a1d-8000-000000000001', array['dan@x.test']);
select pg_temp.check(exists (select 1 from public.club_members where user_id = '00000000-0000-0000-0000-0000000000b3') and not exists (select 1 from public.club_former_members where user_id = '00000000-0000-0000-0000-0000000000b3'), 're-invited: Dan is back');
select 'ALL MEMBER AND GUEST TESTS PASSED';
rollback;
