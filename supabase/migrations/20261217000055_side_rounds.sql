-- Playing, not in the game: on a club game day a member can say they're playing that day without entering the
-- game. They never appear in the field, groups, leaderboard or pots. They keep their own card (scores on their
-- phone) and can make and take 1v1 and 2v2 bets (Nassau, Leo, Leo 18, Vegas) with anyone playing that day, in the
-- game or not, and those bets go on the Betting Exchange like any other. Bets settle with the official results.
-- Net strokes: their handicap index and the tee they pick, set when they sign up for the day (or change tee),
-- fixed once they have a score. Club switch: features.side_rounds, off unless a club turns it on.

create table public.side_rounds (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  club_id uuid not null references public.clubs (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  tee_set_id uuid not null references public.tee_sets (id),
  handicap_index numeric(3,1) not null,
  course_handicap int not null,
  playing_handicap int not null,
  strokes smallint[] not null,
  status text not null default 'playing' check (status in ('playing', 'left')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (game_id, user_id)
);
create table public.side_hole_scores (
  side_round_id uuid not null references public.side_rounds (id) on delete cascade,
  hole_number smallint not null check (hole_number between 1 and 18),
  gross smallint not null check (gross between 0 and 20),   -- 0 = picked up (X), as on game cards
  updated_at timestamptz not null default now(),
  primary key (side_round_id, hole_number)
);
alter table public.side_rounds enable row level security;
alter table public.side_hole_scores enable row level security;
create policy "members read side rounds" on public.side_rounds for select to authenticated using (private.is_member(club_id));
create policy "members read side scores" on public.side_hole_scores for select to authenticated
  using (exists (select 1 from public.side_rounds r where r.id = side_round_id and private.is_member(r.club_id)));
grant select on public.side_rounds, public.side_hole_scores to authenticated;
-- writes only through the functions below

-- ------------------------------------------------------------------ club switch (off by default)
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
    if k not in ('bets', 'team_bets', 'vegas', 'season', 'leo', 'leo18', 'side_rounds') then raise exception 'Unknown feature: %', k; end if;
    if jsonb_typeof(v -> k) <> 'boolean' then raise exception 'features.% must be on or off', k; end if;
  end loop;

  v := coalesce(s -> 'season', '{}');
  if jsonb_typeof(v) <> 'object' then raise exception 'season must be an object'; end if;
  for k in select jsonb_object_keys(v) loop
    if k <> 'rank_by' then raise exception 'Unknown season setting: %', k; end if;
  end loop;
  if v ? 'rank_by' and v ->> 'rank_by' not in ('winnings', 'net') then raise exception 'Season ranking must be winnings or net'; end if;
end $$;
update public.club_config_versions set settings = jsonb_set(settings, '{features,side_rounds}', 'false')
 where status in ('published', 'draft') and jsonb_typeof(settings -> 'features') = 'object' and not (settings -> 'features' ? 'side_rounds');
update public.clubs set settings = jsonb_set(settings, '{features,side_rounds}', 'false')
 where jsonb_typeof(settings -> 'features') = 'object' and not (settings -> 'features' ? 'side_rounds');
create or replace function private.side_rounds_on(p_club uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select private.club_feature(p_club, 'bets') and coalesce((select (settings -> 'features' ->> 'side_rounds')::boolean from public.clubs where id = p_club), false)
$$;

-- ------------------------------------------------------------------ who's playing a game day
create or replace function private.is_playing(p_game uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.registrations where game_id = p_game and user_id = p_user and status = 'registered')
      or exists (select 1 from public.side_rounds where game_id = p_game and user_id = p_user and status = 'playing')
$$;

-- strokes for a tee, the same sums as the organizer's handicap step (half-up rounding, club allowance)
create or replace function private.side_snapshot(p_game uuid, p_tee uuid, p_index numeric)
returns table (course_handicap int, playing_handicap int, strokes smallint[])
language plpgsql stable security definer set search_path = '' as $$
declare t public.tee_sets; v_allow int; v_num numeric; v_ch int; v_ph int;
begin
  select * into t from public.tee_sets where id = p_tee;
  select coalesce((rs.config ->> 'allowancePct')::int, 100) into v_allow
    from public.games g left join public.rule_sets rs on rs.id = g.rule_set_id where g.id = p_game;
  v_num := round(p_index * 10) * t.slope + 113 * (round(t.course_rating * 10) - 10 * t.par);
  v_ch := floor((2 * v_num + 1130) / (2 * 1130.0));
  v_ph := floor((2 * v_num * coalesce(v_allow, 100) + 113000) / (2 * 113000.0));
  return query select v_ch, v_ph, private.stroke_allocation(v_ph, private.tee_strokes_order(p_game, p_tee));
end $$;

create or replace function public.join_side_round(p_game uuid, p_tee uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); g public.games; v_idx numeric; v_id uuid; s record; v_new boolean;
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  select * into g from public.games where id = p_game;
  if g.id is null or not private.is_member(g.club_id) then raise exception 'Game not found'; end if;
  if (select is_guest from public.profiles where id = v_uid) then raise exception 'Guests can''t do this'; end if;
  if not private.side_rounds_on(g.club_id) then raise exception 'This club hasn''t turned on playing outside the game'; end if;
  if g.format <> 'sunday_game' or g.state in ('finalized', 'cancelled') then raise exception 'This day is closed'; end if;
  if exists (select 1 from public.registrations where game_id = p_game and user_id = v_uid and status = 'registered') then
    raise exception 'You''re in the game already, so you can bet from there';
  end if;
  if not exists (select 1 from public.tee_sets where id = p_tee and course_version_id = g.course_version_id) then raise exception 'Pick a tee'; end if;
  select handicap_index into v_idx from public.profiles where id = v_uid;
  if v_idx is null then raise exception 'Add your handicap index to your profile first'; end if;
  if exists (select 1 from public.side_hole_scores h join public.side_rounds r on r.id = h.side_round_id where r.game_id = p_game and r.user_id = v_uid) then
    raise exception 'You''ve started your round, so your tee and strokes are set';
  end if;
  select * into s from private.side_snapshot(p_game, p_tee, v_idx);
  v_new := not exists (select 1 from public.side_rounds where game_id = p_game and user_id = v_uid and status = 'playing');
  insert into public.side_rounds (game_id, club_id, user_id, tee_set_id, handicap_index, course_handicap, playing_handicap, strokes)
  values (p_game, g.club_id, v_uid, p_tee, v_idx, s.course_handicap, s.playing_handicap, s.strokes)
  on conflict (game_id, user_id) do update set tee_set_id = excluded.tee_set_id, handicap_index = excluded.handicap_index,
    course_handicap = excluded.course_handicap, playing_handicap = excluded.playing_handicap, strokes = excluded.strokes,
    status = 'playing', updated_at = now()
  returning id into v_id;
  if v_new then
    perform analytics.emit('side_round_joined', 'side:' || v_id || ':' || extract(epoch from now())::bigint, g.club_id, v_uid, p_game,
      '{}', now(), 'server', v_uid, 'side_rounds');
  end if;
  return v_id;
end $$;

create or replace function public.leave_side_round(p_game uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); r public.side_rounds;
begin
  select * into r from public.side_rounds where game_id = p_game and user_id = v_uid and status = 'playing';
  if r.id is null then return; end if;
  if exists (select 1 from public.side_hole_scores where side_round_id = r.id) then raise exception 'You''ve started your round'; end if;
  if exists (select 1 from public.bets b where b.game_id = p_game and b.status in ('offered', 'accepted') and v_uid = any (private.bet_players(b))) then
    raise exception 'Cancel or withdraw your bets for this day first';
  end if;
  update public.side_rounds set status = 'left', updated_at = now() where id = r.id;
end $$;

-- a golfer's own card; locked once the results are official
create or replace function public.save_side_score(p_game uuid, p_hole int, p_gross int) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); r public.side_rounds;
begin
  select * into r from public.side_rounds where game_id = p_game and user_id = v_uid and status = 'playing';
  if r.id is null then raise exception 'You''re not playing this day outside the game'; end if;
  if exists (select 1 from public.games where id = p_game and state in ('finalized', 'cancelled')) then raise exception 'The results are official, so this card is closed'; end if;
  if p_hole not between 1 and 18 then raise exception 'Invalid hole'; end if;
  if p_gross is null then delete from public.side_hole_scores where side_round_id = r.id and hole_number = p_hole; return; end if;
  if p_gross not between 0 and 20 then raise exception 'Invalid score'; end if;
  insert into public.side_hole_scores (side_round_id, hole_number, gross) values (r.id, p_hole, p_gross)
  on conflict (side_round_id, hole_number) do update set gross = excluded.gross, updated_at = now();
end $$;

revoke all on function public.join_side_round(uuid, uuid), public.leave_side_round(uuid), public.save_side_score(uuid, int, int) from public, anon;
grant execute on function public.join_side_round(uuid, uuid), public.leave_side_round(uuid), public.save_side_score(uuid, int, int) to authenticated;
revoke all on function private.side_snapshot(uuid, uuid, numeric), private.side_rounds_on(uuid) from public, anon, authenticated;
revoke all on function private.is_playing(uuid, uuid) from public, anon;
grant execute on function private.is_playing(uuid, uuid) to authenticated;

-- joining the game itself ends the day's outside round (their bets stand: they're still playing)
create or replace function private.side_round_joined_game() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'registered' then
    update public.side_rounds set status = 'left', updated_at = now()
     where game_id = new.game_id and user_id = new.user_id and status = 'playing'
       and not exists (select 1 from public.side_hole_scores h where h.side_round_id = side_rounds.id);
  end if;
  return null;
end $$;
create trigger zz_side_round after insert or update of status on public.registrations for each row execute function private.side_round_joined_game();

-- ------------------------------------------------------------------ bets: anyone playing that day
do $$
declare src text; f text;
begin
  foreach f in array array['public.propose_bet(uuid, uuid, public.bet_kind, int, int, int, int, text, boolean)',
                           'public.propose_team_bet(uuid, uuid, uuid, uuid, public.bet_kind, int, int, int, int, text)',
                           'public.propose_vegas_bet(uuid, uuid, uuid, uuid, int, text)'] loop
    select pg_get_functiondef(f::regprocedure) into src;
    src := replace(src, $r$(select count(*) from public.registrations where game_id = p_game and status = 'registered' and user_id in (v_uid, p_opponent)) < 2$r$,
                        $r$(select count(*) from unnest(array[v_uid, p_opponent]) u where private.is_playing(p_game, u)) < 2$r$);
    src := replace(src, $r$(select count(*) from public.registrations where game_id = p_game and status = 'registered' and user_id = any (v_all)) < 4$r$,
                        $r$(select count(*) from unnest(v_all) u where private.is_playing(p_game, u)) < 4$r$);
    src := replace(src, 'You both need to be signed up for this game', 'You both need to be playing that day');
    src := replace(src, 'All four golfers need to be signed up for this game', 'All four golfers need to be playing that day');
    if position('private.is_playing' in src) = 0 then raise exception '% did not take the change', f; end if;
    execute src;
  end loop;
end $$;

-- bets close once any golfer in them has a score, on a game card or an outside card
create or replace function private.bet_closed(p_game uuid, a uuid, b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.hole_scores h join public.scorecards c on c.id = h.scorecard_id
     where c.game_id = p_game and c.user_id in (a, b))
  or exists (
    select 1 from public.side_hole_scores h join public.side_rounds r on r.id = h.side_round_id
     where r.game_id = p_game and r.user_id in (a, b))
  or exists (select 1 from public.games where id = p_game and state in ('finalized', 'cancelled'));
$$;

-- each golfer's stroke order follows their tee, outside rounds too
create or replace function public.golfer_stroke_indexes(p_games uuid[])
returns table (game_id uuid, user_id uuid, stroke_indexes smallint[])
language sql stable security definer set search_path = '' as $$
  select s.game_id, s.user_id, private.tee_strokes_order(s.game_id, s.tee_set_id)
    from public.handicap_snapshots s join public.games g on g.id = s.game_id
   where s.game_id = any (p_games) and private.is_member(g.club_id)
  union all
  select r.game_id, r.user_id, private.tee_strokes_order(r.game_id, r.tee_set_id)
    from public.side_rounds r
   where r.game_id = any (p_games) and r.status = 'playing' and private.is_member(r.club_id)
     and not exists (select 1 from public.handicap_snapshots s where s.game_id = r.game_id and s.user_id = r.user_id);
$$;

-- ------------------------------------------------------------------ measurement
create or replace function analytics.t_side_round_bet() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.side_rounds r where r.game_id = new.game_id and r.status = 'playing' and r.user_id = any (private.bet_players(new))) then
    perform analytics.emit('side_round_bet', 'sideb:' || new.id, new.club_id, null, new.game_id,
      jsonb_build_object('format', new.format, 'outside', (select count(*) from public.side_rounds r where r.game_id = new.game_id and r.status = 'playing' and r.user_id = any (private.bet_players(new)))),
      now(), 'server', (select auth.uid()), 'side_rounds');
  end if;
  return null;
end $$;
create trigger zz_analytics_side after insert on public.bets for each row execute function analytics.t_side_round_bet();

alter table analytics.features drop constraint if exists features_eligibility_check;
alter table analytics.features add constraint features_eligibility_check
  check (eligibility in ('member', 'organizer', 'admin', 'platform', 'bets', 'team_bets', 'season', 'exchange', 'leo', 'leo18', 'side_rounds'));
insert into analytics.features (key, name, category, eligibility, released_on, use_events, view_screens, sort, description) values
('side_rounds', 'Playing, not in the game', 'Bets', 'side_rounds', current_date, '{side_round_joined,side_round_bet}', '{}', 99,
 'Members playing on a game day without entering the game keep their own card and bet with anyone playing. Success: members who join this way and make a bet; guardrail: no drop in game sign-ups.')
on conflict (key) do nothing;
insert into analytics.event_registry (name, category, source, meaningful, organizer, feature_key, required_props, description) values
('side_round_joined', 'bets', 'server', true, false, 'side_rounds', '{}', 'A member said they''re playing a game day without entering the game.'),
('side_round_bet', 'bets', 'server', true, false, 'side_rounds', '{format,outside}', 'A bet was offered that includes a golfer playing outside the game (outside = how many).')
on conflict (name) do nothing;
