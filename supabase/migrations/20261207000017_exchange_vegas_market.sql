-- Exchange: a "Vegas winner" market on Vegas bets (the team with more Vegas points over 18 holes; 0 points = tie,
-- voided). Stored as the bet's 'overall' result, recorded from the app's Vegas engine when results are official.
-- Switched by its own market key, "vegas".
update public.exchange_settings set markets = markets || '{"vegas": true}'::jsonb where id = 1 and not (markets ? 'vegas');
alter table public.exchange_settings alter column markets set default '{"overall": true, "front": false, "back": false, "vegas": true}'::jsonb;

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
  select * into b from public.bets where id = p_bet for share;
  if not found or b.status <> 'accepted' then raise exception 'Offers are only for accepted bets'; end if;
  if b.format = 'vegas' then
    -- Vegas has one market: who has more Vegas points over 18 holes (stored as the 'overall' market)
    if p_market <> 'overall' then raise exception 'Vegas bets only have the Vegas winner market'; end if;
    if not coalesce((s.markets ->> 'vegas')::boolean, false) then raise exception 'That market isn''t available'; end if;
  elsif not coalesce((s.markets ->> p_market::text)::boolean, false) then
    raise exception 'That market isn''t available';
  end if;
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
