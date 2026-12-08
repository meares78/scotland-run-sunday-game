-- Game rules are club settings (entry fees, places paid, payout curve, skins/twos options, handicap allowance,
-- minimum field). settings.rules uses the engine's names (src/engine/competition.ts RuleSet).
-- Publishing a change creates a NEW rule-set version: future games and games still open for sign-up use it;
-- games already underway or finished keep the rules they were played under.

-- rule-set names are per club now
alter table public.rule_sets drop constraint rule_sets_name_version_key;
alter table public.rule_sets add constraint rule_sets_club_name_version_key unique (club_id, name, version);

-- describe today's rules in each club's settings (same values the engine uses today)
update public.clubs c set settings = c.settings || jsonb_build_object('rules', (
    select jsonb_strip_nulls(jsonb_build_object(
      'feeLowNetCents', r.config -> 'feeLowNetCents', 'feeSkinsCents', r.config -> 'feeSkinsCents', 'feeTwosCents', r.config -> 'feeTwosCents',
      'minPlayers', r.config -> 'minPlayers', 'paidFraction', r.config -> 'paidFraction', 'payoutLastToFirst', r.config -> 'payoutLastToFirst',
      'skinsBasis', r.config -> 'skinsBasis', 'twosParThreesOnly', r.config -> 'twosParThreesOnly',
      'allowancePct', coalesce(r.config -> 'allowancePct', '100'), 'minGolfersPerGroup', coalesce(r.config -> 'minGolfersPerGroup', '2')))
    || jsonb_build_object('skinsMaxToPar', coalesce(r.config -> 'skinsMaxToPar', 'null'::jsonb))
      from public.game_series s join public.rule_sets r on r.id = s.default_rule_set_id
     where s.id::text = c.settings ->> 'primary_series_id'))
 where c.settings ? 'primary_series_id';
update public.club_config_versions v set settings = c.settings
  from public.clubs c where c.id = v.club_id and v.status = 'published';

-- ------------------------------------------------------------------ checks (mirror src/lib/clubConfig.ts)
create or replace function private.check_club_rules(r jsonb) returns void
language plpgsql immutable set search_path = '' as $$
declare k text; n numeric;
begin
  if jsonb_typeof(r) <> 'object' then raise exception 'rules must be an object'; end if;
  for k in select jsonb_object_keys(r) loop
    if k not in ('feeLowNetCents', 'feeSkinsCents', 'feeTwosCents', 'minPlayers', 'paidFraction', 'payoutLastToFirst',
                 'skinsBasis', 'skinsMaxToPar', 'twosParThreesOnly', 'allowancePct', 'minGolfersPerGroup') then
      raise exception 'Unknown rule: %', k;
    end if;
  end loop;
  foreach k in array array['feeLowNetCents', 'feeSkinsCents', 'feeTwosCents'] loop
    if r ? k then
      if jsonb_typeof(r -> k) <> 'number' then raise exception '% must be a number', k; end if;
      n := (r ->> k)::numeric;
      if n < 0 or n > 100000 or n % 100 <> 0 then raise exception 'Entry fees are whole dollars from $0 to $1,000'; end if;
    end if;
  end loop;
  if coalesce((r ->> 'feeLowNetCents')::numeric, 1) + coalesce((r ->> 'feeSkinsCents')::numeric, 1) + coalesce((r ->> 'feeTwosCents')::numeric, 1) <= 0 then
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
end $$;

create or replace function private.check_club_settings(p_club uuid, p_time_zone text, s jsonb)
returns void language plpgsql stable security definer set search_path = '' as $$
declare k text; v jsonb; d jsonb; v_days int[] := '{}';
begin
  if s is null or jsonb_typeof(s) <> 'object' then raise exception 'Settings must be an object'; end if;
  if not private.valid_time_zone(coalesce(p_time_zone, '')) then raise exception 'Unknown time zone: %', p_time_zone; end if;
  for k in select jsonb_object_keys(s) loop
    if k not in ('branding', 'primary_series_id', 'game_days', 'main_day', 'features', 'season', 'rules') then raise exception 'Unknown setting: %', k; end if;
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

  if s ? 'rules' then perform private.check_club_rules(s -> 'rules'); end if;

  v := coalesce(s -> 'season', '{}');
  if jsonb_typeof(v) <> 'object' then raise exception 'season must be an object'; end if;
  for k in select jsonb_object_keys(v) loop
    if k <> 'rank_by' then raise exception 'Unknown season setting: %', k; end if;
  end loop;
  if v ? 'rank_by' and v ->> 'rank_by' not in ('winnings', 'net') then raise exception 'Season ranking must be winnings or net'; end if;
end $$;


-- ------------------------------------------------------------------ publishing a rules change
create or replace function private.sync_rules(p_club uuid, s jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  cur public.rule_sets;
  v_new jsonb;
  v_id uuid;
  v_today date := (now() at time zone private.club_tz(p_club))::date;
begin
  if not (s ? 'rules') then return; end if;
  select r.* into cur from public.rule_sets r
    join public.game_series gs on gs.default_rule_set_id = r.id
   where gs.club_id = p_club and gs.active
   order by (gs.id::text = s ->> 'primary_series_id') desc, gs.sort_order limit 1;
  if cur.id is null then raise exception 'This club has no rules to update yet'; end if;
  -- nothing changed (counting the engine's defaults for rules an older version didn't spell out): keep it
  if ('{"allowancePct": 100, "minGolfersPerGroup": 2, "skinsMaxToPar": null}'::jsonb || cur.config) @> (s -> 'rules') then return; end if;
  v_new := cur.config || (s -> 'rules');
  insert into public.rule_sets (club_id, name, version, fee_low_net_cents, fee_skins_cents, fee_twos_cents, min_players, config)
  values (p_club, cur.name, (select max(version) + 1 from public.rule_sets where club_id = p_club and name = cur.name),
          (v_new ->> 'feeLowNetCents')::bigint, (v_new ->> 'feeSkinsCents')::bigint, (v_new ->> 'feeTwosCents')::bigint,
          (v_new ->> 'minPlayers')::int, v_new || jsonb_build_object('confirmedOn', v_today::text))
  returning id into v_id;
  -- days that used the old rules move to the new ones
  update public.game_series set default_rule_set_id = v_id where club_id = p_club and default_rule_set_id = cur.id;
  -- so do games still open for sign-up; anything underway or finished keeps its rules
  update public.games set rule_set_id = v_id
   where club_id = p_club and rule_set_id = cur.id and state = 'registration_open' and finalized_at is null and game_date >= v_today;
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
  perform private.sync_rules(p_club, v_settings);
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


revoke all on function private.check_club_rules(jsonb), private.sync_rules(uuid, jsonb) from public, anon, authenticated;
