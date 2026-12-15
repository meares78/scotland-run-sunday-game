-- Each game day says when its sign-ups close: N days before the game, at a time of day (club time zone).
-- settings.game_days[].closes = {"days_before": 0-6, "time": "HH:MM"}. Publishing sets the day's
-- registration_close_offset and moves the close time of that day's upcoming games still open for sign-up
-- (only to a time still ahead; a field the organizer locked stays locked). Days without "closes" keep theirs.

-- minutes before the game date's midnight  <->  days before + time of day
create or replace function private.close_setting(p_offset interval) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('days_before', db, 'time', to_char(make_interval(mins => db * 1440 - m), 'HH24:MI'))
    from (select m, greatest(0, least(6, ceil(m / 1440.0)::int)) db
            from (select round(extract(epoch from p_offset) / 60)::int m) x) y
$$;
create or replace function private.close_offset(c jsonb) returns interval
language sql immutable set search_path = '' as $$
  select make_interval(days => (c ->> 'days_before')::int) - (c ->> 'time')::time::interval
$$;

create or replace function private.check_club_settings(p_club uuid, p_time_zone text, s jsonb)
returns void language plpgsql stable security definer set search_path = '' as $$
declare k text; v jsonb; d jsonb; v_days int[] := '{}'; v_keys text[] := '{}'; v_names text[] := '{}';
begin
  if s is null or jsonb_typeof(s) <> 'object' then raise exception 'Settings must be an object'; end if;
  if not private.valid_time_zone(coalesce(p_time_zone, '')) then raise exception 'Unknown time zone: %', p_time_zone; end if;
  for k in select jsonb_object_keys(s) loop
    if k not in ('branding', 'primary_series_id', 'game_days', 'main_day', 'features', 'season', 'formats') then raise exception 'Unknown setting: %', k; end if;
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

create or replace function private.sync_close_times(p_club uuid, s jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare d jsonb; v_series public.game_series; v_off interval; v_tz text := private.club_tz(p_club);
begin
  for d in select * from jsonb_array_elements(coalesce(s -> 'game_days', '[]')) loop
    continue when not (d ? 'closes');
    v_off := private.close_offset(d -> 'closes');
    select * into v_series from public.game_series where club_id = p_club and active and day_of_week = (d ->> 'day')::int;
    continue when v_series.id is null;
    if v_series.registration_close_offset is distinct from v_off then
      update public.game_series set registration_close_offset = v_off where id = v_series.id;
      perform analytics.emit('signup_close_changed', 'close:' || v_series.id || ':' || extract(epoch from now())::bigint, p_club, null, null,
        jsonb_build_object('days_before', (d -> 'closes' ->> 'days_before')::int, 'hour', split_part(d -> 'closes' ->> 'time', ':', 1)::int),
        now(), 'server', (select auth.uid()), 'club_settings');
    end if;
    -- upcoming games still open for sign-up follow, if the new close time is still ahead
    update public.games g
       set registration_closes_at = (g.game_date::timestamp at time zone v_tz) - v_off
     where g.series_id = v_series.id and not g.is_demo and g.state = 'registration_open' and g.finalized_at is null
       and (g.game_date::timestamp at time zone v_tz) - v_off > now()
       and g.registration_closes_at is distinct from (g.game_date::timestamp at time zone v_tz) - v_off;
  end loop;
end $$;
revoke all on function private.sync_close_times(uuid, jsonb), private.close_setting(interval), private.close_offset(jsonb) from public, anon, authenticated;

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
  perform private.sync_formats(p_club, v_settings);
  perform private.sync_close_times(p_club, v_settings);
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

-- today's close times, written into the live settings and any draft so the form shows them
update public.club_config_versions v
   set settings = jsonb_set(v.settings, '{game_days}', (
         select jsonb_agg(case when gd ? 'closes' or gs.id is null then gd else gd || jsonb_build_object('closes', private.close_setting(gs.registration_close_offset)) end order by o)
           from jsonb_array_elements(v.settings -> 'game_days') with ordinality t(gd, o)
           left join public.game_series gs on gs.club_id = v.club_id and gs.active and gs.day_of_week = (gd ->> 'day')::int))
 where v.status in ('published', 'draft') and jsonb_typeof(v.settings -> 'game_days') = 'array';
update public.clubs c set settings = v.settings from public.club_config_versions v
 where v.club_id = c.id and v.status = 'published' and c.settings ? 'game_days';

insert into analytics.event_registry (name, category, source, meaningful, organizer, feature_key, required_props, description) values
('signup_close_changed', 'admin', 'server', true, true, 'club_settings', '{days_before,hour}', 'An admin published a new sign-up close time for a game day.')
on conflict (name) do nothing;
update analytics.features set use_events = (select array_agg(distinct e) from unnest(use_events || '{signup_close_changed}'::text[]) e) where key = 'club_settings';
