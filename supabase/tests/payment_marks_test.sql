-- Entry-fee and payout marks (local only).
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','admin@x.test','{"first_name":"Ada","last_name":"Admin"}'),
 ('00000000-0000-0000-0000-0000000000d1','org@x.test','{"first_name":"Oz","last_name":"Org"}'),
 ('00000000-0000-0000-0000-0000000000b1','g1@x.test','{"first_name":"Gus","last_name":"One"}'),
 ('00000000-0000-0000-0000-0000000000c3','c3@x.test','{"first_name":"Cy","last_name":"Out"}');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a1';  -- club admin
select public.ensure_upcoming_games();
create temp table t_g as select id from public.games where not is_demo and series_id = (select id from public.game_series where name = 'Sunday Game') order by game_date limit 1;
grant select on t_g to authenticated;
insert into public.registrations (game_id, user_id) select id, '00000000-0000-0000-0000-0000000000b1' from t_g;
insert into public.organizer_assignments (game_id, user_id) select id, '00000000-0000-0000-0000-0000000000d1' from t_g;
create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u)::text, true); $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end;
  raise exception 'FAIL: % was allowed', label;
end $$;
set local role authenticated;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.expect_fail($q$select public.set_entry_paid((select id from t_g), '00000000-0000-0000-0000-0000000000b1', true)$q$, 'golfer marks own entry paid');
select pg_temp.expect_fail($q$insert into public.payment_marks (game_id, user_id, entry_paid_at) select id, '00000000-0000-0000-0000-0000000000b1', now() from t_g$q$, 'golfer writes table directly');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
select pg_temp.expect_fail($q$select public.set_entry_paid((select id from t_g), '00000000-0000-0000-0000-0000000000c3', true)$q$, 'mark someone not in the game');
select public.set_entry_paid((select id from t_g), '00000000-0000-0000-0000-0000000000b1', true);
do $$ begin
  if not exists (select 1 from public.payment_marks where entry_paid_by = '00000000-0000-0000-0000-0000000000d1' and entry_paid_at is not null) then raise exception 'FAIL: organizer mark'; end if;
  raise notice 'PASS: organizer marks entry paid';
end $$;
select pg_temp.expect_fail($q$select public.set_paid_out((select id from t_g), '00000000-0000-0000-0000-0000000000b1', true)$q$, 'paid out before results are official');

-- golfer can read the marks
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
do $$ begin
  if (select count(*) from public.payment_marks) <> 1 then raise exception 'FAIL: golfer cannot read marks'; end if;
  raise notice 'PASS: everyone can read marks';
end $$;

-- after the game is final, admin marks paid out, then un-marks entry fee
reset role;
update public.games set state = 'finalized' where id = (select id from t_g);
insert into public.participants (game_id, user_id) select id, '00000000-0000-0000-0000-0000000000b1' from t_g;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.set_paid_out((select id from t_g), '00000000-0000-0000-0000-0000000000b1', true);
select public.set_entry_paid((select id from t_g), '00000000-0000-0000-0000-0000000000b1', false);
do $$ begin
  if not exists (select 1 from public.payment_marks where paid_out_at is not null and entry_paid_at is null) then raise exception 'FAIL: admin marks'; end if;
  raise notice 'PASS: admin marks paid out and can undo entry fee';
end $$;
rollback;
