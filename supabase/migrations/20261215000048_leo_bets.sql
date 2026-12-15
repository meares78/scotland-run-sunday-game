-- Leo bets (1v1 or 2v2): two nine-hole matches (no 18), automatic presses whenever any bet on a nine goes 2 down
-- (each bet presses once for each side, a one-hole press on the last hole included), and birdies on the difference.
-- "4/2/1" = 4 a nine, 2 a press, 1 a birdie. Scored like the Nassau: gross or net, better ball in 2v2, gross birdies.
-- Stored as a bet with front = back = the nine amount, overall 0, and press_cents set. The match engine settles it.
-- Club switch: features.leo, off unless a club turns it on. Not offered on the Betting Exchange.

alter table public.bets add column press_cents int check (press_cents is null or press_cents >= 0);
comment on column public.bets.press_cents is 'Leo only: amount per automatic press. Null = not a Leo.';
alter table public.bets add constraint bets_leo_terms check (
  press_cents is null or (format in ('single', 'better_ball') and overall_cents = 0 and front_cents = back_cents and front_cents > 0));
alter table public.standing_bets add column press_cents int check (press_cents is null or press_cents >= 0);

-- the club switch: off everywhere until a club turns it on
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
    if k not in ('bets', 'team_bets', 'vegas', 'season', 'leo') then raise exception 'Unknown feature: %', k; end if;
    if jsonb_typeof(v -> k) <> 'boolean' then raise exception 'features.% must be on or off', k; end if;
  end loop;

  v := coalesce(s -> 'season', '{}');
  if jsonb_typeof(v) <> 'object' then raise exception 'season must be an object'; end if;
  for k in select jsonb_object_keys(v) loop
    if k <> 'rank_by' then raise exception 'Unknown season setting: %', k; end if;
  end loop;
  if v ? 'rank_by' and v ->> 'rank_by' not in ('winnings', 'net') then raise exception 'Season ranking must be winnings or net'; end if;
end $$;

create or replace function private.leo_on(p_club uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select private.club_feature(p_club, 'bets') and coalesce((select (settings -> 'features' ->> 'leo')::boolean from public.clubs where id = p_club), false)
$$;
update public.club_config_versions set settings = jsonb_set(settings, '{features,leo}', 'false')
 where status in ('published', 'draft') and jsonb_typeof(settings -> 'features') = 'object' and not (settings -> 'features' ? 'leo');
update public.clubs set settings = jsonb_set(settings, '{features,leo}', 'false')
 where jsonb_typeof(settings -> 'features') = 'object' and not (settings -> 'features' ? 'leo');

-- ------------------------------------------------------------------ offering and countering
create or replace function public.propose_leo_bet(
  p_game uuid, p_opponent uuid, p_kind public.bet_kind, p_nine int, p_press int, p_birdie int,
  p_partner uuid default null, p_opponent_partner uuid default null, p_note text default null, p_recurring boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_club uuid := (select club_id from public.games where id = p_game); v_team boolean := p_partner is not null;
begin
  if not private.leo_on(v_club) then raise exception 'Leo bets are turned off for this club'; end if;
  if coalesce(p_nine, 0) <= 0 then raise exception 'Enter an amount for each nine'; end if;
  if coalesce(p_press, 0) < 0 or coalesce(p_birdie, 0) < 0 then raise exception 'Amounts must be zero or more'; end if;
  if v_team then
    if p_recurring then raise exception 'Weekly bets are 1v1 only'; end if;
    v_id := public.propose_team_bet(p_game, p_partner, p_opponent, p_opponent_partner, p_kind, p_nine, p_nine, 0, coalesce(p_birdie, 0), p_note);
  else
    v_id := public.propose_bet(p_game, p_opponent, p_kind, p_nine, p_nine, 0, coalesce(p_birdie, 0), p_note, coalesce(p_recurring, false));
  end if;
  update public.bets set press_cents = coalesce(p_press, 0) where id = v_id;
  perform analytics.emit('leo_bet_offered', 'leo:' || v_id, v_club, null, p_game,
    jsonb_build_object('kind', p_kind, 'team', v_team, 'recurring', coalesce(p_recurring, false)), now(), 'server', (select auth.uid()), 'leo_bets');
  return v_id;
end $$;
revoke all on function public.propose_leo_bet(uuid, uuid, public.bet_kind, int, int, int, uuid, uuid, text, boolean) from public, anon;
grant execute on function public.propose_leo_bet(uuid, uuid, public.bet_kind, int, int, int, uuid, uuid, text, boolean) to authenticated;

create or replace function public.counter_leo_bet(p_bet uuid, p_kind public.bet_kind, p_nine int, p_press int, p_birdie int)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.bets where id = p_bet and press_cents is not null) then raise exception 'This isn''t a Leo bet'; end if;
  if coalesce(p_nine, 0) <= 0 then raise exception 'Enter an amount for each nine'; end if;
  if coalesce(p_press, 0) < 0 or coalesce(p_birdie, 0) < 0 then raise exception 'Amounts must be zero or more'; end if;
  perform public.respond_bet(p_bet, 'counter', p_kind, p_nine, p_nine, 0, coalesce(p_birdie, 0));
  update public.bets set press_cents = coalesce(p_press, 0) where id = p_bet;
end $$;
revoke all on function public.counter_leo_bet(uuid, public.bet_kind, int, int, int) from public, anon;
grant execute on function public.counter_leo_bet(uuid, public.bet_kind, int, int, int) to authenticated;

-- weekly Leo bets keep their press amount
create or replace function private.standing_bet_press() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'standing_bets' then
    update public.standing_bets set press_cents = (select press_cents from public.bets where id = new.source_bet_id) where id = new.id and new.source_bet_id is not null;
    return null;
  end if;
  if new.standing_bet_id is not null and new.press_cents is null then
    new.press_cents := (select press_cents from public.standing_bets where id = new.standing_bet_id);
    if new.press_cents is not null then new.overall_cents := 0; end if;
  end if;
  return new;
end $$;
create trigger zz_press after insert on public.standing_bets for each row execute function private.standing_bet_press();
create trigger ab_standing_press before insert on public.bets for each row execute function private.standing_bet_press();

-- the exchange doesn't take Leo bets (its markets are the Nassau's matches)
create or replace function private.no_leo_offers() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.bets where id = new.bet_id and press_cents is not null) then
    raise exception 'Leo bets aren''t on the Betting Exchange';
  end if;
  return new;
end $$;
create trigger ab_no_leo before insert on public.exchange_offers for each row execute function private.no_leo_offers();
revoke all on function private.no_leo_offers(), private.standing_bet_press(), private.leo_on(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------------ measurement
create or replace function analytics.t_leo_accepted() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.press_cents is not null and new.status = 'accepted' and old.status is distinct from 'accepted' then
    perform analytics.emit('leo_bet_accepted', 'leoa:' || new.id, new.club_id, null, new.game_id,
      jsonb_build_object('kind', new.kind, 'team', new.proposer_partner_id is not null, 'recurring', new.standing_bet_id is not null),
      coalesce(new.accepted_at, now()), 'server', null, 'leo_bets');
  end if;
  return null;
end $$;
create trigger zz_analytics_leo after update of status on public.bets for each row execute function analytics.t_leo_accepted();
-- weekly copies are inserted already accepted
create or replace function analytics.t_leo_weekly() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.press_cents is not null and new.status = 'accepted' then
    perform analytics.emit('leo_bet_accepted', 'leoa:' || new.id, new.club_id, null, new.game_id,
      jsonb_build_object('kind', new.kind, 'team', false, 'recurring', true), coalesce(new.accepted_at, now()), 'server', null, 'leo_bets');
  end if;
  return null;
end $$;
create trigger zz_analytics_leo_weekly after insert on public.bets for each row execute function analytics.t_leo_weekly();

alter table analytics.features drop constraint if exists features_eligibility_check;
alter table analytics.features add constraint features_eligibility_check
  check (eligibility in ('member', 'organizer', 'admin', 'platform', 'bets', 'team_bets', 'season', 'exchange', 'leo'));
insert into analytics.features (key, name, category, eligibility, released_on, use_events, view_screens, sort, description) values
('leo_bets', 'Leo bets', 'Bets', 'leo', current_date, '{leo_bet_offered,leo_bet_accepted}', '{}', 96,
 'Leo bets: two nines with automatic 2-down presses and birdies. Success: Leo bets accepted per week at clubs that switch it on.')
on conflict (key) do nothing;
insert into analytics.event_registry (name, category, source, meaningful, organizer, feature_key, required_props, description) values
('leo_bet_offered',  'bets', 'server', true, false, 'leo_bets', '{kind,team,recurring}', 'A golfer offered a Leo bet.'),
('leo_bet_accepted', 'bets', 'server', true, false, 'leo_bets', '{kind,team,recurring}', 'A Leo bet was agreed (including each week''s copy of a weekly Leo).')
on conflict (name) do nothing;
