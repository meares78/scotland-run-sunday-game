-- Formats: each club sets up the games it plays (low net / Stableford / better ball, with its own fees and
-- payout rules), gives each game day a usual format, and the organizer can pick any format for a given week
-- before groups go out. settings.formats = [{key, name, rules}], settings.game_days[].format = a key or null
-- (null = the day's own game, not scored in the app). Each format's rules live in versioned rule_sets.

alter table public.rule_sets add column format_key text;
update public.rule_sets set format_key = left(trim(both '-' from regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g')), 30);
alter table public.rule_sets alter column format_key set not null;
-- rules added without a key get one from their name
create or replace function private.rule_set_key() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.format_key is null then
    new.format_key := left(trim(both '-' from regexp_replace(lower(new.name), '[^a-z0-9]+', '-', 'g')), 30);
  end if;
  return new;
end $$;
create trigger ab_rule_set_key before insert on public.rule_sets for each row execute function private.rule_set_key();
alter table public.rule_sets drop constraint rule_sets_club_name_version_key;
alter table public.rule_sets add constraint rule_sets_club_format_version_key unique (club_id, format_key, version);

-- the organizer picked this week's format (otherwise games follow their day)
alter table public.games add column format_chosen boolean not null default false;
-- 2-man better ball: which pair in the group (4-man: the group is the team)
alter table public.group_members add column team smallint check (team between 1 and 4);

-- settings: rules -> formats; each day gets its format (days that weren't scored in the app stay that way)
create or replace function private.rules_to_formats(p_club uuid, s jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when s ? 'formats' or not (s ? 'rules') then s - 'rules' else
    (s - 'rules')
    || jsonb_build_object('formats', jsonb_build_array(jsonb_build_object(
         'key', r.format_key, 'name', r.name, 'rules', (s -> 'rules') || '{"format": {"kind": "stroke"}}'::jsonb)))
    || case when s ? 'game_days' then jsonb_build_object('game_days', (
         select jsonb_agg(d || jsonb_build_object('format',
                  case when exists (select 1 from public.game_series gs where gs.club_id = p_club and gs.active
                                      and gs.day_of_week = (d ->> 'day')::int and gs.default_format = 'sunday_game')
                       then to_jsonb(r.format_key) else 'null'::jsonb end) order by ord)
           from jsonb_array_elements(s -> 'game_days') with ordinality x(d, ord))) else '{}'::jsonb end
  end
  from public.rule_sets r
  join public.game_series gs on gs.default_rule_set_id = r.id
  where gs.club_id = p_club and gs.active
  order by (gs.id::text = s ->> 'primary_series_id') desc, gs.sort_order
  limit 1;
$$;
update public.clubs c set settings = coalesce(private.rules_to_formats(c.id, c.settings), c.settings);
update public.club_config_versions v set settings = coalesce(private.rules_to_formats(v.club_id, v.settings), v.settings);

-- ------------------------------------------------------------------ checks (mirror src/lib/clubConfig.ts)
create or replace function private.check_club_rules(r jsonb) returns void
language plpgsql immutable set search_path = '' as $$
declare k text; n numeric; f jsonb;
begin
  if jsonb_typeof(r) <> 'object' then raise exception 'rules must be an object'; end if;
  for k in select jsonb_object_keys(r) loop
    if k not in ('feeLowNetCents', 'feeLowGrossCents', 'feeSkinsCents', 'feeTwosCents', 'minPlayers', 'paidFraction', 'payoutLastToFirst',
                 'skinsBasis', 'skinsMaxToPar', 'twosParThreesOnly', 'allowancePct', 'minGolfersPerGroup', 'format') then
      raise exception 'Unknown rule: %', k;
    end if;
  end loop;
  foreach k in array array['feeLowNetCents', 'feeLowGrossCents', 'feeSkinsCents', 'feeTwosCents'] loop
    if r ? k then
      if jsonb_typeof(r -> k) <> 'number' then raise exception '% must be a number', k; end if;
      n := (r ->> k)::numeric;
      if n < 0 or n > 100000 or n % 100 <> 0 then raise exception 'Entry fees are whole dollars from $0 to $1,000'; end if;
    end if;
  end loop;
  if coalesce((r ->> 'feeLowNetCents')::numeric, 1) + coalesce((r ->> 'feeLowGrossCents')::numeric, 0) + coalesce((r ->> 'feeSkinsCents')::numeric, 1) + coalesce((r ->> 'feeTwosCents')::numeric, 1) <= 0 then
    raise exception 'At least one entry fee must be more than $0';
  end if;
  if r ? 'minPlayers' and (jsonb_typeof(r -> 'minPlayers') <> 'number' or (r ->> 'minPlayers')::numeric not between 2 and 60 or (r ->> 'minPlayers')::numeric % 1 <> 0) then
    raise exception 'The minimum field must be 2 to 60 golfers';
  end if;
  if r ? 'paidFraction' and (jsonb_typeof(r -> 'paidFraction') <> 'number' or (r ->> 'paidFraction')::numeric not between 0.05 and 0.5) then
    raise exception 'Places paid must be 5%% to 50%% of the field';
  end if;
  if r ? 'payoutLastToFirst' and (jsonb_typeof(r -> 'payoutLastToFirst') <> 'number' or (r ->> 'payoutLastToFirst')::numeric not between 0.05 and 1) then
    raise exception 'Last paid place must get 5%% to 100%% of first place';
  end if;
  if r ? 'skinsBasis' and r ->> 'skinsBasis' not in ('gross', 'net') then raise exception 'Skins are gross or net'; end if;
  if r ? 'skinsMaxToPar' and jsonb_typeof(r -> 'skinsMaxToPar') <> 'null' and r -> 'skinsMaxToPar' <> '-1'::jsonb then
    raise exception 'Skins either need a birdie or better, or any score can win';
  end if;
  if r ? 'twosParThreesOnly' and jsonb_typeof(r -> 'twosParThreesOnly') <> 'boolean' then raise exception 'Twos on par 3s only must be on or off'; end if;
  if r ? 'allowancePct' and (jsonb_typeof(r -> 'allowancePct') <> 'number' or (r ->> 'allowancePct')::numeric not between 50 and 100 or (r ->> 'allowancePct')::numeric % 1 <> 0) then
    raise exception 'Handicap allowance must be 50%% to 100%%';
  end if;
  if r ? 'minGolfersPerGroup' and (jsonb_typeof(r -> 'minGolfersPerGroup') <> 'number' or (r ->> 'minGolfersPerGroup')::numeric not between 1 and 4 or (r ->> 'minGolfersPerGroup')::numeric % 1 <> 0) then
    raise exception 'Golfers from the game per group must be 1 to 4';
  end if;
  -- the game: stroke (low net), Stableford or better ball
  if r ? 'format' then
    f := r -> 'format';
    if jsonb_typeof(f) <> 'object' or f ->> 'kind' not in ('stroke', 'stableford', 'better_ball') then raise exception 'Unknown game type'; end if;
    for k in select jsonb_object_keys(f) loop
      if k not in ('kind', 'basis', 'teamSize', 'ballsCount') then raise exception 'Unknown game setting: %', k; end if;
    end loop;
    if f ->> 'kind' = 'stroke' and f - 'kind' <> '{}'::jsonb then raise exception 'Low net takes no extra game settings'; end if;
    if f ->> 'kind' = 'stableford' and (f ->> 'basis' not in ('net', 'gross') or f - 'kind' - 'basis' <> '{}'::jsonb) then
      raise exception 'Stableford is net or gross';
    end if;
    if f ->> 'kind' = 'better_ball' then
      if f ->> 'basis' not in ('net', 'gross') then raise exception 'Better ball is net or gross'; end if;
      if jsonb_typeof(f -> 'teamSize') <> 'number' or (f ->> 'teamSize') not in ('2', '4') then raise exception 'Better ball teams are 2 or 4 golfers'; end if;
      if jsonb_typeof(f -> 'ballsCount') <> 'number' or (f ->> 'ballsCount')::numeric % 1 <> 0
         or (f ->> 'ballsCount')::int not between 1 and (f ->> 'teamSize')::int then
        raise exception 'Balls that count must be 1 to the team size';
      end if;
    end if;
    if f ->> 'kind' <> 'stroke' and coalesce((r ->> 'feeLowGrossCents')::numeric, 0) > 0 then
      raise exception 'A low gross pot goes with low net only';
    end if;
  end if;
end $$;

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
        if k not in ('day', 'name', 'format') then raise exception 'Unknown game day setting: %', k; end if;
      end loop;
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



-- ------------------------------------------------------------------ publishing formats
create or replace function private.sync_formats(p_club uuid, s jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  f jsonb;
  cur public.rule_sets;
  tpl public.rule_sets;
  v_id uuid;
  v_map jsonb := '{}';
  v_today date := (now() at time zone private.club_tz(p_club))::date;
  v_defaults constant jsonb := '{"allowancePct": 100, "minGolfersPerGroup": 2, "skinsMaxToPar": null, "feeLowGrossCents": 0, "format": {"kind": "stroke"}}';
begin
  if not (s ? 'formats') then return; end if;
  select * into tpl from public.rule_sets where club_id = p_club order by created_at desc limit 1;
  for f in select * from jsonb_array_elements(s -> 'formats') loop
    select * into cur from public.rule_sets where club_id = p_club and format_key = f ->> 'key' order by version desc limit 1;
    if cur.id is not null and cur.name = btrim(f ->> 'name') and (v_defaults || cur.config) @> coalesce(f -> 'rules', '{}') then
      v_id := cur.id;                           -- unchanged: keep the current version
    else
      insert into public.rule_sets (club_id, format_key, name, version, fee_low_net_cents, fee_skins_cents, fee_twos_cents, min_players, config)
      select p_club, f ->> 'key', btrim(f ->> 'name'),
             coalesce((select max(version) from public.rule_sets where club_id = p_club and format_key = f ->> 'key'), 0) + 1,
             (c ->> 'feeLowNetCents')::bigint, (c ->> 'feeSkinsCents')::bigint, (c ->> 'feeTwosCents')::bigint, (c ->> 'minPlayers')::int,
             c || jsonb_build_object('confirmedOn', v_today::text)
        from (select v_defaults || coalesce(coalesce(cur.config, tpl.config), '{}') || coalesce(f -> 'rules', '{}') as c) x
      returning id into v_id;
    end if;
    v_map := v_map || jsonb_build_object(f ->> 'key', v_id);
  end loop;

  -- each day: its usual format (or its own game, not scored in the app)
  update public.game_series gs
     set default_rule_set_id = coalesce((v_map ->> (d ->> 'format'))::uuid, gs.default_rule_set_id),
         default_format = case when jsonb_typeof(d -> 'format') = 'string' then 'sunday_game' else 'day_format' end
    from jsonb_array_elements(coalesce(s -> 'game_days', '[]')) d
   where gs.club_id = p_club and gs.active and gs.day_of_week = (d ->> 'day')::int;

  -- games still open for sign-up: follow their day, or (if the organizer picked) the new version of their format.
  -- Anything past sign-up keeps its rules.
  update public.games g
     set rule_set_id = gs.default_rule_set_id, format = gs.default_format
    from public.game_series gs
   where gs.id = g.series_id and g.club_id = p_club and not g.is_demo and not g.format_chosen
     and g.state = 'registration_open' and g.finalized_at is null and g.game_date >= v_today;
  update public.games g
     set rule_set_id = (v_map ->> r.format_key)::uuid
    from public.rule_sets r
   where r.id = g.rule_set_id and g.club_id = p_club and g.format_chosen and v_map ? r.format_key
     and g.state = 'registration_open' and g.finalized_at is null and g.game_date >= v_today;
end $$;
drop function private.sync_rules(uuid, jsonb);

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



-- restoring a version saved before formats: convert it on the way in
create or replace function public.restore_club_version(p_club uuid, p_version int)
returns int language plpgsql security definer set search_path = '' as $$
declare v public.club_config_versions;
begin
  if not private.is_club_admin(p_club) then raise exception 'Only a club admin can change club settings'; end if;
  select * into v from public.club_config_versions where club_id = p_club and version = p_version and status <> 'draft';
  if not found then raise exception 'Version % not found', p_version; end if;
  return public.save_club_draft(p_club, v.time_zone, coalesce(private.rules_to_formats(p_club, v.settings), v.settings),
                                'Restored from version ' || p_version);
end $$;

-- ------------------------------------------------------------------ this week's format (organizer, before groups)
create or replace function public.set_game_format(p_game uuid, p_format text default null, p_follow_day boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  v_rules uuid;
  v_fmt text;
  v_old int; v_new int;
begin
  select * into g from public.games where id = p_game for update;
  if not found or not private.can_manage_game(p_game) then raise exception 'Only this game''s organizer or an admin can change its format'; end if;
  if g.state not in ('registration_open', 'registration_closed') or exists (select 1 from public.groups where game_id = p_game and published) then
    raise exception 'Groups are already out, so the format can''t change now';
  end if;
  if p_follow_day then
    select default_rule_set_id, default_format into v_rules, v_fmt from public.game_series where id = g.series_id;
  elsif p_format is null then
    v_rules := g.rule_set_id; v_fmt := 'day_format';          -- the day's own game, not scored in the app
  else
    if not exists (select 1 from public.clubs c, jsonb_array_elements(c.settings -> 'formats') f where c.id = g.club_id and f ->> 'key' = p_format) then
      raise exception 'That format isn''t set up for this club';
    end if;
    select id into v_rules from public.rule_sets where club_id = g.club_id and format_key = p_format order by version desc limit 1;
    v_fmt := 'sunday_game';
  end if;
  -- a different handicap allowance means locked-in handicaps must be redone
  select coalesce((config ->> 'allowancePct')::int, 100) into v_old from public.rule_sets where id = g.rule_set_id;
  select coalesce((config ->> 'allowancePct')::int, 100) into v_new from public.rule_sets where id = v_rules;
  if v_old <> v_new then delete from public.handicap_snapshots where game_id = p_game; end if;
  update public.games set rule_set_id = v_rules, format = v_fmt, format_chosen = not p_follow_day where id = p_game;
end $$;
revoke execute on function public.set_game_format(uuid, text, boolean) from public, anon;
grant execute on function public.set_game_format(uuid, text, boolean) to authenticated;
revoke all on function private.sync_formats(uuid, jsonb), private.rules_to_formats(uuid, jsonb), private.check_club_rules(jsonb) from public, anon, authenticated;
