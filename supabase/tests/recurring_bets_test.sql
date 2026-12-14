-- Recurring 1v1 bets (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000f1','r1@x.test','{"first_name":"Ray","last_name":"One"}'),
 ('00000000-0000-0000-0000-0000000000f2','r2@x.test','{"first_name":"Rob","last_name":"Two"}'),
 ('00000000-0000-0000-0000-0000000000f3','r3@x.test','{"first_name":"Rex","last_name":"Three"}');
select public.ensure_upcoming_games();
create temp table t_w as select id, row_number() over (order by game_date) as n from public.games
  where not is_demo and format = 'sunday_game' and game_date > current_date + 1 order by game_date limit 3;
grant select on t_w to authenticated;
create function pg_temp.w(i int) returns uuid language sql as $$ select id from t_w where n = i $$;
create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end;
  raise exception 'FAIL: % was allowed', label;
end $$;
create function pg_temp.pair_bets(i int) returns bigint language sql as $$
  select count(*) from public.bets where game_id = pg_temp.w(i) and status = 'accepted'
    and least(proposer_id, opponent_id) = '00000000-0000-0000-0000-0000000000f1' and greatest(proposer_id, opponent_id) = '00000000-0000-0000-0000-0000000000f2' $$;
create temp table t_ids (k text primary key, id uuid);
grant all on t_ids to authenticated;
set local role authenticated;

-- week 1: both sign up, Ray offers a recurring net bet, Rob counters, Ray accepts
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1'); insert into public.registrations (game_id, user_id) values (pg_temp.w(1), '00000000-0000-0000-0000-0000000000f1');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2'); insert into public.registrations (game_id, user_id) values (pg_temp.w(1), '00000000-0000-0000-0000-0000000000f2');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
insert into t_ids select 'b1', public.propose_bet(pg_temp.w(1), '00000000-0000-0000-0000-0000000000f2', 'net', 500, 500, 500, 100, 'Every week', true);
select pg_temp.check((select count(*) from public.standing_bets) = 0, 'an offer alone doesn''t start anything');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2');
select public.respond_bet((select id from t_ids where k = 'b1'), 'counter', 'net', 1000, 1000, 1000, 100);
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
select public.respond_bet((select id from t_ids where k = 'b1'), 'accept');
select pg_temp.check((select count(*) from public.standing_bets where status = 'active' and front_cents = 1000 and kind = 'net') = 1, 'accepting starts the recurring bet on the final (countered) terms');
select pg_temp.check((select standing_bet_id from public.bets where id = (select id from t_ids where k = 'b1')) is not null, 'this week''s bet is linked to it');
select pg_temp.check(pg_temp.pair_bets(1) = 1, 'no duplicate for the week it was agreed');

-- week 2: created, already accepted, once the second golfer signs up
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1'); insert into public.registrations (game_id, user_id) values (pg_temp.w(2), '00000000-0000-0000-0000-0000000000f1');
select pg_temp.check(pg_temp.pair_bets(2) = 0, 'nothing until both are in');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2'); insert into public.registrations (game_id, user_id) values (pg_temp.w(2), '00000000-0000-0000-0000-0000000000f2');
select pg_temp.check(pg_temp.pair_bets(2) = 1, 'both signed up: the bet is on automatically');
select pg_temp.check((select front_cents = 1000 and birdie_cents = 100 and kind = 'net' and recurring from public.bets where game_id = pg_temp.w(2) and status = 'accepted'), 'same terms every week');
-- re-registering doesn't duplicate
update public.registrations set status = 'withdrawn' where game_id = pg_temp.w(2) and user_id = '00000000-0000-0000-0000-0000000000f2';
update public.registrations set status = 'registered' where game_id = pg_temp.w(2) and user_id = '00000000-0000-0000-0000-0000000000f2';
select pg_temp.check((select count(*) from public.bets where game_id = pg_temp.w(2) and standing_bet_id is not null) = 1, 'signing up again doesn''t add a second bet');

-- outsiders can't stop it; either golfer can; future weeks only
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f3');
select pg_temp.expect_fail($q$select public.stop_standing_bet((select id from public.standing_bets limit 1))$q$, 'someone else stops the recurring bet');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2');
select public.stop_standing_bet((select id from public.standing_bets limit 1));
select pg_temp.check(pg_temp.pair_bets(2) = 1, 'stopping leaves this week''s bet in place');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1'); insert into public.registrations (game_id, user_id) values (pg_temp.w(3), '00000000-0000-0000-0000-0000000000f1');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2'); insert into public.registrations (game_id, user_id) values (pg_temp.w(3), '00000000-0000-0000-0000-0000000000f2');
select pg_temp.check(pg_temp.pair_bets(3) = 0, 'after stopping, later weeks have no automatic bet');

-- an ordinary (one-week) bet never recurs
reset role;
select pg_temp.check((select count(*) from analytics.events where event_name in ('recurring_bet_started', 'recurring_bet_stopped')) = 2, 'start and stop are measured');
do $$ begin raise notice 'ALL RECURRING BET TESTS PASSED'; end $$;
rollback;
