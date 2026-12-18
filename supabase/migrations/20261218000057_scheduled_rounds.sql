-- Rounds on set dates (a golf trip, or any one-off round). An admin schedules each round: date, tee time,
-- course and format. Each round is a normal game, so sign-ups, groups, scoring, results, bets and the exchange
-- all work unchanged. Two rounds on one day (36 holes) are fine. Rounds never repeat weekly.
-- settings.trip = {"name": "Reunion 2027"} makes the club a trip: its home page shows the trip's rounds
-- instead of weekly game days. Universal: any club can schedule a one-off round.

alter table public.games add column label text check (label is null or length(label) <= 60);
alter table public.games add column tee_time time;
comment on column public.games.label is 'Shown with the date for scheduled rounds, e.g. "Watson" (the course).';

create or replace function private.check_club_settings(p_club uuid, p_time_zone text, s jsonb)
returns void language plpgsql stable security definer set search_path = '' as $$
declare k text; v jsonb; d jsonb; v_days int[] := '{}'; v_keys text[] := '{}'; v_names text[] := '{}';
begin
  if s is null or jsonb_typeof(s) <> 'object' then raise exception 'Settings must be an object'; end if;
  if not private.valid_time_zone(coalesce(p_time_zone, '')) then raise exception 'Unknown time zone: %', p_time_zone; end if;
  for k in select jsonb_object_keys(s) loop
    if k not in ('branding', 'primary_series_id', 'game_days', 'main_day', 'features', 'season', 'formats', 'trip') then raise exception 'Unknown setting: %', k; end if;
  end loop;
  -- trip: rounds on set dates (Admin → Schedule) instead of weekly game days
  if s ? 'trip' and (jsonb_typeof(s -> 'trip') <> 'object' or coalesce(btrim(s -> 'trip' ->> 'name'), '') = '' or length(s -> 'trip' ->> 'name') > 60
     or exists (select 1 from jsonb_object_keys(s -> 'trip') x where x <> 'name')) then
    raise exception 'A trip needs a name (60 characters at most)';
  end if;

  v := coalesce(s -> 'branding', '{}');
  if jsonb_typeof(v) <> 'object' then raise exception 'branding must be an object'; end if;
  for k in select jsonb_object_keys(v) loop
    if k not in ('club_name', 'app_name', 'full_name', 'description') then raise exception 'Unknown branding setting: %', k; end if;
    if jsonb_typeof(v -> k) <> 'string' then raise exception 'branding.% must be text', k; end if;
  end loop;
  if coalesce(btrim(v ->> 'club_name'), '') = '' then raise exception 'The club needs a name'; end if;
  if length(v ->> 'club_name') > 60 or length(coalesce(v ->> 'app_name', '')) > 30
     or length(coalesce(v ->> 'full_name', '')) > 80 or length(coalesce(v ->> 'description', '')) > 200 then
    raise exception 'A name or description is too long';
  end if;

  -- formats: the games this club plays, each with its own rules
  if s ? 'formats' then
    if jsonb_typeof(s -> 'formats') <> 'array' or jsonb_array_length(s -> 'formats') = 0 then raise exception 'Add at least one format'; end if;
    if jsonb_array_length(s -> 'formats') > 12 then raise exception 'At most 12 formats'; end if;
    for d in select * from jsonb_array_elements(s -> 'formats') loop
      if jsonb_typeof(d) <> 'object' or coalesce(d ->> 'key', '') !~ '^[a-z0-9][a-z0-9-]{0,29}$' then raise exception 'Each format needs a short key (letters, numbers, dashes)'; end if;
      if (d ->> 'key') = any (v_keys) then raise exception 'Two formats share the key %', d ->> 'key'; end if;
      v_keys := v_keys || (d ->> 'key');
      if coalesce(btrim(d ->> 'name'), '') = '' or length(d ->> 'name') > 40 then raise exception 'Each format needs a name (40 characters at most)'; end if;
      if lower(btrim(d ->> 'name')) = any (v_names) then raise exception 'Two formats are called %', d ->> 'name'; end if;
      v_names := v_names || lower(btrim(d ->> 'name'));
      for k in select jsonb_object_keys(d) loop
        if k not in ('key', 'name', 'rules') then raise exception 'Unknown format setting: %', k; end if;
      end loop;
      perform private.check_club_rules(coalesce(d -> 'rules', '{}'));
    end loop;
  end if;

  -- game days (optional: older versions don't have them)
  if s ? 'game_days' then
    if jsonb_typeof(s -> 'game_days') <> 'array' or jsonb_array_length(s -> 'game_days') = 0 then raise exception 'Pick at least one game day'; end if;
    for d in select * from jsonb_array_elements(s -> 'game_days') loop
      if jsonb_typeof(d) <> 'object' or jsonb_typeof(d -> 'day') <> 'number' or (d ->> 'day') !~ '^[0-6]$' then raise exception 'A game day must be 0 (Sunday) to 6 (Saturday)'; end if;
      if (d ->> 'day')::int = any (v_days) then raise exception 'Each day of the week can only be listed once'; end if;
      v_days := v_days || (d ->> 'day')::int;
      if coalesce(btrim(d ->> 'name'), '') = '' or length(d ->> 'name') > 40 then raise exception 'Each game day needs a name (40 characters at most)'; end if;
      for k in select jsonb_object_keys(d) loop
        if k not in ('day', 'name', 'format', 'closes') then raise exception 'Unknown game day setting: %', k; end if;
      end loop;
      -- closes: when sign-ups close, as days before the game and a time of day in the club's time zone
      if d ? 'closes' then
        if jsonb_typeof(d -> 'closes') <> 'object'
           or jsonb_typeof(d -> 'closes' -> 'days_before') <> 'number' or (d -> 'closes' ->> 'days_before') !~ '^[0-6]$'
           or coalesce(d -> 'closes' ->> 'time', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
           or exists (select 1 from jsonb_object_keys(d -> 'closes') x where x not in ('days_before', 'time')) then
          raise exception '% needs a sign-up close of 0 to 6 days before, at a time like 18:00', d ->> 'name';
        end if;
      end if;
      -- format: one of the club's formats, or null = the day's own game (not scored in the app)
      if d ? 'format' and jsonb_typeof(d -> 'format') <> 'null' and not ((d ->> 'format') = any (v_keys)) then
        raise exception '% uses a format that isn''t set up', d ->> 'name';
      end if;
    end loop;
    if not (s ? 'main_day') or jsonb_typeof(s -> 'main_day') <> 'number' or not ((s ->> 'main_day')::int = any (v_days)) then
      raise exception 'The main game day must be one of the game days';
    end if;
  elsif s ? 'main_day' then
    raise exception 'The main game day must be one of the game days';
  end if;
  -- primary_series_id is set by publishing; older versions carry it
  if s ? 'primary_series_id' and not exists (
       select 1 from public.game_series where id::text = s ->> 'primary_series_id' and club_id = p_club) then
    raise exception 'The main game day must be one of this club''s days';
  end if;

  v := coalesce(s -> 'features', '{}');
  if jsonb_typeof(v) <> 'object' then raise exception 'features must be an object'; end if;
  for k in select jsonb_object_keys(v) loop
    if k not in ('bets', 'team_bets', 'vegas', 'season', 'leo', 'leo18', 'side_rounds', 'live_scoring') then raise exception 'Unknown feature: %', k; end if;
    if jsonb_typeof(v -> k) <> 'boolean' then raise exception 'features.% must be on or off', k; end if;
  end loop;

  v := coalesce(s -> 'season', '{}');
  if jsonb_typeof(v) <> 'object' then raise exception 'season must be an object'; end if;
  for k in select jsonb_object_keys(v) loop
    if k <> 'rank_by' then raise exception 'Unknown season setting: %', k; end if;
  end loop;
  if v ? 'rank_by' and v ->> 'rank_by' not in ('winnings', 'net') then raise exception 'Season ranking must be winnings or net'; end if;
end $$;

-- each slot is an inactive day record (one per weekday it's needed on), so the weekly calendar never fills it;
-- a second round on the same date takes the next slot for that weekday
create or replace function private.round_series(p_club uuid, p_date date, p_course uuid, p_rule_set uuid, p_cv uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; n int := 0; v_dow int := extract(dow from p_date)::int;
  v_day text := (array['Sun','Mon','Tue','Wed','Thu','Fri','Sat'])[extract(dow from p_date)::int + 1];
begin
  loop
    n := n + 1;
    v_id := null;
    select id into v_id from public.game_series where club_id = p_club and name = 'Scheduled round ' || v_day || ' ' || n;
    if v_id is null then
      insert into public.game_series (club_id, name, short_name, course_id, day_of_week, default_rule_set_id, default_course_version_id, active, sort_order, weeks_ahead)
      values (p_club, 'Scheduled round ' || v_day || ' ' || n, 'Round', p_course, v_dow, p_rule_set, p_cv, false, 100 + v_dow * 10 + n, 0)
      returning id into v_id;
      return v_id;
    end if;
    if not exists (select 1 from public.games where series_id = v_id and game_date = p_date and not is_demo) then return v_id; end if;
  end loop;
end $$;

create or replace function public.add_round(p_club uuid, p_date date, p_tee_time time, p_course_version uuid, p_format_key text,
  p_label text default null, p_sign_up_all boolean default true) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_cv public.course_versions; v_rs uuid; v_tz text := private.club_tz(p_club); v_game uuid; v_start timestamptz;
begin
  if not (private.is_club_admin(p_club) or private.is_platform_owner()) then raise exception 'Only a club admin can schedule rounds'; end if;
  select * into v_cv from public.course_versions where id = p_course_version and club_id = p_club;
  if v_cv.id is null then raise exception 'Pick one of the club''s courses'; end if;
  select id into v_rs from public.rule_sets where club_id = p_club and format_key = p_format_key order by version desc limit 1;
  if v_rs is null then raise exception 'Pick one of the club''s formats'; end if;
  if p_date is null then raise exception 'Pick a date'; end if;
  -- no tee time yet: sign-ups close at 7 AM that day (set the time later; the organizer can lock the field sooner)
  v_start := (p_date + coalesce(p_tee_time, time '07:00'))::timestamp at time zone v_tz;
  if v_start < now() then raise exception 'That tee time has passed'; end if;
  insert into public.games (series_id, game_date, course_version_id, rule_set_id, registration_closes_at, format, label, tee_time, format_chosen, club_id)
  values (private.round_series(p_club, p_date, v_cv.course_id, v_rs, v_cv.id), p_date, v_cv.id, v_rs, v_start, 'sunday_game',
          coalesce(nullif(btrim(p_label), ''), (select name from public.courses where id = v_cv.course_id)), p_tee_time, true, p_club)
  returning id into v_game;
  if p_sign_up_all then
    insert into public.registrations (game_id, user_id, club_id, added_by)
    select v_game, m.user_id, p_club, (select auth.uid())
      from public.club_members m join public.profiles p on p.id = m.user_id
     where m.club_id = p_club and m.status = 'active' and not coalesce(p.is_guest, false) and not coalesce(p.is_demo, false)
    on conflict do nothing;
  end if;
  perform analytics.emit('round_scheduled', 'round:' || v_game, p_club, (select auth.uid()), v_game,
    jsonb_build_object('signed_up_all', p_sign_up_all), now(), 'server', (select auth.uid()), 'scheduled_rounds');
  return v_game;
end $$;

-- take a round off the schedule, before anyone has a score
create or replace function public.remove_round(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare g public.games;
begin
  select * into g from public.games where id = p_game;
  if g.id is null or not (private.is_club_admin(g.club_id) or private.is_platform_owner()) then raise exception 'Only a club admin can change the schedule'; end if;
  if not exists (select 1 from public.game_series s where s.id = g.series_id and not s.active and s.name like 'Scheduled round %') then
    raise exception 'Only scheduled rounds can be removed here';
  end if;
  if exists (select 1 from public.hole_scores h join public.scorecards c on c.id = h.scorecard_id where c.game_id = p_game) then
    raise exception 'This round has scores, so it stays';
  end if;
  if exists (select 1 from public.bets where game_id = p_game and status in ('offered', 'accepted')) then
    raise exception 'Cancel the bets on this round first';
  end if;
  perform set_config('app.audit_reason', 'Removed a scheduled round', true);
  perform analytics.emit('round_removed', 'round-removed:' || p_game, g.club_id, (select auth.uid()), null,
    '{}', now(), 'server', (select auth.uid()), 'scheduled_rounds');
  delete from public.games where id = p_game;
end $$;

-- set or change a scheduled round's tee time before it's played (sign-ups then close at it, if still open)
create or replace function public.set_round_time(p_game uuid, p_tee_time time)
returns void language plpgsql security definer set search_path = '' as $$
declare g public.games; v_close timestamptz;
begin
  select * into g from public.games where id = p_game for update;
  if g.id is null or not (private.is_club_admin(g.club_id) or private.is_platform_owner()) then raise exception 'Only a club admin can change the schedule'; end if;
  if not exists (select 1 from public.game_series s where s.id = g.series_id and s.name like 'Scheduled round %') then raise exception 'Only scheduled rounds can be changed here'; end if;
  if g.state not in ('registration_open', 'registration_closed', 'groups_published', 'ready_to_play') then raise exception 'This round has started'; end if;
  v_close := (g.game_date + coalesce(p_tee_time, time '07:00'))::timestamp at time zone private.club_tz(g.club_id);
  update public.games set tee_time = p_tee_time,
         registration_closes_at = case when state = 'registration_open' then v_close else registration_closes_at end
   where id = p_game;
end $$;

revoke all on function public.set_round_time(uuid, time) from public, anon;
grant execute on function public.set_round_time(uuid, time) to authenticated;

revoke all on function public.add_round(uuid, date, time, uuid, text, text, boolean), public.remove_round(uuid) from public, anon;
grant execute on function public.add_round(uuid, date, time, uuid, text, text, boolean), public.remove_round(uuid) to authenticated;
revoke all on function private.round_series(uuid, date, uuid, uuid, uuid) from public, anon, authenticated;

insert into analytics.features (key, name, category, eligibility, released_on, use_events, view_screens, sort, description) values
('scheduled_rounds', 'Scheduled rounds and trips', 'Game day', 'admin', current_date, '{round_scheduled}', '{admin_schedule}', 102,
 'Admins schedule rounds on set dates (a trip, or a one-off round). Success: trip rounds played to official results.')
on conflict (key) do nothing;

insert into analytics.event_registry (name, category, source, meaningful, organizer, feature_key, required_props, description) values
('round_scheduled', 'games', 'server', true, true, 'scheduled_rounds', '{signed_up_all}', 'An admin put a round on the calendar for a set date (a trip or one-off).'),
('round_removed', 'games', 'server', true, true, 'scheduled_rounds', '{}', 'An admin took a scheduled round off the calendar before it was played.')
on conflict (name) do nothing;
