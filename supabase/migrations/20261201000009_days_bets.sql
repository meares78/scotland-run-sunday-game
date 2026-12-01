-- 1) Games on Tuesday, Friday, Saturday as well as Sunday.
--    Each day is a weekly series. Tue/Fri/Sat have their own format (coming later); any single week can
--    switch to "Sunday Game rules" (e.g. when the usual organizer isn't playing), which turns on the
--    full Sunday flow for that game.
-- 2) Golfers pick a home game (their default home screen).
-- 3) Nassau bets between two golfers in the same game.
-- 4) Games are topped up automatically so there are always 8 weeks ahead.

-- ---------------------------------------------------------------- days
alter table public.games drop constraint if exists games_game_date_check;

alter table public.game_series
  add column short_name text,
  add column sort_order int not null default 0,
  add column default_format text not null default 'sunday_game' check (default_format in ('sunday_game', 'day_format'));

alter table public.games
  add column format text not null default 'sunday_game' check (format in ('sunday_game', 'day_format'));

update public.game_series set short_name = 'Sunday', sort_order = 4, default_format = 'sunday_game' where name = 'Sunday Game';

insert into public.game_series (name, short_name, sort_order, default_format, course_id, day_of_week, default_rule_set_id, default_course_version_id, registration_close_offset, weeks_ahead)
select v.name, v.short_name, v.sort_order, 'day_format', s.course_id, v.dow, s.default_rule_set_id, s.default_course_version_id, interval '6 hours', 8
from public.game_series s
cross join (values ('Tuesday Game', 'Tuesday', 1, 2), ('Friday Game', 'Friday', 2, 5), ('Saturday Game', 'Saturday', 3, 6)) as v(name, short_name, sort_order, dow)
where s.name = 'Sunday Game'
on conflict (name) do nothing;

-- A game's date must fall on its series' day.
create or replace function private.check_game_day() returns trigger
language plpgsql set search_path = '' as $$
begin
  if extract(dow from new.game_date) <> (select day_of_week from public.game_series where id = new.series_id) then
    raise exception '% games are played on %s', (select short_name from public.game_series where id = new.series_id),
      (array['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'])[(select day_of_week from public.game_series where id = new.series_id) + 1];
  end if;
  return new;
end $$;
create trigger games_check_day before insert or update of game_date, series_id on public.games
  for each row execute function private.check_game_day();

create or replace function public.ensure_upcoming_games(p_series uuid default null) returns int
language plpgsql security definer set search_path = '' as $$
declare
  s public.game_series;
  v_today date := (now() at time zone 'America/New_York')::date;
  v_first date;
  v_date date;
  v_created int := 0;
begin
  for s in select * from public.game_series where p_series is null or id = p_series loop
    v_first := v_today + ((7 + s.day_of_week - extract(dow from v_today)::int) % 7);
    for i in 0 .. s.weeks_ahead - 1 loop
      v_date := v_first + i * 7;
      insert into public.games (series_id, game_date, course_version_id, rule_set_id, registration_closes_at, format)
      values (s.id, v_date, s.default_course_version_id, s.default_rule_set_id,
              (v_date::timestamp at time zone 'America/New_York') - s.registration_close_offset, s.default_format)
      on conflict (series_id, game_date, is_demo) do nothing;
      if found then v_created := v_created + 1; end if;
    end loop;
  end loop;
  return v_created;
end $$;
revoke execute on function public.ensure_upcoming_games(uuid) from public, anon, authenticated;

-- Signed-in golfers keep the calendar topped up (cheap and idempotent).
create or replace function public.top_up_games() returns int
language sql security definer set search_path = '' as $$ select public.ensure_upcoming_games(); $$;
revoke execute on function public.top_up_games() from public, anon;
grant execute on function public.top_up_games() to authenticated;

select public.ensure_upcoming_games();

-- The test game always copies a Sunday Game.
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

-- ---------------------------------------------------------------- home game
alter table public.profiles add column home_series_id uuid references public.game_series (id);

-- ---------------------------------------------------------------- bets
create type public.bet_kind as enum ('gross', 'net');
create type public.bet_status as enum ('offered', 'accepted', 'declined', 'cancelled');

create table public.bets (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  proposer_id uuid not null references public.profiles (id) on delete cascade,
  opponent_id uuid not null references public.profiles (id) on delete cascade,
  kind public.bet_kind not null,
  front_cents int not null default 0 check (front_cents between 0 and 100000),
  back_cents int not null default 0 check (back_cents between 0 and 100000),
  overall_cents int not null default 0 check (overall_cents between 0 and 100000),
  birdie_cents int not null default 0 check (birdie_cents between 0 and 100000),
  status public.bet_status not null default 'offered',
  awaiting_id uuid references public.profiles (id),   -- who has to answer the current offer
  offered_by uuid references public.profiles (id),    -- who set the current amounts
  counters int not null default 0,
  note text check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  accepted_at timestamptz,
  check (proposer_id <> opponent_id),
  check (front_cents + back_cents + overall_cents + birdie_cents > 0)
);
create index bets_game_idx on public.bets (game_id);
create index bets_proposer_idx on public.bets (proposer_id);
create index bets_opponent_idx on public.bets (opponent_id);
-- one live bet per pair per game
create unique index bets_one_per_pair on public.bets (game_id, least(proposer_id, opponent_id), greatest(proposer_id, opponent_id))
  where status in ('offered', 'accepted');
create trigger bets_touch before update on public.bets for each row execute function private.touch_updated_at();

alter table public.bets enable row level security;
create policy "read bets" on public.bets for select to authenticated using (true);
-- all writes go through the functions below

-- Has either golfer started the round in this game? (Bets close once scoring starts.)
create or replace function private.bet_closed(p_game uuid, a uuid, b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.hole_scores h join public.scorecards c on c.id = h.scorecard_id
     where c.game_id = p_game and c.user_id in (a, b))
  or exists (select 1 from public.games where id = p_game and state in ('finalized', 'cancelled'));
$$;

create or replace function public.propose_bet(
  p_game uuid, p_opponent uuid, p_kind public.bet_kind,
  p_front int, p_back int, p_overall int, p_birdie int, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_id uuid;
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  if v_uid = p_opponent then raise exception 'You can''t bet yourself'; end if;
  if not exists (select 1 from public.games where id = p_game and format = 'sunday_game') then
    raise exception 'Bets are only for Sunday Game rounds for now';
  end if;
  if (select count(*) from public.registrations where game_id = p_game and status = 'registered' and user_id in (v_uid, p_opponent)) < 2 then
    raise exception 'You both need to be signed up for this game';
  end if;
  if private.bet_closed(p_game, v_uid, p_opponent) then raise exception 'Too late: the round has started'; end if;
  if exists (select 1 from public.bets where game_id = p_game and status in ('offered', 'accepted')
             and least(proposer_id, opponent_id) = least(v_uid, p_opponent) and greatest(proposer_id, opponent_id) = greatest(v_uid, p_opponent)) then
    raise exception 'You already have a bet with this golfer this week';
  end if;
  insert into public.bets (game_id, proposer_id, opponent_id, kind, front_cents, back_cents, overall_cents, birdie_cents,
                           awaiting_id, offered_by, note)
  values (p_game, v_uid, p_opponent, p_kind, p_front, p_back, p_overall, p_birdie, p_opponent, v_uid, nullif(btrim(p_note), ''))
  returning id into v_id;
  return v_id;
end $$;

-- p_action: accept | decline | counter | cancel
create or replace function public.respond_bet(
  p_bet uuid, p_action text, p_kind public.bet_kind default null,
  p_front int default null, p_back int default null, p_overall int default null, p_birdie int default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  b public.bets;
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  select * into b from public.bets where id = p_bet for update;
  if not found then raise exception 'Bet not found'; end if;
  if p_action = 'cancel' then
    if b.status = 'offered' and v_uid in (b.proposer_id, b.opponent_id) then null;
    elsif b.status in ('offered', 'accepted') and (private.is_admin() or private.can_manage_game(b.game_id)) then null;
    else raise exception 'This bet can''t be cancelled'; end if;
    update public.bets set status = 'cancelled', awaiting_id = null where id = p_bet;
    return;
  end if;
  if b.status <> 'offered' then raise exception 'This bet is no longer open'; end if;
  if b.awaiting_id is distinct from v_uid then raise exception 'It''s the other golfer''s turn to answer'; end if;
  if p_action = 'decline' then
    update public.bets set status = 'declined', awaiting_id = null where id = p_bet;
  elsif p_action = 'accept' then
    if private.bet_closed(b.game_id, b.proposer_id, b.opponent_id) then raise exception 'Too late: the round has started'; end if;
    update public.bets set status = 'accepted', awaiting_id = null, accepted_at = now() where id = p_bet;
  elsif p_action = 'counter' then
    if private.bet_closed(b.game_id, b.proposer_id, b.opponent_id) then raise exception 'Too late: the round has started'; end if;
    if coalesce(p_front, 0) + coalesce(p_back, 0) + coalesce(p_overall, 0) + coalesce(p_birdie, 0) <= 0 then
      raise exception 'Enter at least one amount';
    end if;
    update public.bets
       set kind = coalesce(p_kind, kind), front_cents = coalesce(p_front, 0), back_cents = coalesce(p_back, 0),
           overall_cents = coalesce(p_overall, 0), birdie_cents = coalesce(p_birdie, 0),
           offered_by = v_uid, awaiting_id = case when v_uid = b.proposer_id then b.opponent_id else b.proposer_id end,
           counters = counters + 1
     where id = p_bet;
  else
    raise exception 'Unknown action %', p_action;
  end if;
end $$;

revoke execute on function public.propose_bet(uuid, uuid, public.bet_kind, int, int, int, int, text) from public, anon;
grant execute on function public.propose_bet(uuid, uuid, public.bet_kind, int, int, int, int, text) to authenticated;
revoke execute on function public.respond_bet(uuid, text, public.bet_kind, int, int, int, int) from public, anon;
grant execute on function public.respond_bet(uuid, text, public.bet_kind, int, int, int, int) to authenticated;
revoke all on function private.bet_closed(uuid, uuid, uuid), private.check_game_day() from public, anon;
grant execute on function private.bet_closed(uuid, uuid, uuid) to authenticated;
