-- Permission tests. Run against a database with the migrations applied (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-00000000000a','admin@x.test','{"first_name":"Ada","last_name":"Admin"}'),
 ('00000000-0000-0000-0000-00000000000b','org@x.test','{"first_name":"Olly","last_name":"Organizer"}'),
 ('00000000-0000-0000-0000-00000000000c','keeper@x.test','{"first_name":"Kim","last_name":"Keeper"}'),
 ('00000000-0000-0000-0000-00000000000d','golfer@x.test','{"first_name":"Gus","last_name":"Golfer"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-00000000000a';  -- club admin
select public.ensure_upcoming_games();
create temp table t_game as select id from public.games where state = 'registration_open' and registration_closes_at > now() + interval '1 day' and format = 'sunday_game' order by game_date limit 1;
grant select on t_game to authenticated;
create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then raise notice 'PASS (blocked): %', label; return; end;
  raise exception 'FAIL: % was allowed', label;
end $$;

set local role authenticated;

-- 1. golfer registers self
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
insert into public.registrations (game_id, user_id) select id, '00000000-0000-0000-0000-00000000000d' from t_game;
select 'PASS: golfer registered self';
-- 2. golfer cannot register someone else
select pg_temp.expect_fail($q$insert into public.registrations (game_id, user_id) select id, '00000000-0000-0000-0000-00000000000c' from t_game$q$, 'register another golfer');
-- 3. golfer cannot edit course data or read audit log
select pg_temp.expect_fail($q$insert into public.courses (name) values ('Fake')$q$, 'golfer edits courses');
do $$ begin if (select count(*) from public.audit_log) <> 0 then raise exception 'FAIL: golfer read audit log'; end if; end $$;
select 'PASS: golfer sees no audit rows';

-- 4. organizer volunteers; a second volunteer is refused
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
insert into public.organizer_assignments (game_id, user_id) select id, '00000000-0000-0000-0000-00000000000b' from t_game;
select 'PASS: organizer volunteered';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.expect_fail($q$insert into public.organizer_assignments (game_id, user_id) select id, '00000000-0000-0000-0000-00000000000c' from t_game$q$, 'second organizer');

-- 5. organizer builds a group, assigns keeper, creates cards
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
insert into public.registrations (game_id, user_id, added_by) select id, '00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-00000000000b' from t_game;
create temp table t_ids as select gen_random_uuid() as grp, gen_random_uuid() as card_d, gen_random_uuid() as card_c;
insert into public.groups (id, game_id, name) select grp, (select id from t_game), 'Group 1' from t_ids;
insert into public.group_members (group_id, game_id, user_id) select grp, (select id from t_game), u::uuid from t_ids,
  unnest(array['00000000-0000-0000-0000-00000000000c','00000000-0000-0000-0000-00000000000d']) u;
select pg_temp.expect_fail($q$insert into public.group_members (group_id, game_id, user_id) select grp, (select id from t_game), '00000000-0000-0000-0000-00000000000d' from t_ids$q$, 'golfer in two groups');
insert into public.scorekeeper_assignments (group_id, user_id) select grp, '00000000-0000-0000-0000-00000000000c' from t_ids;
insert into public.scorecards (game_id, user_id, group_id) select (select id from t_game), '00000000-0000-0000-0000-00000000000d', grp from t_ids;
update t_ids set card_d = (select c.id from public.scorecards c where c.group_id = t_ids.grp and c.user_id = '00000000-0000-0000-0000-00000000000d');
select 'PASS: organizer set up group, scorekeeper, scorecard';

-- 6. scorekeeper enters a score; duplicate is ignored; stale edit is a conflict
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
do $$ declare r jsonb; c uuid := (select card_d from t_ids); m uuid := gen_random_uuid(); begin
  r := public.save_hole_score(c, 1::smallint, 5::smallint, 0, m);
  if r->>'status' <> 'applied' then raise exception 'FAIL apply %', r; end if;
  r := public.save_hole_score(c, 1::smallint, 5::smallint, 0, m);
  if r->>'status' <> 'duplicate' then raise exception 'FAIL duplicate %', r; end if;
  r := public.save_hole_score(c, 1::smallint, 6::smallint, 1, gen_random_uuid());
  if r->>'status' <> 'applied' or (r->>'version')::int <> 2 then raise exception 'FAIL update %', r; end if;
  r := public.save_hole_score(c, 1::smallint, 4::smallint, 1, gen_random_uuid());
  if r->>'status' <> 'conflict' or (r->>'gross')::int <> 6 then raise exception 'FAIL conflict %', r; end if;
  raise notice 'PASS: apply, duplicate, update, conflict';
end $$;

-- 7. a non-scorekeeper golfer cannot enter scores, by function or directly
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
select pg_temp.expect_fail($q$select public.save_hole_score((select card_d from t_ids), 2::smallint, 3::smallint, 0, gen_random_uuid())$q$, 'golfer enters score');
select pg_temp.expect_fail($q$insert into public.hole_scores (scorecard_id, hole_number, gross, last_mutation_id) select card_d, 2, 3, gen_random_uuid() from t_ids$q$, 'direct hole_scores insert');
do $$ begin
  update public.hole_scores set gross = 2;
  if exists (select 1 from public.hole_scores where gross = 2) then raise exception 'FAIL: direct update'; end if;
  raise notice 'PASS (blocked): direct hole_scores update';
end $$;

-- 8. golfer cannot write results or ledger
select pg_temp.expect_fail($q$insert into public.result_runs (game_id, official, engine_version, input_hash, result) select id, true, 'x', 'x', '{}' from t_game$q$, 'golfer writes results');
select pg_temp.expect_fail($q$insert into public.ledger_entries (game_id, user_id, kind, amount_cents, recorded_by) select id, '00000000-0000-0000-0000-00000000000d', 'winnings_paid', 100, '00000000-0000-0000-0000-00000000000d' from t_game$q$, 'golfer writes ledger');

-- 9. audit trail exists, visible to admin
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ begin
  if (select count(*) from public.audit_log where table_name = 'hole_scores') < 2 then raise exception 'FAIL: audit missing'; end if;
  raise notice 'PASS: admin sees hole score audit trail';
end $$;

-- 10. course version used by a game cannot be edited
select pg_temp.expect_fail($q$update public.tee_sets set slope = 140 where name = 'Black'$q$, 'edit locked course version');

-- 11. finalized game blocks score entry, even for organizer
reset role;
reset role;
do $$ declare u uuid; bad int; begin
  for u in select id from auth.users loop
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    select count(*) into bad from public.scorecards c
     where private.can_see_card(c.id) is distinct from (c.id = any (private.my_visible_card_ids()))
        or private.is_member(c.club_id) is distinct from (c.club_id = any (private.my_club_ids()));
    if bad > 0 then raise exception 'FAIL: fast card visibility differs for % on % card(s)', u, bad; end if;
  end loop;
  raise notice 'PASS: fast card visibility matches the per-card rule for every user (%)', 'during the game';
end $$;
update public.games set state = 'finalized' where id = (select id from t_game);
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect_fail($q$select public.save_hole_score((select card_d from t_ids), 3::smallint, 4::smallint, 0, gen_random_uuid())$q$, 'score entry after finalization');
reset role;
do $$ declare u uuid; bad int; begin
  for u in select id from auth.users loop
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    select count(*) into bad from public.scorecards c
     where private.can_see_card(c.id) is distinct from (c.id = any (private.my_visible_card_ids()))
        or private.is_member(c.club_id) is distinct from (c.club_id = any (private.my_club_ids()));
    if bad > 0 then raise exception 'FAIL: fast card visibility differs for % on % card(s)', u, bad; end if;
  end loop;
  raise notice 'PASS: fast card visibility matches the per-card rule for every user (%)', 'after finalizing';
end $$;
rollback;
