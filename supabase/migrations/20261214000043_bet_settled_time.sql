-- Bet results are now recorded at every finalization (not only when the exchange is on), and past games can be
-- filled in. A bet's "settled" event is timed when its game was made official, not when the result row was written,
-- so filling in history doesn't make old bets look settled this week.
create or replace function analytics.t_bet_results() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_game uuid; v_ts timestamptz;
begin
  select b.game_id, coalesce(g.finalized_at, new.recorded_at) into v_game, v_ts
    from public.bets b join public.games g on g.id = b.game_id where b.id = new.bet_id;
  perform analytics.emit('bet_settled', 'bs:' || new.bet_id, new.club_id, null, v_game, '{}', least(v_ts, new.recorded_at), 'server', new.recorded_by);
  return null;
end $$;
