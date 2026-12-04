-- 2v2 better-ball bets.
-- A bet has a format: 'single' (1v1, as before) or 'better_ball' (two partners vs two partners, best ball per hole).
-- Team bets need everyone involved (the proposer's partner and both opponents) to accept the same terms.
-- Amounts are per person: each player on the winning side wins the amount from their counterpart.

alter table public.bets
  add column format text not null default 'single' check (format in ('single', 'better_ball')),
  add column proposer_partner_id uuid references public.profiles (id) on delete cascade,
  add column opponent_partner_id uuid references public.profiles (id) on delete cascade,
  add column waiting_on uuid[] not null default '{}';  -- team bets: who still has to accept the current terms

alter table public.bets add constraint bets_format_players check (
  (format = 'single' and proposer_partner_id is null and opponent_partner_id is null)
  or (format = 'better_ball' and proposer_partner_id is not null and opponent_partner_id is not null
      and proposer_partner_id not in (proposer_id, opponent_id, opponent_partner_id)
      and opponent_partner_id not in (proposer_id, opponent_id))
);
create index bets_proposer_partner_idx on public.bets (proposer_partner_id);
create index bets_opponent_partner_idx on public.bets (opponent_partner_id);

-- The one-live-bet-per-pair rule is for 1v1 bets only.
drop index if exists public.bets_one_per_pair;
create unique index bets_one_per_pair on public.bets (game_id, least(proposer_id, opponent_id), greatest(proposer_id, opponent_id))
  where status in ('offered', 'accepted') and format = 'single';

-- The four players of a bet (two for 1v1).
create or replace function private.bet_players(b public.bets) returns uuid[]
language sql immutable set search_path = '' as $$
  select array_remove(array[b.proposer_id, b.proposer_partner_id, b.opponent_id, b.opponent_partner_id], null);
$$;

create or replace function public.propose_team_bet(
  p_game uuid, p_partner uuid, p_opponent uuid, p_opponent_partner uuid, p_kind public.bet_kind,
  p_front int, p_back int, p_overall int, p_birdie int, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_all uuid[];
  v_id uuid;
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  v_all := array[v_uid, p_partner, p_opponent, p_opponent_partner];
  if p_partner is null or p_opponent is null or p_opponent_partner is null then raise exception 'Pick a partner and two opponents'; end if;
  if (select count(distinct x) from unnest(v_all) x) < 4 then raise exception 'Pick four different golfers'; end if;
  if not exists (select 1 from public.games where id = p_game and format = 'sunday_game') then
    raise exception 'Bets are only for Sunday Game rounds for now';
  end if;
  if (select count(*) from public.registrations where game_id = p_game and status = 'registered' and user_id = any (v_all)) < 4 then
    raise exception 'All four golfers need to be signed up for this game';
  end if;
  if private.bet_closed(p_game, v_uid, p_partner) or private.bet_closed(p_game, p_opponent, p_opponent_partner) then
    raise exception 'Too late: the round has started';
  end if;
  if coalesce(p_front, 0) + coalesce(p_back, 0) + coalesce(p_overall, 0) + coalesce(p_birdie, 0) <= 0 then
    raise exception 'Enter at least one amount';
  end if;
  if exists (select 1 from public.bets b where b.game_id = p_game and b.format = 'better_ball' and b.status in ('offered', 'accepted')
             and ((array[b.proposer_id, b.proposer_partner_id] @> array[v_uid, p_partner]
                   and array[b.opponent_id, b.opponent_partner_id] @> array[p_opponent, p_opponent_partner])
               or (array[b.opponent_id, b.opponent_partner_id] @> array[v_uid, p_partner]
                   and array[b.proposer_id, b.proposer_partner_id] @> array[p_opponent, p_opponent_partner]))) then
    raise exception 'These two teams already have a bet this week';
  end if;
  insert into public.bets (game_id, format, proposer_id, proposer_partner_id, opponent_id, opponent_partner_id, kind,
                           front_cents, back_cents, overall_cents, birdie_cents, waiting_on, offered_by, note)
  values (p_game, 'better_ball', v_uid, p_partner, p_opponent, p_opponent_partner, p_kind,
          coalesce(p_front, 0), coalesce(p_back, 0), coalesce(p_overall, 0), coalesce(p_birdie, 0),
          array[p_partner, p_opponent, p_opponent_partner], v_uid, nullif(btrim(p_note), ''))
  returning id into v_id;
  return v_id;
end $$;

-- Same signature as before; team bets get their own branch.
create or replace function public.respond_bet(
  p_bet uuid, p_action text, p_kind public.bet_kind default null,
  p_front int default null, p_back int default null, p_overall int default null, p_birdie int default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  b public.bets;
  v_closed boolean;
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  select * into b from public.bets where id = p_bet for update;
  if not found then raise exception 'Bet not found'; end if;
  v_closed := private.bet_closed(b.game_id, b.proposer_id, b.opponent_id)
           or (b.format = 'better_ball' and private.bet_closed(b.game_id, b.proposer_partner_id, b.opponent_partner_id));

  if p_action = 'cancel' then
    if b.status = 'offered' and v_uid = any (private.bet_players(b)) then null;
    elsif b.status in ('offered', 'accepted') and (private.is_admin() or private.can_manage_game(b.game_id)) then null;
    else raise exception 'This bet can''t be cancelled'; end if;
    update public.bets set status = 'cancelled', awaiting_id = null, waiting_on = '{}' where id = p_bet;
    return;
  end if;
  if b.status <> 'offered' then raise exception 'This bet is no longer open'; end if;

  if b.format = 'better_ball' then
    if not (v_uid = any (b.waiting_on)) then raise exception 'You''re not waiting to answer this bet'; end if;
    if p_action = 'decline' then
      update public.bets set status = 'declined', waiting_on = '{}' where id = p_bet;
    elsif p_action = 'accept' then
      if v_closed then raise exception 'Too late: the round has started'; end if;
      update public.bets set waiting_on = array_remove(waiting_on, v_uid) where id = p_bet;
      update public.bets set status = 'accepted', accepted_at = now() where id = p_bet and waiting_on = '{}';
    elsif p_action = 'counter' then
      if v_closed then raise exception 'Too late: the round has started'; end if;
      if coalesce(p_front, 0) + coalesce(p_back, 0) + coalesce(p_overall, 0) + coalesce(p_birdie, 0) <= 0 then
        raise exception 'Enter at least one amount';
      end if;
      -- new terms: everyone else has to accept again
      update public.bets
         set kind = coalesce(p_kind, kind), front_cents = coalesce(p_front, 0), back_cents = coalesce(p_back, 0),
             overall_cents = coalesce(p_overall, 0), birdie_cents = coalesce(p_birdie, 0),
             offered_by = v_uid, waiting_on = array_remove(private.bet_players(b), v_uid), counters = counters + 1
       where id = p_bet;
    else
      raise exception 'Unknown action %', p_action;
    end if;
    return;
  end if;

  -- 1v1 (unchanged)
  if b.awaiting_id is distinct from v_uid then raise exception 'It''s the other golfer''s turn to answer'; end if;
  if p_action = 'decline' then
    update public.bets set status = 'declined', awaiting_id = null where id = p_bet;
  elsif p_action = 'accept' then
    if v_closed then raise exception 'Too late: the round has started'; end if;
    update public.bets set status = 'accepted', awaiting_id = null, accepted_at = now() where id = p_bet;
  elsif p_action = 'counter' then
    if v_closed then raise exception 'Too late: the round has started'; end if;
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

revoke all on function private.bet_players(public.bets) from public, anon;
grant execute on function private.bet_players(public.bets) to authenticated;
revoke execute on function public.propose_team_bet(uuid, uuid, uuid, uuid, public.bet_kind, int, int, int, int, text) from public, anon;
grant execute on function public.propose_team_bet(uuid, uuid, uuid, uuid, public.bet_kind, int, int, int, int, text) to authenticated;
