-- Resetting the test game also clears its practice exchange offers (they would otherwise block removing the old test game).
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

  -- exchange activity on the test game is practice data: clear it so the old test game can be removed
  delete from public.exchange_events where offer_id in (select o.id from public.exchange_offers o join public.games g on g.id = o.game_id where g.is_demo);
  delete from public.exchange_ledger where offer_id in (select o.id from public.exchange_offers o join public.games g on g.id = o.game_id where g.is_demo);
  delete from public.exchange_offers where game_id in (select id from public.games where is_demo);
  delete from public.games where is_demo;

  select id, game_date into v_source, v_date from public.games
   where not is_demo and series_id = v_series.id and state not in ('cancelled', 'finalized') and game_date >= v_today
   order by game_date limit 1;
  v_date := coalesce(v_date, v_today + ((7 - extract(dow from v_today)::int) % 7));

  insert into public.games (series_id, game_date, course_version_id, rule_set_id, registration_closes_at, is_demo, format)
  values (v_series.id, v_date, v_series.default_course_version_id, v_series.default_rule_set_id,
          (v_date::timestamp at time zone 'America/New_York'), true, 'sunday_game')
  returning id into v_game;

  insert into public.registrations (game_id, user_id, added_by)
  select v_game, r.user_id, v_uid from public.registrations r
   where r.game_id = v_source and r.status = 'registered';
  insert into public.registrations (game_id, user_id, added_by)
  values (v_game, v_uid, v_uid) on conflict (game_id, user_id) do nothing;

  insert into public.organizer_assignments (game_id, user_id, assigned_by) values (v_game, v_uid, v_uid);
  return v_game;
end $$;
