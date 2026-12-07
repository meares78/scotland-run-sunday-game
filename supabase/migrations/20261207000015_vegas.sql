-- Vegas: a 2v2 gross bet. Each hole a team's two scores make a number (low score first); the lower number wins the
-- difference in points. A birdie flips the other team's number (high score first); two under par (two birdies or an
-- eagle) flips and doubles it. Paid per point, on the 18-hole total, per person. Scoring is done by the app's engine.
-- Same offer/accept/counter flow as 2v2 better ball (all four must accept the same terms).

alter table public.bets add column point_cents int check (point_cents is null or point_cents > 0);
alter table public.bets drop constraint bets_format_check;
alter table public.bets add constraint bets_format_check check (format in ('single', 'better_ball', 'vegas'));
alter table public.bets drop constraint bets_format_players;
alter table public.bets add constraint bets_format_players check (
  (format = 'single' and proposer_partner_id is null and opponent_partner_id is null)
  or (format in ('better_ball', 'vegas') and proposer_partner_id is not null and opponent_partner_id is not null
      and proposer_partner_id not in (proposer_id, opponent_id, opponent_partner_id)
      and opponent_partner_id not in (proposer_id, opponent_id))
);
-- Nassau bets need at least one amount; Vegas uses point_cents instead
do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.bets'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%front_cents + back_cents)%' and pg_get_constraintdef(oid) not like '%vegas%' loop
    execute format('alter table public.bets drop constraint %I', c);
  end loop;
end $$;
alter table public.bets add constraint bets_has_amount check (format = 'vegas' or front_cents + back_cents + overall_cents + birdie_cents > 0);
alter table public.bets add constraint bets_vegas_terms check (format <> 'vegas' or (kind = 'gross' and point_cents is not null));

create or replace function public.propose_vegas_bet(
  p_game uuid, p_partner uuid, p_opponent uuid, p_opponent_partner uuid, p_point int, p_note text default null)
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
  if coalesce(p_point, 0) <= 0 then raise exception 'Enter an amount per point'; end if;
  if exists (select 1 from public.bets b where b.game_id = p_game and b.format = 'vegas' and b.status in ('offered', 'accepted')
             and ((array[b.proposer_id, b.proposer_partner_id] @> array[v_uid, p_partner]
                   and array[b.opponent_id, b.opponent_partner_id] @> array[p_opponent, p_opponent_partner])
               or (array[b.opponent_id, b.opponent_partner_id] @> array[v_uid, p_partner]
                   and array[b.proposer_id, b.proposer_partner_id] @> array[p_opponent, p_opponent_partner]))) then
    raise exception 'These two teams already have a Vegas bet this week';
  end if;
  insert into public.bets (game_id, format, proposer_id, proposer_partner_id, opponent_id, opponent_partner_id, kind,
                           front_cents, back_cents, overall_cents, birdie_cents, point_cents, waiting_on, offered_by, note)
  values (p_game, 'vegas', v_uid, p_partner, p_opponent, p_opponent_partner, 'gross', 0, 0, 0, 0, p_point,
          array[p_partner, p_opponent, p_opponent_partner], v_uid, nullif(btrim(p_note), ''))
  returning id into v_id;
  return v_id;
end $$;

-- respond_bet gains p_point (Vegas counter-offers); team branch covers Vegas
drop function public.respond_bet(uuid, text, public.bet_kind, int, int, int, int);
create function public.respond_bet(
  p_bet uuid, p_action text, p_kind public.bet_kind default null,
  p_front int default null, p_back int default null, p_overall int default null, p_birdie int default null,
  p_point int default null)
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
           or (b.format <> 'single' and private.bet_closed(b.game_id, b.proposer_partner_id, b.opponent_partner_id));

  if p_action = 'cancel' then
    if b.status = 'offered' and v_uid = any (private.bet_players(b)) then null;
    elsif b.status in ('offered', 'accepted') and (private.is_admin() or private.can_manage_game(b.game_id)) then null;
    else raise exception 'This bet can''t be cancelled'; end if;
    update public.bets set status = 'cancelled', awaiting_id = null, waiting_on = '{}' where id = p_bet;
    return;
  end if;
  if b.status <> 'offered' then raise exception 'This bet is no longer open'; end if;

  if b.format in ('better_ball', 'vegas') then
    if not (v_uid = any (b.waiting_on)) then raise exception 'You''re not waiting to answer this bet'; end if;
    if p_action = 'decline' then
      update public.bets set status = 'declined', waiting_on = '{}' where id = p_bet;
    elsif p_action = 'accept' then
      if v_closed then raise exception 'Too late: the round has started'; end if;
      update public.bets set waiting_on = array_remove(waiting_on, v_uid) where id = p_bet;
      update public.bets set status = 'accepted', accepted_at = now() where id = p_bet and waiting_on = '{}';
    elsif p_action = 'counter' and b.format = 'vegas' then
      if v_closed then raise exception 'Too late: the round has started'; end if;
      if coalesce(p_point, 0) <= 0 then raise exception 'Enter an amount per point'; end if;
      update public.bets
         set point_cents = p_point, offered_by = v_uid, waiting_on = array_remove(private.bet_players(b), v_uid), counters = counters + 1
       where id = p_bet;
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

-- alerts: Vegas offers wait on everyone like 2v2
create or replace function public.push_targets(p_event text, p_ref uuid, p_user uuid default null)
returns table (user_id uuid, endpoint text, p256dh text, auth text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_users uuid[] := '{}';
  v_cat text;
  b public.bets;
  o public.exchange_offers;
  v_game uuid;
begin
  if v_uid is null then return; end if;
  if p_event = 'bet' then
    v_cat := 'bets';
    select * into b from public.bets where id = p_ref;
    if not found or not (v_uid = any (private.bet_players(b))) then return; end if;
    if b.status = 'offered' then
      v_users := case when b.format <> 'single' then b.waiting_on else array[b.awaiting_id] end;
    else
      v_users := private.bet_players(b);
    end if;
  elsif p_event = 'sign' then
    v_cat := 'cards';
    select game_id into v_game from public.groups where id = p_ref;
    if v_game is null then return; end if;
    if not (private.can_manage_game(v_game)
            or exists (select 1 from public.scorekeeper_assignments k where k.group_id = p_ref and k.user_id = v_uid and k.active)) then
      return;
    end if;
    select coalesce(array_agg(c.user_id), '{}') into v_users from public.scorecards c
     where c.group_id = p_ref and c.status = 'submitted' and c.signed_at is null;
  elsif p_event in ('entry_paid', 'paid_out') then
    v_cat := 'payments';
    if p_user is null or not private.can_manage_game(p_ref) then return; end if;
    if not exists (select 1 from public.payment_marks m where m.game_id = p_ref and m.user_id = p_user
                   and (case when p_event = 'entry_paid' then m.entry_paid_at else m.paid_out_at end) is not null) then
      return;
    end if;
    v_users := array[p_user];
  elsif p_event = 'exchange' then
    v_cat := 'exchange';
    select * into o from public.exchange_offers where id = p_ref;
    if not found then return; end if;
    -- a party, an admin/organizer, or anyone whose action just changed it (e.g. a refresh that expired it)
    if not (v_uid in (o.creator_id, o.taker_id) or private.is_admin() or private.can_manage_game(o.game_id)
            or exists (select 1 from public.exchange_events ev where ev.offer_id = o.id and ev.at > now() - interval '2 minutes')) then
      return;
    end if;
    v_users := array_remove(array[o.creator_id, o.taker_id], null);
  else
    return;
  end if;

  return query
    select s.user_id, s.endpoint, s.p256dh, s.auth
      from public.push_subscriptions s
      join public.profiles p on p.id = s.user_id
     where s.user_id = any (v_users) and s.user_id <> v_uid
       and coalesce((p.notify_prefs ->> v_cat)::boolean, true);
end $$;

-- the exchange's markets are Nassau matches only
create or replace function public.create_exchange_offer(p_bet uuid, p_market public.exchange_market, p_pick text, p_odds int, p_stake int)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  s public.exchange_settings;
  b public.bets;
  v_risk int;
  v_id uuid;
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  select * into s from public.exchange_settings where id = 1;
  if not coalesce(s.enabled, false) then raise exception 'The exchange is turned off'; end if;
  if not coalesce((s.markets ->> p_market::text)::boolean, false) then raise exception 'That market isn''t available'; end if;
  select * into b from public.bets where id = p_bet for share;
  if not found or b.status <> 'accepted' then raise exception 'Offers are only for accepted bets'; end if;
  if b.format not in ('single', 'better_ball') then raise exception 'Exchange markets are only for Nassau bets'; end if;
  if not exists (select 1 from public.games where id = b.game_id and format = 'sunday_game') then raise exception 'Offers are only for Sunday Game rounds'; end if;
  if v_uid = any (private.bet_players(b)) then raise exception 'You can''t make offers on a match you''re playing in'; end if;
  perform private.exchange_sweep(p_bet);
  if private.exchange_locked(p_bet) then raise exception 'This match is closed to offers (it has started or is about to)'; end if;
  if p_pick not in ('a', 'b') then raise exception 'Pick a side'; end if;
  if p_odds is null or abs(p_odds) < 100 then raise exception 'American odds are +100 or more, or -100 or less'; end if;
  if p_odds < s.min_odds or p_odds > s.max_odds then raise exception 'Odds must be between % and +%', s.min_odds, s.max_odds; end if;
  if p_stake is null or p_stake < 1 then raise exception 'Stake must be at least 1 credit'; end if;
  if p_stake > s.max_stake then raise exception 'Most you can risk on one offer is % credits', s.max_stake; end if;
  v_risk := case when p_odds > 0 then (p_stake * p_odds) / 100 else (p_stake * 100) / (-p_odds) end;  -- whole credits, rounded down
  if v_risk < 1 then raise exception 'Stake is too small for these odds'; end if;
  if v_risk > s.max_stake then raise exception 'The other side would risk % credits; the most per side is %', v_risk, s.max_stake; end if;
  if private.exchange_exposure(v_uid) + p_stake > s.max_exposure then
    raise exception 'That would put more than % credits at risk at once', s.max_exposure;
  end if;
  insert into public.exchange_offers (bet_id, game_id, market, pick, odds, stake, taker_risk, creator_id)
  values (p_bet, b.game_id, p_market, p_pick, p_odds, p_stake, v_risk, v_uid) returning id into v_id;
  insert into public.exchange_events (offer_id, to_status, actor, reason) values (v_id, 'open', v_uid, 'Offer created');
  return v_id;
end $$;

revoke execute on function public.propose_vegas_bet(uuid, uuid, uuid, uuid, int, text) from public, anon;
grant execute on function public.propose_vegas_bet(uuid, uuid, uuid, uuid, int, text) to authenticated;
revoke execute on function public.respond_bet(uuid, text, public.bet_kind, int, int, int, int, int) from public, anon;
grant execute on function public.respond_bet(uuid, text, public.bet_kind, int, int, int, int, int) to authenticated;
