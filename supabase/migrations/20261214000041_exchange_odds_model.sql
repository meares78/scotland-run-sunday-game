-- Exchange: the app sets the odds. Members choose who to back and how many credits; the line comes from a model:
--   75% handicap (current handicap index) and 25% recent form (each golfer's last 5 finished rounds at the club,
--   newer rounds weighted more). A golfer with fewer than 3 finished rounds is judged on handicap alone.
-- The weights and round counts are club configuration (exchange_settings.odds_model).
-- Method: each golfer's expected strokes per hole (index scaled to strokes, plus how far over their index they
-- usually score), a per-hole spread that grows with handicap, better ball as the better of two partners (Clark's
-- approximation), each hole won/lost/halved, then the exact chance of winning the 9- or 18-hole match. Halved
-- matches void exchange offers, so the line is the chance of winning given the match is decided. Fair odds: no
-- house margin (play credits only). Vegas uses the gross better-ball model as its approximation.

alter table public.exchange_settings
  add column odds_model jsonb not null default '{"handicap_weight": 0.75, "recent_rounds": 5, "min_rounds": 3}'::jsonb;

create or replace function private.norm_cdf(x float8) returns float8
language sql immutable set search_path = '' as $$
  -- Abramowitz & Stegun 26.2.17 (error < 7.5e-8)
  select case when x >= 0 then 1 - pdf * poly else pdf * poly end
  from (select exp(-x * x / 2) / sqrt(2 * pi()) as pdf, t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))) as poly
        from (select 1 / (1 + 0.2316419 * abs(x)) as t) q) r;
$$;

-- How many strokes over their index (in index units) a golfer has been scoring: weighted average of their last n
-- finished 18-hole rounds at the club before a date. over = (gross - course rating) * 113 / slope - index that day.
create or replace function private.ex_form(p_user uuid, p_club uuid, p_before date, p_n int)
returns table (over float8, rounds int) language sql stable security definer set search_path = '' as $$
  with r as (
    select g.game_date, sum(h.gross)::float8 as gross, ts.course_rating::float8 as rating, ts.slope::float8 as slope, hs.handicap_index::float8 as idx
      from public.scorecards c
      join public.games g on g.id = c.game_id and g.state = 'finalized' and not g.is_demo and g.club_id = p_club and g.game_date < p_before
      join public.handicap_snapshots hs on hs.game_id = c.game_id and hs.user_id = c.user_id
      join public.tee_sets ts on ts.id = hs.tee_set_id
      join public.hole_scores h on h.scorecard_id = c.id
     where c.user_id = p_user
     group by g.game_date, c.id, ts.course_rating, ts.slope, hs.handicap_index
    having count(*) = 18
     order by g.game_date desc
     limit greatest(p_n, 1)),
  w as (select (gross - rating) * 113 / slope - idx as over, row_number() over (order by game_date desc) as k from r)
  select sum(over * (p_n - k + 1)) / nullif(sum(p_n - k + 1), 0), count(*)::int from w;
$$;

-- Typical strokes-over-index for the club's golfers (the handicap-only expectation); 3.0 until there's enough data.
create or replace function private.ex_baseline(p_club uuid) returns float8
language sql stable security definer set search_path = '' as $$
  with r as (
    select (sum(h.gross)::float8 - ts.course_rating) * 113 / ts.slope - hs.handicap_index as over
      from public.scorecards c
      join public.games g on g.id = c.game_id and g.state = 'finalized' and not g.is_demo and g.club_id = p_club and g.game_date > current_date - 365
      join public.handicap_snapshots hs on hs.game_id = c.game_id and hs.user_id = c.user_id
      join public.tee_sets ts on ts.id = hs.tee_set_id
      join public.hole_scores h on h.scorecard_id = c.id
     group by c.id, ts.course_rating, ts.slope, hs.handicap_index
    having count(*) = 18)
  select case when count(*) >= 10 then avg(over) else 3.0 end from r;
$$;

-- Fair American odds for a win probability, rounded to 5; +100 when it's close to even.
create or replace function private.ex_american(p float8) returns int
language sql immutable set search_path = '' as $$
  select case
    when p is null then null
    when abs(p - 0.5) < 0.0125 then 100
    when p > 0.5 then -(round(100 * p / (1 - p) / 5) * 5)::int
    else (round(100 * (1 - p) / p / 5) * 5)::int end;
$$;

-- Chance side A wins a match of n holes given per-hole win/loss chances (exact, by counting holes up).
create or replace function private.ex_match(pw float8, pl float8, n int) returns float8
language plpgsql immutable set search_path = '' as $$
declare dp float8[]; nx float8[]; i int; j int; ph float8 := 1 - pw - pl; a float8 := 0; b float8 := 0;
begin
  dp := array_fill(0::float8, array[2 * n + 1]); dp[n + 1] := 1;
  for i in 1..n loop
    nx := array_fill(0::float8, array[2 * n + 1]);
    for j in 1..2 * n + 1 loop
      if dp[j] > 0 then
        if j < 2 * n + 1 then nx[j + 1] := nx[j + 1] + dp[j] * pw; end if;
        if j > 1 then nx[j - 1] := nx[j - 1] + dp[j] * pl; end if;
        nx[j] := nx[j] + dp[j] * ph;
      end if;
    end loop;
    dp := nx;
  end loop;
  for j in 1..2 * n + 1 loop if j > n + 1 then a := a + dp[j]; elsif j < n + 1 then b := b + dp[j]; end if; end loop;
  return case when a + b > 0 then a / (a + b) else 0.5 end;
end $$;

-- Per-hole (mean, variance) of a side: one golfer, or the better ball of two (Clark's approximation for the min).
create or replace function private.ex_side(m float8[], s float8[]) returns float8[]
language plpgsql immutable set search_path = '' as $$
declare th float8; al float8; e1 float8; e2 float8;
begin
  if array_length(m, 1) = 1 then return array[m[1], s[1] * s[1]]; end if;
  th := sqrt(s[1] * s[1] + s[2] * s[2]); al := (m[1] - m[2]) / th;
  e1 := m[1] * private.norm_cdf(-al) + m[2] * private.norm_cdf(al) - th * exp(-al * al / 2) / sqrt(2 * pi());
  e2 := (m[1] * m[1] + s[1] * s[1]) * private.norm_cdf(-al) + (m[2] * m[2] + s[2] * s[2]) * private.norm_cdf(al) - (m[1] + m[2]) * th * exp(-al * al / 2) / sqrt(2 * pi());
  return array[e1, greatest(e2 - e1 * e1, 0.05)];
end $$;

-- The line for a bet: chance side A wins each market, under the handicap view, the form view and the blend,
-- with the odds for each side and the inputs behind them.
create or replace function private.ex_line(p_bet uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  b public.bets; s public.exchange_settings; g public.games;
  w float8; nr int; mr int; base float8; k constant float8 := 1.13;   -- ~ slope 128: index points to strokes
  players uuid[]; sides text[]; i int; u uuid; idx float8; f record; uses_form boolean;
  info jsonb := '[]'; hm float8[]; fm float8[]; sd float8[]; net boolean;
  ma float8[]; mb float8[]; sa float8[]; sb float8[]; ta float8[]; tb float8[];
  v text; pv jsonb := '{}'; mk text; n int; d float8; sg float8; pw float8; pl float8; p float8; markets jsonb := '{}';
begin
  select * into b from public.bets where id = p_bet;
  if not found then return null; end if;
  select * into s from public.exchange_settings where club_id = b.club_id;
  select * into g from public.games where id = b.game_id;
  w := coalesce((s.odds_model ->> 'handicap_weight')::float8, 0.75);
  nr := coalesce((s.odds_model ->> 'recent_rounds')::int, 5);
  mr := coalesce((s.odds_model ->> 'min_rounds')::int, 3);
  base := private.ex_baseline(b.club_id);
  net := coalesce(b.kind, 'gross') = 'net' and b.format <> 'vegas';
  players := array[b.proposer_id, b.proposer_partner_id, b.opponent_id, b.opponent_partner_id];
  sides := array['a', 'a', 'b', 'b'];
  hm := array_fill(0::float8, array[4]); fm := hm; sd := hm;
  for i in 1..4 loop
    u := players[i];
    continue when u is null;
    select coalesce(p.handicap_index, 18)::float8 into idx from public.profiles p where p.id = u;
    select * into f from private.ex_form(u, b.club_id, g.game_date, nr);
    uses_form := coalesce(f.rounds, 0) >= mr;
    -- expected strokes per hole, relative: gross = index + over; net takes the index's strokes away again
    hm[i] := k * ((case when net then 0 else idx end) + base) / 18;
    fm[i] := k * ((case when net then 0 else idx end) + (case when uses_form then f.over else base end)) / 18;
    sd[i] := 0.75 + 0.02 * greatest(idx, 0);
    info := info || jsonb_build_object('id', u, 'side', sides[i], 'index', round(idx::numeric, 1), 'rounds', coalesce(f.rounds, 0),
      'uses_form', uses_form, 'form_vs_usual', case when uses_form then round((f.over - base)::numeric, 1) end);
  end loop;
  foreach v in array array['handicap', 'form'] loop
    ma := '{}'; mb := '{}'; sa := '{}'; sb := '{}';
    for i in 1..4 loop
      continue when players[i] is null;
      if sides[i] = 'a' then ma := ma || (case when v = 'handicap' then hm[i] else fm[i] end); sa := sa || sd[i];
      else mb := mb || (case when v = 'handicap' then hm[i] else fm[i] end); sb := sb || sd[i]; end if;
    end loop;
    ta := private.ex_side(ma, sa); tb := private.ex_side(mb, sb);
    d := tb[1] - ta[1]; sg := sqrt(ta[2] + tb[2]);           -- d > 0: side A expects fewer strokes per hole
    pw := 1 - private.norm_cdf((0.5 - d) / sg); pl := private.norm_cdf((-0.5 - d) / sg);
    pv := pv || jsonb_build_object(v, jsonb_build_object('18', private.ex_match(pw, pl, 18), '9', private.ex_match(pw, pl, 9)));
  end loop;
  foreach mk in array array['overall', 'front', 'back'] loop
    n := case when mk = 'overall' then 18 else 9 end;
    p := w * ((pv -> 'handicap' ->> n::text)::float8) + (1 - w) * ((pv -> 'form' ->> n::text)::float8);
    markets := markets || jsonb_build_object(mk, jsonb_build_object('p_a', round(p::numeric, 4), 'a', private.ex_american(p), 'b', private.ex_american(1 - p)));
  end loop;
  return jsonb_build_object('markets', markets, 'golfers', info, 'baseline', round(base::numeric, 1),
    'model', jsonb_build_object('handicap_weight', w, 'recent_rounds', nr, 'min_rounds', mr));
end $$;

-- Members of the bet's club can see the line.
create or replace function public.exchange_line(p_bet uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c uuid;
begin
  select club_id into c from public.bets where id = p_bet;
  if c is null or not private.is_member(c) then raise exception 'Not found'; end if;
  return private.ex_line(p_bet);
end $$;
revoke all on function public.exchange_line(uuid) from public, anon;
grant execute on function public.exchange_line(uuid) to authenticated;
revoke all on function private.ex_line(uuid), private.ex_form(uuid, uuid, date, int), private.ex_baseline(uuid) from public, anon;

-- Offers use the app's odds: the client sends the odds it showed, and the offer is refused if the line has moved.
create or replace function public.create_exchange_offer(p_bet uuid, p_market public.exchange_market, p_pick text, p_odds integer, p_stake integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  s public.exchange_settings;
  b public.bets;
  v_line int;
  v_risk int;
  v_id uuid;
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  select * into b from public.bets where id = p_bet for share;
  if not found or not private.is_member(b.club_id) then raise exception 'Offers are only for accepted bets'; end if;
  select * into s from public.exchange_settings where club_id = b.club_id;
  if not coalesce(s.enabled, false) then raise exception 'The exchange is turned off'; end if;
  if b.status <> 'accepted' then raise exception 'Offers are only for accepted bets'; end if;
  if b.format = 'vegas' then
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
  v_line := (private.ex_line(p_bet) -> 'markets' -> p_market::text ->> p_pick)::int;
  if v_line is null then raise exception 'No odds are available for this match'; end if;
  if v_line < s.min_odds or v_line > s.max_odds then
    raise exception 'This match is too one-sided for the exchange (the odds would be %)', case when v_line > 0 then '+' || v_line else v_line::text end;
  end if;
  if p_odds is distinct from v_line then
    raise exception 'The odds for this pick are now %. Check your offer again.', case when v_line > 0 then '+' || v_line else v_line::text end;
  end if;
  if p_stake is null or p_stake < 1 then raise exception 'Stake must be at least 1 credit'; end if;
  if p_stake > s.max_stake then raise exception 'Most you can risk on one offer is % credits', s.max_stake; end if;
  v_risk := case when v_line > 0 then (p_stake * v_line) / 100 else (p_stake * 100) / (-v_line) end;  -- whole credits, rounded down
  if v_risk < 1 then raise exception 'Stake is too small for these odds'; end if;
  if v_risk > s.max_stake then raise exception 'The other side would risk % credits; the most per side is %', v_risk, s.max_stake; end if;
  if private.exchange_exposure(v_uid, b.club_id) + p_stake > s.max_exposure then
    raise exception 'That would put more than % credits at risk at once', s.max_exposure;
  end if;
  insert into public.exchange_offers (bet_id, game_id, market, pick, odds, stake, taker_risk, creator_id)
  values (p_bet, b.game_id, p_market, p_pick, v_line, p_stake, v_risk, v_uid) returning id into v_id;
  insert into public.exchange_events (offer_id, to_status, actor, reason) values (v_id, 'open', v_uid, 'Offer created at the app''s odds');
  return v_id;
end $$;

-- Admins can tune the model (weights and round counts) along with the other settings.
create or replace function public.exchange_admin_settings(p jsonb, p_reason text default null, p_club uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_club uuid := coalesce(p_club, private.my_admin_club());
  old public.exchange_settings;
begin
  if v_club is null or not private.is_club_admin(v_club) then raise exception 'Admins only'; end if;
  if p ? 'odds_model' and (coalesce((p -> 'odds_model' ->> 'handicap_weight')::float8, 0.75) not between 0 and 1
      or coalesce((p -> 'odds_model' ->> 'recent_rounds')::int, 5) not between 1 and 20
      or coalesce((p -> 'odds_model' ->> 'min_rounds')::int, 3) not between 1 and 20) then
    raise exception 'Odds model: handicap weight 0 to 1, rounds 1 to 20';
  end if;
  insert into public.exchange_settings (club_id) values (v_club) on conflict (club_id) do nothing;
  select * into old from public.exchange_settings where club_id = v_club;
  update public.exchange_settings set
    enabled = coalesce((p ->> 'enabled')::boolean, enabled),
    markets = case when p ? 'markets' then markets || (p -> 'markets') else markets end,
    max_stake = coalesce((p ->> 'max_stake')::int, max_stake),
    max_exposure = coalesce((p ->> 'max_exposure')::int, max_exposure),
    min_odds = coalesce((p ->> 'min_odds')::int, min_odds),
    max_odds = coalesce((p ->> 'max_odds')::int, max_odds),
    lock_time = coalesce((p ->> 'lock_time')::time, lock_time),
    odds_model = case when p ? 'odds_model' then odds_model || (p -> 'odds_model') else odds_model end,
    updated_by = (select auth.uid()), updated_at = now()
  where club_id = v_club;
  insert into public.exchange_events (actor, reason, detail, club_id)
  values ((select auth.uid()), coalesce(nullif(btrim(p_reason), ''), 'Settings changed'), jsonb_build_object('before', to_jsonb(old), 'change', p), v_club);
end $$;
