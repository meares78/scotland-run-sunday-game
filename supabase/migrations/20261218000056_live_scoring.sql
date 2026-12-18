-- Live leaderboard (club switch, off by default): members see the leaderboard and every group's hole-by-hole
-- scores while the round is on, not only after signing their own card. Off = today's rule (your own group until
-- you've signed). Organizers and admins see everything either way.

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
update public.club_config_versions set settings = jsonb_set(settings, '{features,live_scoring}', 'false')
 where status in ('published', 'draft') and jsonb_typeof(settings -> 'features') = 'object' and not (settings -> 'features' ? 'live_scoring');
update public.clubs set settings = jsonb_set(settings, '{features,live_scoring}', 'false')
 where jsonb_typeof(settings -> 'features') = 'object' and not (settings -> 'features' ? 'live_scoring');

create or replace function private.my_visible_card_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  with me as (select (select auth.uid()) as uid),
  g as (
    select gm.id,
           gm.state in ('finalized', 'cancelled') as locked,
           exists (select 1 from public.club_members m, me where m.club_id = gm.club_id and m.user_id = me.uid and m.role = 'admin' and m.status = 'active')
             or exists (select 1 from public.organizer_assignments o, me where o.game_id = gm.id and o.user_id = me.uid and o.active) as manage,
           exists (select 1 from public.scorecards s, me where s.game_id = gm.id and s.user_id = me.uid and s.signed_at is not null) as signed,
           coalesce((select (c.settings -> 'features' ->> 'live_scoring')::boolean from public.clubs c where c.id = gm.club_id), false) as live
      from public.games gm
     where gm.club_id = any (private.my_club_ids()))
  select coalesce(array_agg(c.id), '{}')
    from public.scorecards c join g on g.id = c.game_id, me
   where c.club_id = any (private.my_club_ids())
     and (c.user_id = me.uid or g.locked or g.manage or g.signed or g.live
          or exists (select 1 from public.group_members x where x.group_id = c.group_id and x.user_id = me.uid));
$$;

alter table analytics.features drop constraint if exists features_eligibility_check;
alter table analytics.features add constraint features_eligibility_check
  check (eligibility in ('member', 'organizer', 'admin', 'platform', 'bets', 'team_bets', 'season', 'exchange', 'leo', 'leo18', 'side_rounds', 'live_scoring'));
insert into analytics.features (key, name, category, eligibility, released_on, use_events, view_screens, sort, description) values
('live_leaderboard', 'Live leaderboard', 'Scoring', 'live_scoring', current_date, '{}', '{live,game_results}', 100,
 'Members see the leaderboard and every group''s scores during the round. Success: leaderboard views during the round at clubs that switch it on; guardrail: no rise in late score corrections.'),
('group_card', 'Group card, hole by hole', 'Scoring', 'member', current_date, '{}', '{score_entry}', 101,
 'Everyone in a group sees the whole card hole by hole while it''s kept, to catch mistakes early. Success: score_entry views by non-scorekeepers; guardrail: fewer cards sent back at signing.')
on conflict (key) do nothing;
