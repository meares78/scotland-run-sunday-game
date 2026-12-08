-- Game days are club settings: any club can play on any day of the week (one game per day for now).
-- settings.game_days = [{"day": 0-6 (0 = Sunday), "name": "Sunday Game"}, ...]; settings.main_day = one of those days.
-- Publishing makes game_series match: new days are created (copying the main day's course, rules and
-- timing), days taken out are switched off (kept for history), and primary_series_id follows main_day.

alter table public.game_series add column active boolean not null default true;
comment on column public.game_series.active is 'Off = no new games are scheduled; past games and results stay.';
create unique index game_series_one_per_day on public.game_series (club_id, day_of_week) where active;

-- describe today's days in each club's settings (same meaning, new shape)
update public.clubs c set settings = c.settings
  || jsonb_build_object('game_days', (select jsonb_agg(jsonb_build_object('day', s.day_of_week, 'name', s.name) order by (s.day_of_week + 6) % 7)
                                        from public.game_series s where s.club_id = c.id and s.active))
  || jsonb_build_object('main_day', (select s.day_of_week from public.game_series s where s.id::text = c.settings ->> 'primary_series_id'))
 where exists (select 1 from public.game_series s where s.club_id = c.id);
update public.club_config_versions v set settings = c.settings
  from public.clubs c where c.id = v.club_id and v.status = 'published';

-- ------------------------------------------------------------------ validation
create or replace function private.check_club_settings(p_club uuid, p_time_zone text, s jsonb)
returns void language plpgsql stable security definer set search_path = '' as $$
declare k text; v jsonb; d jsonb; v_days int[] := '{}';
begin
  if s is null or jsonb_typeof(s) <> 'object' then raise exception 'Settings must be an object'; end if;
  if not private.valid_time_zone(coalesce(p_time_zone, '')) then raise exception 'Unknown time zone: %', p_time_zone; end if;
  for k in select jsonb_object_keys(s) loop
    if k not in ('branding', 'primary_series_id', 'game_days', 'main_day', 'features', 'season') then raise exception 'Unknown setting: %', k; end if;
  end loop;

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

  -- game days (optional: older versions don't have them)
  if s ? 'game_days' then
    if jsonb_typeof(s -> 'game_days') <> 'array' or jsonb_array_length(s -> 'game_days') = 0 then raise exception 'Pick at least one game day'; end if;
    for d in select * from jsonb_array_elements(s -> 'game_days') loop
      if jsonb_typeof(d) <> 'object' or jsonb_typeof(d -> 'day') <> 'number' or (d ->> 'day') !~ '^[0-6]$' then raise exception 'A game day must be 0 (Sunday) to 6 (Saturday)'; end if;
      if (d ->> 'day')::int = any (v_days) then raise exception 'Each day of the week can only be listed once'; end if;
      v_days := v_days || (d ->> 'day')::int;
      if coalesce(btrim(d ->> 'name'), '') = '' or length(d ->> 'name') > 40 then raise exception 'Each game day needs a name (40 characters at most)'; end if;
      for k in select jsonb_object_keys(d) loop
        if k not in ('day', 'name') then raise exception 'Unknown game day setting: %', k; end if;
      end loop;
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
    if k not in ('bets', 'team_bets', 'vegas', 'season') then raise exception 'Unknown feature: %', k; end if;
    if jsonb_typeof(v -> k) <> 'boolean' then raise exception 'features.% must be on or off', k; end if;
  end loop;

  v := coalesce(s -> 'season', '{}');
  if jsonb_typeof(v) <> 'object' then raise exception 'season must be an object'; end if;
  for k in select jsonb_object_keys(v) loop
    if k <> 'rank_by' then raise exception 'Unknown season setting: %', k; end if;
  end loop;
  if v ? 'rank_by' and v ->> 'rank_by' not in ('winnings', 'net') then raise exception 'Season ranking must be winnings or net'; end if;
end $$;

-- ------------------------------------------------------------------ make game_series match the settings
create or replace function private.sync_game_days(p_club uuid, s jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  d jsonb;
  v_day int;
  v_tpl public.game_series;
  v_id uuid;
  v_days int[] := array(select (x ->> 'day')::int from jsonb_array_elements(s -> 'game_days') x);
  v_today date := (now() at time zone private.club_tz(p_club))::date;
  v_short text[] := array['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
begin
  if not (s ? 'game_days') then return s; end if;
  -- new days copy the current main day (or any day) for course, rules and timing
  select * into v_tpl from public.game_series where club_id = p_club and active
   order by (id::text = s ->> 'primary_series_id') desc, sort_order limit 1;
  if v_tpl.id is null then
    select * into v_tpl from public.game_series where club_id = p_club order by sort_order limit 1;
  end if;
  if v_tpl.id is null then raise exception 'Add a course and rules for this club before choosing game days'; end if;

  -- days taken out: stop scheduling; remove their upcoming games nobody has touched
  for v_id in select id from public.game_series where club_id = p_club and active and not (day_of_week = any (v_days)) loop
    update public.game_series set active = false where id = v_id;
    delete from public.games g
     where g.series_id = v_id and not g.is_demo and g.state = 'registration_open' and g.game_date >= v_today
       and not exists (select 1 from public.registrations r where r.game_id = g.id)
       and not exists (select 1 from public.organizer_assignments o where o.game_id = g.id)
       and not exists (select 1 from public.bets b where b.game_id = g.id);
  end loop;

  for d in select * from jsonb_array_elements(s -> 'game_days') loop
    v_day := (d ->> 'day')::int;
    select id into v_id from public.game_series where club_id = p_club and day_of_week = v_day order by active desc, created_at limit 1;
    if v_id is not null then
      update public.game_series set active = true, name = btrim(d ->> 'name'), short_name = v_short[v_day + 1],
             sort_order = (v_day + 6) % 7 + 1 where id = v_id;   -- calendar order, Monday first
    else
      insert into public.game_series (club_id, name, short_name, course_id, day_of_week, default_rule_set_id, default_course_version_id,
                                      registration_close_offset, weeks_ahead, sort_order, default_format)
      values (p_club, btrim(d ->> 'name'), v_short[v_day + 1], v_tpl.course_id, v_day, v_tpl.default_rule_set_id, v_tpl.default_course_version_id,
              v_tpl.registration_close_offset, v_tpl.weeks_ahead, (v_day + 6) % 7 + 1, 'sunday_game')
      returning id into v_id;
    end if;
    perform public.ensure_upcoming_games(v_id);
  end loop;

  select id into v_id from public.game_series where club_id = p_club and active and day_of_week = (s ->> 'main_day')::int;
  return jsonb_set(s, '{primary_series_id}', to_jsonb(v_id::text));
end $$;

create or replace function public.publish_club_draft(p_club uuid, p_note text default null)
returns int language plpgsql security definer set search_path = '' as $$
declare d public.club_config_versions; v_settings jsonb;
begin
  if not private.is_club_admin(p_club) then raise exception 'Only a club admin can publish club settings'; end if;
  select * into d from public.club_config_versions where club_id = p_club and status = 'draft' for update;
  if not found then raise exception 'There''s no draft to publish'; end if;
  perform private.check_club_settings(p_club, d.time_zone, d.settings - 'primary_series_id');
  perform set_config('app.audit_reason', 'Published club settings version ' || d.version, true);
  -- time zone first, so new games are scheduled in it
  update public.clubs set time_zone = d.time_zone where id = p_club;
  v_settings := private.sync_game_days(p_club, d.settings);
  perform private.check_club_settings(p_club, d.time_zone, v_settings);
  update public.club_config_versions set status = 'archived' where club_id = p_club and status = 'published';
  update public.club_config_versions
     set status = 'published', settings = v_settings, published_by = (select auth.uid()), published_at = now(),
         note = coalesce(nullif(btrim(p_note), ''), note)
   where id = d.id;
  update public.clubs
     set settings = v_settings, name = btrim(v_settings -> 'branding' ->> 'club_name')
   where id = p_club;
  return d.version;
end $$;

-- drafts are checked without the stored series id (publishing sets it)
create or replace function public.save_club_draft(p_club uuid, p_time_zone text, p_settings jsonb, p_note text default null)
returns int language plpgsql security definer set search_path = '' as $$
declare v_version int; v_pub int; v_settings jsonb := p_settings;
begin
  if not private.is_club_admin(p_club) then raise exception 'Only a club admin can change club settings'; end if;
  if v_settings ? 'game_days' then v_settings := v_settings - 'primary_series_id'; end if;
  perform private.check_club_settings(p_club, p_time_zone, v_settings);
  select version into v_pub from public.club_config_versions where club_id = p_club and status = 'published';
  update public.club_config_versions
     set time_zone = p_time_zone, settings = v_settings, note = nullif(btrim(p_note), ''), updated_at = now(),
         created_by = (select auth.uid())
   where club_id = p_club and status = 'draft'
  returning version into v_version;
  if v_version is null then
    select coalesce(max(version), 0) + 1 into v_version from public.club_config_versions where club_id = p_club;
    insert into public.club_config_versions (club_id, version, status, time_zone, settings, note, based_on, created_by)
    values (p_club, v_version, 'draft', p_time_zone, v_settings, nullif(btrim(p_note), ''), v_pub, (select auth.uid()));
  end if;
  return v_version;
end $$;

-- only active days get new games
create or replace function public.ensure_upcoming_games(p_series uuid default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  s public.game_series;
  v_tz text;
  v_today date;
  v_first date;
  v_date date;
  v_created int := 0;
begin
  for s in select * from public.game_series where active and (p_series is null or id = p_series) loop
    v_tz := private.club_tz(s.club_id);
    v_today := (now() at time zone v_tz)::date;
    v_first := v_today + ((7 + s.day_of_week - extract(dow from v_today)::int) % 7);
    for i in 0 .. s.weeks_ahead - 1 loop
      v_date := v_first + i * 7;
      insert into public.games (series_id, game_date, course_version_id, rule_set_id, registration_closes_at, format)
      values (s.id, v_date, s.default_course_version_id, s.default_rule_set_id,
              (v_date::timestamp at time zone v_tz) - s.registration_close_offset, s.default_format)
      on conflict (series_id, game_date, is_demo) do nothing;
      if found then v_created := v_created + 1; end if;
    end loop;
  end loop;
  return v_created;
end $$;

revoke all on function private.sync_game_days(uuid, jsonb) from public, anon, authenticated;
