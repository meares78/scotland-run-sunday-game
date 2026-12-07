-- Simulated Betting Exchange (PLAY CREDITS ONLY).
-- Golfers back an outcome of an existing ACCEPTED Nassau bet at user-set American odds; another golfer takes the other side.
-- Credits are fictional: not purchasable, not redeemable, not transferable, no monetary value. No payments of any kind.
-- Results come only from the existing Nassau engine (recorded per bet and market when a game's results are made official).
-- Everything is behind a feature flag (exchange_settings.enabled), off by default.

-- ---------------------------------------------------------------- settings / feature flag
create table public.exchange_settings (
  id smallint primary key default 1 check (id = 1),
  enabled boolean not null default false,
  markets jsonb not null default '{"overall": true, "front": false, "back": false}'::jsonb,
  max_stake int not null default 100 check (max_stake > 0),        -- most either side can risk on one offer
  max_exposure int not null default 300 check (max_exposure > 0),  -- most one golfer can have at risk at once
  min_odds int not null default -500 check (min_odds <= -100),
  max_odds int not null default 500 check (max_odds >= 100),
  lock_time time not null default '07:00',                         -- game-day cutoff (Eastern), the fail-closed safety net
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);
insert into public.exchange_settings default values;
alter table public.exchange_settings enable row level security;
create policy "read exchange settings" on public.exchange_settings for select to authenticated using (true);
grant select on public.exchange_settings to authenticated;

create type public.exchange_market as enum ('front', 'back', 'overall');
-- 'draft' lives only on the confirm screen; it is never stored.
create type public.exchange_status as enum
  ('open', 'accepted', 'locked', 'pending_result', 'settled', 'cancelled', 'expired', 'voided', 'under_review');

-- ---------------------------------------------------------------- results from the existing engine
-- One row per accepted bet and market, written when a game's results are made official. outcome: a = proposer side won,
-- b = opponent side won, push = halved, void = no result (card not finished).
create table public.bet_results (
  bet_id uuid not null references public.bets (id) on delete cascade,
  market public.exchange_market not null,
  outcome text not null check (outcome in ('a', 'b', 'push', 'void')),
  recorded_at timestamptz not null default now(),
  recorded_by uuid references public.profiles (id),
  primary key (bet_id, market)
);
alter table public.bet_results enable row level security;
create policy "read bet results" on public.bet_results for select to authenticated using (true);
grant select on public.bet_results to authenticated;

-- ---------------------------------------------------------------- offers
create table public.exchange_offers (
  id uuid primary key default gen_random_uuid(),
  bet_id uuid not null references public.bets (id) on delete restrict,
  game_id uuid not null references public.games (id) on delete restrict,
  market public.exchange_market not null,
  pick text not null check (pick in ('a', 'b')),          -- side of the bet the creator backs (a = proposer side)
  odds int not null check (abs(odds) >= 100),             -- creator's American odds
  stake int not null check (stake > 0),                   -- credits the creator risks
  taker_risk int not null check (taker_risk > 0),         -- credits the taker risks (= creator's potential profit)
  creator_id uuid not null references public.profiles (id),
  taker_id uuid references public.profiles (id),
  status public.exchange_status not null default 'open',
  outcome text check (outcome in ('a', 'b', 'push', 'void')),
  creator_result int,                                     -- realized credits once settled
  taker_result int,
  settlement_round int not null default 0,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  settled_at timestamptz,
  closed_at timestamptz,
  check (taker_id is null or taker_id <> creator_id)
);
create index exchange_offers_bet_idx on public.exchange_offers (bet_id);
create index exchange_offers_game_idx on public.exchange_offers (game_id);
create index exchange_offers_status_idx on public.exchange_offers (status);
create index exchange_offers_creator_idx on public.exchange_offers (creator_id);
create index exchange_offers_taker_idx on public.exchange_offers (taker_id);
alter table public.exchange_offers enable row level security;
create policy "read exchange offers" on public.exchange_offers for select to authenticated using (true);
grant select on public.exchange_offers to authenticated;

-- Terms can never change once written (not even by an admin); the taker can be set once.
create or replace function private.exchange_terms_frozen() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.bet_id <> old.bet_id or new.game_id <> old.game_id or new.market <> old.market or new.pick <> old.pick
     or new.odds <> old.odds or new.stake <> old.stake or new.taker_risk <> old.taker_risk or new.creator_id <> old.creator_id
     or (old.taker_id is not null and new.taker_id is distinct from old.taker_id) then
    raise exception 'Offer terms can''t be changed. Cancel it and create a new one instead.';
  end if;
  return new;
end $$;
create trigger exchange_terms_frozen before update on public.exchange_offers for each row execute function private.exchange_terms_frozen();

-- ---------------------------------------------------------------- play-credit ledger (separate from all game money)
create table public.exchange_ledger (
  id bigint generated always as identity primary key,
  offer_id uuid not null references public.exchange_offers (id) on delete restrict,
  user_id uuid not null references public.profiles (id),
  credits int not null,
  kind text not null check (kind in ('settlement', 'reversal')),
  round int not null,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  unique (offer_id, user_id, kind, round)                -- settlement can't be applied twice
);
alter table public.exchange_ledger enable row level security;
create policy "read exchange ledger" on public.exchange_ledger for select to authenticated using (true);
grant select on public.exchange_ledger to authenticated;

-- ---------------------------------------------------------------- audit trail
create table public.exchange_events (
  id bigint generated always as identity primary key,
  offer_id uuid references public.exchange_offers (id) on delete restrict,
  from_status public.exchange_status,
  to_status public.exchange_status,
  actor uuid references public.profiles (id),
  reason text,
  detail jsonb,
  at timestamptz not null default now()
);
create index exchange_events_offer_idx on public.exchange_events (offer_id);
alter table public.exchange_events enable row level security;
create policy "read exchange events" on public.exchange_events for select to authenticated using (true);
grant select on public.exchange_events to authenticated;

create trigger audit_exchange_settings after update on public.exchange_settings for each row execute function private.audit_row();
create trigger audit_bet_results after insert or update or delete on public.bet_results for each row execute function private.audit_row();

-- ---------------------------------------------------------------- helpers
create or replace function private.exchange_enabled() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select enabled from public.exchange_settings where id = 1), false);
$$;

-- When the match closes to exchange activity: the earliest of the game-day cutoff and any player's group tee time.
create or replace function private.exchange_lock_at(p_bet uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select least(
    ((g.game_date + s.lock_time) at time zone 'America/New_York'),
    (select min((g.game_date + gr.tee_time) at time zone 'America/New_York')
       from public.group_members gm join public.groups gr on gr.id = gm.group_id
      where gm.game_id = g.id and gm.user_id = any (private.bet_players(b)) and gr.tee_time is not null))
  from public.bets b join public.games g on g.id = b.game_id, public.exchange_settings s
  where b.id = p_bet and s.id = 1;
$$;

-- Closed to new offers/acceptances. Fails closed: anything unknown counts as closed.
create or replace function private.exchange_locked(p_bet uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  b public.bets;
  v_lock timestamptz;
  v_state public.game_state;
begin
  select * into b from public.bets where id = p_bet;
  if not found then return true; end if;
  select state into v_state from public.games where id = b.game_id;
  if v_state is null or v_state not in ('registration_open', 'registration_closed', 'groups_published', 'ready_to_play') then return true; end if;
  v_lock := private.exchange_lock_at(p_bet);
  if v_lock is null or now() >= v_lock then return true; end if;
  if exists (select 1 from public.hole_scores h join public.scorecards c on c.id = h.scorecard_id
             where c.game_id = b.game_id and c.user_id = any (private.bet_players(b))) then
    return true;
  end if;
  return false;
end $$;

create or replace function private.exchange_move(o public.exchange_offers, p_to public.exchange_status, p_reason text, p_detail jsonb default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.exchange_offers
     set status = p_to,
         closed_at = case when p_to in ('settled', 'cancelled', 'expired', 'voided') then now() else closed_at end
   where id = o.id;
  insert into public.exchange_events (offer_id, from_status, to_status, actor, reason, detail)
  values (o.id, o.status, p_to, (select auth.uid()), p_reason, p_detail);
end $$;

-- Credits one golfer currently has at risk (open offers they created + accepted/locked/pending offers on either side).
create or replace function private.exchange_exposure(p_user uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case when creator_id = p_user then stake else taker_risk end), 0)::int
    from public.exchange_offers
   where (creator_id = p_user or taker_id = p_user)
     and status in ('open', 'accepted', 'locked', 'pending_result', 'under_review');
$$;

-- Time- and state-driven changes for one bet's offers. Idempotent. Returns the offers it changed.
create or replace function private.exchange_sweep(p_bet uuid)
returns table (offer_id uuid, status public.exchange_status)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  b public.bets;
  v_game_state public.game_state;
  o public.exchange_offers;
  v_locked boolean;
begin
  select * into b from public.bets where id = p_bet;
  select state into v_game_state from public.games where id = b.game_id;
  v_locked := private.exchange_locked(p_bet);
  for o in select * from public.exchange_offers x where x.bet_id = p_bet
             and x.status in ('open', 'accepted', 'locked', 'pending_result') for update loop
    if b.status <> 'accepted' or v_game_state = 'cancelled' then
      perform private.exchange_move(o, 'voided', case when v_game_state = 'cancelled' then 'The game was cancelled' else 'The underlying bet was called off' end);
      offer_id := o.id; status := 'voided'; return next;
    elsif v_locked and o.status = 'open' then
      perform private.exchange_move(o, 'expired', 'Nobody took it before the match started');
      offer_id := o.id; status := 'expired'; return next;
    elsif v_locked and o.status = 'accepted' then
      perform private.exchange_move(o, 'locked', 'The match started');
      offer_id := o.id; status := 'locked'; return next;
    end if;
  end loop;
end $$;

-- Anyone signed in can bring statuses up to date (only time/state-driven changes happen here).
create or replace function public.exchange_refresh(p_game uuid default null)
returns table (offer_id uuid, status public.exchange_status)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare v_bet uuid;
begin
  if (select auth.uid()) is null then return; end if;
  for v_bet in select distinct x.bet_id from public.exchange_offers x
                where x.status in ('open', 'accepted', 'locked', 'pending_result') and (p_game is null or x.game_id = p_game) loop
    return query select * from private.exchange_sweep(v_bet);
  end loop;
end $$;

-- ---------------------------------------------------------------- golfer actions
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

create or replace function public.accept_exchange_offer(p_offer uuid, p_odds int, p_stake int, p_taker_risk int)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  s public.exchange_settings;
  o public.exchange_offers;
  b public.bets;
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  select * into s from public.exchange_settings where id = 1;
  if not coalesce(s.enabled, false) then raise exception 'The exchange is turned off'; end if;
  select * into o from public.exchange_offers where id = p_offer for update;   -- one taker: concurrent accepts queue here
  if not found then raise exception 'Offer not found'; end if;
  if o.odds <> p_odds or o.stake <> p_stake or o.taker_risk <> p_taker_risk then raise exception 'The terms you saw don''t match this offer'; end if;
  if o.creator_id = v_uid then raise exception 'You can''t take your own offer'; end if;
  select * into b from public.bets where id = o.bet_id;
  if v_uid = any (private.bet_players(b)) then raise exception 'You can''t take offers on a match you''re playing in'; end if;
  perform private.exchange_sweep(o.bet_id);
  select * into o from public.exchange_offers where id = p_offer;
  if o.status <> 'open' then raise exception 'This offer is no longer open (%)', o.status; end if;
  if private.exchange_locked(o.bet_id) then raise exception 'This match is closed to offers'; end if;
  if private.exchange_exposure(v_uid) + o.taker_risk > s.max_exposure then
    raise exception 'That would put more than % credits at risk at once', s.max_exposure;
  end if;
  update public.exchange_offers set taker_id = v_uid, status = 'accepted', accepted_at = now() where id = p_offer;
  insert into public.exchange_events (offer_id, from_status, to_status, actor, reason) values (p_offer, 'open', 'accepted', v_uid, 'Offer accepted');
end $$;

create or replace function public.cancel_exchange_offer(p_offer uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.exchange_offers;
begin
  select * into o from public.exchange_offers where id = p_offer for update;
  if not found then raise exception 'Offer not found'; end if;
  if o.creator_id <> (select auth.uid()) then raise exception 'Only the golfer who made the offer can cancel it'; end if;
  if o.status <> 'open' then raise exception 'Only open offers can be cancelled; accepted offers are binding'; end if;
  perform private.exchange_move(o, 'cancelled', 'Cancelled by the golfer who made it');
end $$;

-- ---------------------------------------------------------------- settlement
create or replace function private.exchange_apply(o public.exchange_offers, p_outcome text, p_reason text)
returns public.exchange_status language plpgsql security definer set search_path = '' as $$
declare
  v_round int := o.settlement_round + 1;
  c int; t int;
begin
  if p_outcome = 'void' then
    if o.status <> 'pending_result' then perform private.exchange_move(o, 'pending_result', 'No result yet: the match wasn''t completed'); end if;
    update public.exchange_offers set outcome = 'void' where id = o.id;
    return 'pending_result';
  elsif p_outcome = 'push' then
    update public.exchange_offers set outcome = 'push', creator_result = 0, taker_result = 0 where id = o.id;
    perform private.exchange_move(o, 'voided', 'Tie: the match was halved, so nobody wins or loses', jsonb_build_object('outcome', 'push'));
    return 'voided';
  end if;
  if p_outcome = o.pick then c := o.taker_risk; t := -o.taker_risk; else c := -o.stake; t := o.stake; end if;
  insert into public.exchange_ledger (offer_id, user_id, credits, kind, round, created_by)
  values (o.id, o.creator_id, c, 'settlement', v_round, (select auth.uid())),
         (o.id, o.taker_id, t, 'settlement', v_round, (select auth.uid()));
  update public.exchange_offers
     set outcome = p_outcome, creator_result = c, taker_result = t, settlement_round = v_round, settled_at = now()
   where id = o.id;
  perform private.exchange_move(o, 'settled', p_reason, jsonb_build_object('outcome', p_outcome, 'creator', c, 'taker', t, 'round', v_round));
  return 'settled';
end $$;

create or replace function private.exchange_settle_bet(p_bet uuid)
returns table (offer_id uuid, status public.exchange_status)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  o public.exchange_offers;
  r public.bet_results;
begin
  return query select * from private.exchange_sweep(p_bet);
  for o in select * from public.exchange_offers x where x.bet_id = p_bet
             and (x.status in ('accepted', 'locked', 'pending_result', 'settled') or (x.status = 'voided' and x.outcome = 'push'))
           order by x.created_at for update loop
    select * into r from public.bet_results where bet_id = p_bet and market = o.market;
    continue when not found;
    if o.status = 'settled' or o.status = 'voided' then   -- settled, or voided because the match was halved
      if r.outcome is distinct from o.outcome then
        perform private.exchange_move(o, 'under_review', 'The result was corrected after this offer settled',
                                      jsonb_build_object('settled_outcome', o.outcome, 'new_outcome', r.outcome));
        offer_id := o.id; status := 'under_review'; return next;
      end if;
    elsif o.status = 'pending_result' and r.outcome = 'void' then
      continue;  -- still no result
    else
      offer_id := o.id; status := private.exchange_apply(o, r.outcome, 'Settled from the official result'); return next;
    end if;
  end loop;
end $$;

-- Called when a game's results are made official: the outcome of every accepted bet's front, back and overall match,
-- computed by the existing Nassau engine. Only the game's organizer or an admin; only for official results.
create or replace function public.record_bet_results(p_game uuid, p_results jsonb)
returns table (offer_id uuid, status public.exchange_status)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_uid uuid := (select auth.uid());
  e jsonb;
  m public.exchange_market;
  v_out text;
  v_bet uuid;
begin
  if not (private.is_admin() or private.can_manage_game(p_game)) then raise exception 'Only the organizer or an admin can record results'; end if;
  if not exists (select 1 from public.games where id = p_game and state = 'finalized') then raise exception 'Results must be official first'; end if;
  for e in select * from jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) loop
    v_bet := (e ->> 'bet_id')::uuid;
    if not exists (select 1 from public.bets bb where bb.id = v_bet and bb.game_id = p_game and bb.status = 'accepted') then continue; end if;
    foreach m in array enum_range(null::public.exchange_market) loop
      v_out := e ->> m::text;
      continue when v_out is null or v_out not in ('a', 'b', 'push', 'void');
      insert into public.bet_results (bet_id, market, outcome, recorded_by) values (v_bet, m, v_out, v_uid)
      on conflict (bet_id, market) do update set outcome = excluded.outcome, recorded_at = now(), recorded_by = excluded.recorded_by
        where public.bet_results.outcome is distinct from excluded.outcome;
    end loop;
    return query select * from private.exchange_settle_bet(v_bet);
  end loop;
end $$;

-- ---------------------------------------------------------------- admin controls (every change is logged with who/why/when)
create or replace function public.exchange_admin_settings(p jsonb, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare old public.exchange_settings;
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;
  select * into old from public.exchange_settings where id = 1;
  update public.exchange_settings set
    enabled = coalesce((p ->> 'enabled')::boolean, enabled),
    markets = case when p ? 'markets' then markets || (p -> 'markets') else markets end,
    max_stake = coalesce((p ->> 'max_stake')::int, max_stake),
    max_exposure = coalesce((p ->> 'max_exposure')::int, max_exposure),
    min_odds = coalesce((p ->> 'min_odds')::int, min_odds),
    max_odds = coalesce((p ->> 'max_odds')::int, max_odds),
    lock_time = coalesce((p ->> 'lock_time')::time, lock_time),
    updated_by = (select auth.uid()), updated_at = now()
  where id = 1;
  insert into public.exchange_events (actor, reason, detail)
  values ((select auth.uid()), coalesce(nullif(btrim(p_reason), ''), 'Settings changed'), jsonb_build_object('before', to_jsonb(old), 'change', p));
end $$;

create or replace function private.exchange_reverse(o public.exchange_offers)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if o.settlement_round > 0 and o.creator_result is not null and o.creator_result <> 0 then
    insert into public.exchange_ledger (offer_id, user_id, credits, kind, round, created_by)
    values (o.id, o.creator_id, -o.creator_result, 'reversal', o.settlement_round, (select auth.uid())),
           (o.id, o.taker_id, -o.taker_result, 'reversal', o.settlement_round, (select auth.uid()))
    on conflict do nothing;
  end if;
end $$;

-- Void an offer with a documented reason. Reverses any settled credits.
create or replace function public.exchange_admin_void(p_offer uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.exchange_offers;
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  select * into o from public.exchange_offers where id = p_offer for update;
  if not found then raise exception 'Offer not found'; end if;
  if o.status in ('cancelled', 'expired', 'voided') then raise exception 'This offer is already closed'; end if;
  if o.status in ('settled', 'under_review') then
    perform private.exchange_reverse(o);
    update public.exchange_offers set creator_result = 0, taker_result = 0 where id = p_offer;
  end if;
  perform private.exchange_move(o, 'voided', 'Voided by an admin: ' || btrim(p_reason));
end $$;

-- Re-settle an offer under review against the corrected official result (reverses the old credits, applies the new).
create or replace function public.exchange_admin_resettle(p_offer uuid, p_reason text)
returns public.exchange_status language plpgsql security definer set search_path = '' as $$
declare
  o public.exchange_offers;
  r public.bet_results;
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  select * into o from public.exchange_offers where id = p_offer for update;
  if not found or o.status <> 'under_review' then raise exception 'Only offers under review can be re-settled'; end if;
  select * into r from public.bet_results where bet_id = o.bet_id and market = o.market;
  if not found then raise exception 'There is no recorded result for this match'; end if;
  perform private.exchange_reverse(o);
  update public.exchange_offers set creator_result = null, taker_result = null where id = p_offer;
  select * into o from public.exchange_offers where id = p_offer;
  return private.exchange_apply(o, r.outcome, 'Re-settled by an admin: ' || btrim(p_reason));
end $$;

-- ---------------------------------------------------------------- alerts: who to tell about an exchange offer change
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
      v_users := case when b.format = 'better_ball' then b.waiting_on else array[b.awaiting_id] end;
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

-- ---------------------------------------------------------------- grants
revoke all on function private.exchange_terms_frozen(), private.exchange_enabled(), private.exchange_lock_at(uuid),
  private.exchange_locked(uuid), private.exchange_move(public.exchange_offers, public.exchange_status, text, jsonb),
  private.exchange_exposure(uuid), private.exchange_sweep(uuid), private.exchange_apply(public.exchange_offers, text, text),
  private.exchange_settle_bet(uuid), private.exchange_reverse(public.exchange_offers) from public, anon;
grant execute on function private.exchange_enabled(), private.exchange_lock_at(uuid), private.exchange_locked(uuid),
  private.exchange_exposure(uuid) to authenticated;
revoke execute on function public.exchange_refresh(uuid), public.create_exchange_offer(uuid, public.exchange_market, text, int, int),
  public.accept_exchange_offer(uuid, int, int, int), public.cancel_exchange_offer(uuid), public.record_bet_results(uuid, jsonb),
  public.exchange_admin_settings(jsonb, text), public.exchange_admin_void(uuid, text), public.exchange_admin_resettle(uuid, text)
  from public, anon;
grant execute on function public.exchange_refresh(uuid), public.create_exchange_offer(uuid, public.exchange_market, text, int, int),
  public.accept_exchange_offer(uuid, int, int, int), public.cancel_exchange_offer(uuid), public.record_bet_results(uuid, jsonb),
  public.exchange_admin_settings(jsonb, text), public.exchange_admin_void(uuid, text), public.exchange_admin_resettle(uuid, text)
  to authenticated;

-- Public read helpers for the app: lock time and whether a match is still open to offers.
create or replace function public.exchange_match_status(p_bets uuid[])
returns table (bet_id uuid, lock_at timestamptz, locked boolean)
language sql stable security definer set search_path = '' as $$
  select x, private.exchange_lock_at(x), private.exchange_locked(x) from unnest(p_bets) x;
$$;
revoke execute on function public.exchange_match_status(uuid[]) from public, anon;
grant execute on function public.exchange_match_status(uuid[]) to authenticated;
