-- Game day: finalizing official results, and a resettable test (demo) game.

-- ---------------------------------------------------------------------
-- finalize_game: the organizer/admin records the official result.
-- The competition engine runs on the app server; this stores its output,
-- retires any earlier official run, and locks the game.
-- ---------------------------------------------------------------------
create or replace function public.finalize_game(
  p_game uuid, p_result jsonb, p_input_hash text, p_engine_version text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_id uuid;
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  if not private.can_manage_game(p_game) then raise exception 'Only the organizer can finalize this game'; end if;
  if private.game_is_locked(p_game) then raise exception 'This game is already final'; end if;
  if exists (
    select 1 from public.participants p
    left join public.scorecards c on c.game_id = p.game_id and c.user_id = p.user_id
    where p.game_id = p_game and p.status = 'active' and coalesce(c.status::text, '') <> 'submitted')
  then raise exception 'Every active golfer''s card must be submitted first'; end if;

  update public.result_runs set retired_at = now()
   where game_id = p_game and official and retired_at is null;
  insert into public.result_runs (game_id, official, engine_version, input_hash, result, created_by)
  values (p_game, true, p_engine_version, p_input_hash, p_result, v_uid)
  returning id into v_id;
  update public.games set state = 'finalized', finalized_at = now() where id = p_game;
  return v_id;
end $$;
revoke execute on function public.finalize_game(uuid, jsonb, text, text) from public, anon;
grant execute on function public.finalize_game(uuid, jsonb, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- reset_demo_game: admin only. Throws away the current test game and
-- makes a fresh one for the coming Sunday, copying the sign-ups of the
-- next real game. Test games never appear in real lists or history.
-- ---------------------------------------------------------------------
create or replace function public.reset_demo_game()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_series public.game_series;
  v_today date := (now() at time zone 'America/New_York')::date;
  v_date date;
  v_source uuid;
  v_game uuid;
begin
  if not private.is_admin() then raise exception 'Only an admin can reset the test game'; end if;
  select * into v_series from public.game_series where name = 'Sunday Game';

  delete from public.games where is_demo;

  v_date := v_today + ((7 - extract(dow from v_today)::int) % 7);
  select id into v_source from public.games
   where not is_demo and state <> 'cancelled' and game_date >= v_today
   order by game_date limit 1;

  insert into public.games (series_id, game_date, course_version_id, rule_set_id, registration_closes_at, is_demo)
  values (v_series.id, v_date, v_series.default_course_version_id, v_series.default_rule_set_id,
          (v_date::timestamp at time zone 'America/New_York'), true)
  returning id into v_game;

  insert into public.registrations (game_id, user_id, added_by)
  select v_game, r.user_id, v_uid from public.registrations r
   where r.game_id = v_source and r.status = 'registered';
  insert into public.registrations (game_id, user_id, added_by)
  values (v_game, v_uid, v_uid) on conflict (game_id, user_id) do nothing;

  insert into public.organizer_assignments (game_id, user_id, assigned_by) values (v_game, v_uid, v_uid);
  return v_game;
end $$;
revoke execute on function public.reset_demo_game() from public, anon;
grant execute on function public.reset_demo_game() to authenticated;

comment on function public.reset_demo_game() is 'Admin: replace the test game with a fresh copy of the next real game''s sign-ups.';
