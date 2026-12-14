-- Recurring 1v1 bets. When a golfer offers a 1v1 bet they can mark it "every week": once the other golfer accepts,
-- the same terms are agreed for every game they're both signed up for. The bet for each later game is created,
-- already accepted, as soon as both are in the field. Either golfer can stop it; stopping ends future weeks only
-- (a bet already on for this week stands). Net bets use each week's own handicaps, as always.
-- Universal across clubs; scoped to the club where it was agreed.

create table public.standing_bets (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs (id),
  proposer_id uuid not null references public.profiles (id) on delete cascade,
  opponent_id uuid not null references public.profiles (id) on delete cascade,
  kind public.bet_kind not null,
  front_cents int not null, back_cents int not null, overall_cents int not null, birdie_cents int not null,
  note text,
  status text not null default 'active' check (status in ('active', 'stopped')),
  source_bet_id uuid references public.bets (id) on delete set null,
  created_at timestamptz not null default now(),
  stopped_at timestamptz,
  stopped_by uuid references public.profiles (id),
  check (proposer_id <> opponent_id)
);
create unique index standing_bets_one_per_pair on public.standing_bets (club_id, least(proposer_id, opponent_id), greatest(proposer_id, opponent_id))
  where status = 'active';
alter table public.standing_bets enable row level security;
create policy "read standing bets" on public.standing_bets for select to authenticated using (private.is_member(club_id));
grant select on public.standing_bets to authenticated;

alter table public.bets
  add column recurring boolean not null default false,                           -- offered as "every week"
  add column standing_bet_id uuid references public.standing_bets (id) on delete set null;
create index bets_standing on public.bets (standing_bet_id) where standing_bet_id is not null;

-- Create this game's bet for any recurring bet whose two golfers are both signed up. Safe to call repeatedly.
create or replace function private.apply_standing_bets(p_game uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare g public.games; s public.standing_bets; n int := 0;
begin
  select * into g from public.games where id = p_game;
  if not found or g.is_demo or g.format <> 'sunday_game' or g.state in ('finalized', 'cancelled') then return 0; end if;
  for s in
    select sb.* from public.standing_bets sb
     where sb.club_id = g.club_id and sb.status = 'active'
       and exists (select 1 from public.registrations r where r.game_id = p_game and r.user_id = sb.proposer_id and r.status = 'registered')
       and exists (select 1 from public.registrations r where r.game_id = p_game and r.user_id = sb.opponent_id and r.status = 'registered')
       and not exists (select 1 from public.bets b where b.game_id = p_game and b.status in ('offered', 'accepted') and b.format = 'single'
                         and least(b.proposer_id, b.opponent_id) = least(sb.proposer_id, sb.opponent_id)
                         and greatest(b.proposer_id, b.opponent_id) = greatest(sb.proposer_id, sb.opponent_id))
       and not exists (select 1 from public.bets b where b.game_id = p_game and b.standing_bet_id = sb.id)   -- once per game, even if called off
  loop
    continue when private.bet_closed(p_game, s.proposer_id, s.opponent_id);
    insert into public.bets (game_id, proposer_id, opponent_id, kind, front_cents, back_cents, overall_cents, birdie_cents,
                             status, offered_by, note, accepted_at, recurring, standing_bet_id)
    values (p_game, s.proposer_id, s.opponent_id, s.kind, s.front_cents, s.back_cents, s.overall_cents, s.birdie_cents,
            'accepted', s.proposer_id, s.note, now(), true, s.id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- When a golfer signs up (or a week becomes a Sunday Game round), set up their recurring bets for it.
create or replace function private.t_standing_on_registration() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'registered' then perform private.apply_standing_bets(new.game_id); end if;
  return null;
end $$;
create trigger zy_standing_bets after insert or update of status on public.registrations
  for each row execute function private.t_standing_on_registration();

create or replace function private.t_standing_on_game() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.format = 'sunday_game' and old.format is distinct from new.format then perform private.apply_standing_bets(new.id); end if;
  return null;
end $$;
create trigger zy_standing_bets after update of format on public.games
  for each row execute function private.t_standing_on_game();

-- An accepted "every week" offer starts the recurring bet (on the terms finally agreed, counters included).
create or replace function private.t_bet_becomes_standing() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if new.recurring and new.format = 'single' and new.standing_bet_id is null
     and new.status = 'accepted' and old.status is distinct from 'accepted' then
    -- a newer agreement replaces an older one between the same two golfers
    update public.standing_bets set status = 'stopped', stopped_at = now(), stopped_by = new.opponent_id
     where club_id = new.club_id and status = 'active'
       and least(proposer_id, opponent_id) = least(new.proposer_id, new.opponent_id)
       and greatest(proposer_id, opponent_id) = greatest(new.proposer_id, new.opponent_id);
    insert into public.standing_bets (club_id, proposer_id, opponent_id, kind, front_cents, back_cents, overall_cents, birdie_cents, note, source_bet_id)
    values (new.club_id, new.proposer_id, new.opponent_id, new.kind, new.front_cents, new.back_cents, new.overall_cents, new.birdie_cents, new.note, new.id)
    returning id into v_id;
    update public.bets set standing_bet_id = v_id where id = new.id;
    perform analytics.emit('recurring_bet_started', 'rbs:' || v_id, new.club_id, null, new.game_id,
      jsonb_build_object('kind', new.kind), now(), 'server', new.opponent_id, 'bets');
  end if;
  return null;
end $$;
create trigger zy_standing_bets after update of status on public.bets
  for each row execute function private.t_bet_becomes_standing();

-- 1v1 offers can be marked recurring.
drop function public.propose_bet(uuid, uuid, public.bet_kind, int, int, int, int, text);
create function public.propose_bet(
  p_game uuid, p_opponent uuid, p_kind public.bet_kind,
  p_front int, p_back int, p_overall int, p_birdie int, p_note text default null, p_recurring boolean default false)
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
                           awaiting_id, offered_by, note, recurring)
  values (p_game, v_uid, p_opponent, p_kind, p_front, p_back, p_overall, p_birdie, p_opponent, v_uid, nullif(btrim(p_note), ''), coalesce(p_recurring, false))
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.propose_bet(uuid, uuid, public.bet_kind, int, int, int, int, text, boolean) from public, anon;
grant execute on function public.propose_bet(uuid, uuid, public.bet_kind, int, int, int, int, text, boolean) to authenticated;

-- Either golfer stops it: future weeks only.
create or replace function public.stop_standing_bet(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); s public.standing_bets;
begin
  select * into s from public.standing_bets where id = p_id for update;
  if not found or v_uid not in (s.proposer_id, s.opponent_id) then raise exception 'Only the two golfers can stop this bet'; end if;
  if s.status <> 'active' then return; end if;
  update public.standing_bets set status = 'stopped', stopped_at = now(), stopped_by = v_uid where id = p_id;
  perform analytics.emit('recurring_bet_stopped', 'rbx:' || p_id, s.club_id, null, null, '{}'::jsonb, now(), 'server', v_uid, 'bets');
end $$;
revoke all on function public.stop_standing_bet(uuid) from public, anon;
grant execute on function public.stop_standing_bet(uuid) to authenticated;
revoke all on function private.apply_standing_bets(uuid) from public, anon;

-- measurement
insert into analytics.event_registry (name, category, source, meaningful, organizer, feature_key, required_props, description) values
('recurring_bet_started', 'bets', 'server', true,  false, 'bets', '{}', 'A 1v1 bet was agreed as recurring (every week both golfers play).'),
('recurring_bet_stopped', 'bets', 'server', true,  false, 'bets', '{}', 'A golfer stopped a recurring 1v1 bet.')
on conflict (name) do nothing;
update analytics.features set use_events = (select array_agg(distinct e) from unnest(use_events || '{recurring_bet_started,recurring_bet_stopped}'::text[]) e)
 where key = 'bets';
