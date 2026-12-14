-- Pine Hollow demo: sample bets and an active Betting Exchange, rebuilt on every demo reset, and a fix to how far
-- each reset moves the demo's dates (it could land a week short, leaving the "open" game in the past).

-- Sample bets and Betting Exchange activity for the Pine Hollow demo. Rebuilt from scratch on every demo reset
-- (after the template is put back), only from Pine Hollow's made-up golfers (@pinehollow.example) and the shared
-- demo account; never real members. On the finished game: a settled 1v1 Nassau (the demo golfer vs Brian Walsh) and
-- a settled 2v2 Vegas match. On the open game: a 2v2 Nassau in progress and a 1v1, with exchange offers on them at
-- the app's own odds (one already taken). The exchange is on; it is always play credits.
create or replace function private.demo_seed_bets(p_club uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  g_done public.games; g_open public.games; s public.exchange_settings;
  demo uuid := (select user_id from private.demo_meta);
  b_vegas uuid; b_2v2 uuid; b_1v1 uuid; o uuid; line jsonb; odds int; risk int;
  u record;
begin
  if not exists (select 1 from public.clubs where id = p_club and is_demo) then raise exception 'Not the demo club'; end if;
  -- the made-up golfers, by their example addresses
  create temp table if not exists _dg (k text primary key, id uuid) on commit drop;
  delete from _dg where true;
  insert into _dg select split_part(p.email, '@', 1), p.id from public.profiles p
    join public.club_members cm on cm.user_id = p.id and cm.club_id = p_club
   where p.email like '%@pinehollow.example';

  select * into g_done from public.games where club_id = p_club and state = 'finalized' and not is_demo order by game_date desc limit 1;
  select * into g_open from public.games where club_id = p_club and state = 'registration_open' and not is_demo
     and exists (select 1 from public.registrations r where r.game_id = games.id and r.status = 'registered') order by game_date limit 1;

  delete from public.exchange_events where club_id = p_club;
  delete from public.exchange_offers where club_id = p_club;
  delete from public.bet_results where club_id = p_club;
  delete from public.standing_bets where club_id = p_club;
  delete from public.bets where club_id = p_club;

  insert into public.exchange_settings (club_id) values (p_club) on conflict (club_id) do nothing;
  update public.exchange_settings set enabled = true, markets = '{"overall": true, "front": false, "back": false, "vegas": true}',
         max_stake = 100, max_exposure = 300, min_odds = -500, max_odds = 500, lock_time = '09:30', updated_by = null, updated_at = now()
   where club_id = p_club;

  if g_done.id is not null then
    -- settled 1v1 Nassau: the demo golfer vs Brian Walsh, net
    insert into public.bets (game_id, club_id, format, proposer_id, opponent_id, kind, front_cents, back_cents, overall_cents, birdie_cents,
                             status, offered_by, note, created_at, accepted_at)
    select g_done.id, p_club, 'single', demo, (select id from _dg where k = 'brian.walsh'), 'net', 500, 500, 500, 100,
           'accepted', demo, 'Usual Nassau', g_done.game_date - 3 + time '19:00', g_done.game_date - 3 + time '20:15'
     where exists (select 1 from _dg where k = 'brian.walsh');
    -- settled 2v2 Vegas: Okafor & Russo vs Vargas & Bennett, 25 cents a point
    insert into public.bets (game_id, club_id, format, proposer_id, proposer_partner_id, opponent_id, opponent_partner_id, kind,
                             front_cents, back_cents, overall_cents, birdie_cents, point_cents, status, offered_by, created_at, accepted_at)
    select g_done.id, p_club, 'vegas', (select id from _dg where k = 'jim.okafor'), (select id from _dg where k = 'tony.russo'),
           (select id from _dg where k = 'eddie.vargas'), (select id from _dg where k = 'rob.bennett'), 'gross',
           0, 0, 0, 0, 25, 'accepted', (select id from _dg where k = 'jim.okafor'), g_done.game_date - 2 + time '18:00', g_done.game_date - 2 + time '21:30'
     where (select count(*) from _dg where k in ('jim.okafor', 'tony.russo', 'eddie.vargas', 'rob.bennett')) = 4
    returning id into b_vegas;
  end if;

  if g_open.id is not null then
    -- the golfers in these matches are signed up for the open game
    insert into public.registrations (game_id, user_id, club_id)
    select g_open.id, d.id, p_club from _dg d
     where d.k in ('steve.marino', 'linda.park', 'mark.delaney', 'greg.hanson', 'jim.okafor', 'eddie.vargas', 'tony.russo', 'rob.bennett', 'brian.walsh')
    on conflict (game_id, user_id) do update set status = 'registered';
    -- 2v2 Nassau in progress (accepted, to be played): Marino & Park vs Delaney & Hanson, gross better ball
    insert into public.bets (game_id, club_id, format, proposer_id, proposer_partner_id, opponent_id, opponent_partner_id, kind,
                             front_cents, back_cents, overall_cents, birdie_cents, status, offered_by, created_at, accepted_at)
    select g_open.id, p_club, 'better_ball', (select id from _dg where k = 'steve.marino'), (select id from _dg where k = 'linda.park'),
           (select id from _dg where k = 'mark.delaney'), (select id from _dg where k = 'greg.hanson'), 'gross',
           1000, 1000, 1000, 0, 'accepted', (select id from _dg where k = 'steve.marino'), now() - interval '2 days', now() - interval '1 day'
     where (select count(*) from _dg where k in ('steve.marino', 'linda.park', 'mark.delaney', 'greg.hanson')) = 4
    returning id into b_2v2;
    -- 1v1 Nassau on the open game: Okafor vs Vargas, gross
    insert into public.bets (game_id, club_id, format, proposer_id, opponent_id, kind, front_cents, back_cents, overall_cents, birdie_cents,
                             status, offered_by, created_at, accepted_at)
    select g_open.id, p_club, 'single', (select id from _dg where k = 'jim.okafor'), (select id from _dg where k = 'eddie.vargas'), 'gross',
           500, 500, 500, 100, 'accepted', (select id from _dg where k = 'jim.okafor'), now() - interval '1 day', now() - interval '20 hours'
     where (select count(*) from _dg where k in ('jim.okafor', 'eddie.vargas')) = 2
    returning id into b_1v1;

    -- exchange offers at the app's odds, from golfers not in the match
    for u in
      select * from (values
        (b_1v1, 'a', 'tony.russo', 25, null::text, interval '10 hours'),
        (b_2v2, 'b', 'rob.bennett', 40, null, interval '8 hours'),
        (b_1v1, 'b', 'brian.walsh', 20, 'linda.park', interval '6 hours')) v(bet, pick, maker, stake, taker, ago)
    loop
      continue when u.bet is null or not exists (select 1 from _dg where k = u.maker);
      line := private.ex_line(u.bet);
      odds := (line -> 'markets' -> 'overall' ->> u.pick)::int;
      continue when odds is null or odds < -500 or odds > 500;
      risk := case when odds > 0 then (u.stake * odds) / 100 else (u.stake * 100) / (-odds) end;
      insert into public.exchange_offers (bet_id, game_id, club_id, market, pick, odds, stake, taker_risk, creator_id, taker_id, status, created_at, accepted_at)
      values (u.bet, g_open.id, p_club, 'overall', u.pick, odds, u.stake, risk, (select id from _dg where k = u.maker),
              (select id from _dg where k = u.taker), (case when u.taker is null then 'open' else 'accepted' end)::public.exchange_status,
              now() - u.ago, case when u.taker is null then null else now() - u.ago + interval '2 hours' end)
      returning id into o;
      insert into public.exchange_events (offer_id, to_status, actor, reason, club_id, at)
      values (o, 'open', (select id from _dg where k = u.maker), 'Offer created at the app''s odds', p_club, now() - u.ago);
      if u.taker is not null then
        insert into public.exchange_events (offer_id, from_status, to_status, actor, reason, club_id, at)
        values (o, 'open', 'accepted', (select id from _dg where k = u.taker), 'Offer accepted', p_club, now() - u.ago + interval '2 hours');
      end if;
    end loop;
  end if;
end $$;
revoke all on function private.demo_seed_bets(uuid) from public, anon, authenticated;

create or replace function public.demo_restore(p_force boolean default false) returns boolean
language plpgsql security definer set search_path = '' as $$
declare m private.demo_meta; t text; v_days int; v_keep uuid[]; r record; v_cols text; v_anchor date;
begin
  select * into m from private.demo_meta for update;
  if not found then return false; end if;
  update auth.users set encrypted_password = m.password_hash, email = m.email, email_change = '', email_change_token_new = '',
         email_change_token_current = '', phone_change = '', banned_until = null, deleted_at = null,
         email_confirmed_at = coalesce(email_confirmed_at, now())
   where id = m.user_id;
  if p_force and not (private.is_platform_owner() or session_user = 'postgres') then p_force := false; end if;
  if not p_force and m.last_reset > now() - interval '3 hours' then return false; end if;
  if not exists (select 1 from private.demo_rows) then return false; end if;

  -- whole weeks since the Monday after the template's finished game, so that game is always the most recent
  -- Sunday and the open game always ahead (base_date only when the template has no finished game)
  v_anchor := coalesce((select max((row ->> 'game_date')::date) + 1 from private.demo_rows
                         where tbl = 'games' and row ->> 'state' = 'finalized' and not coalesce((row ->> 'is_demo')::boolean, false)), m.base_date);
  v_days := 7 * floor(((now() at time zone (select time_zone from public.clubs where id = m.club_id))::date - v_anchor) / 7.0)::int;
  set local session_replication_role = replica;   -- put rows back as they were: no triggers, no key checks mid-way
  -- clear what visitors added or changed
  v_keep := array(select (row ->> 'id')::uuid from private.demo_rows where tbl = 'profiles');
  delete from public.push_subscriptions where user_id = m.user_id;
  for t in select * from private.demo_tables() loop
    execute format('delete from public.%I where club_id = $1', t) using m.club_id;
  end loop;
  delete from public.audit_log where club_id = m.club_id;
  delete from public.profiles where (guest_club_id = m.club_id or id = any (v_keep)) and id <> m.user_id;
  delete from public.profiles where id = m.user_id;
  -- and put the template back, a whole number of weeks on
  for r in select tbl, row from private.demo_rows where tbl not in ('clubs') order by tbl, ord loop
    -- only the columns the template has (a column added later keeps its default)
    select string_agg(quote_ident(c.column_name), ', ') into v_cols from information_schema.columns c
     where c.table_schema = 'public' and c.table_name = r.tbl and r.row ? c.column_name and c.is_generated = 'NEVER';
    execute format('insert into public.%I (%s) overriding system value select %s from jsonb_populate_record(null::public.%I, $1)', r.tbl, v_cols, v_cols, r.tbl)
      using private.demo_shift(r.tbl, r.row, v_days);
  end loop;
  update public.clubs c set name = x.name, time_zone = x.time_zone, settings = x.settings, join_mode = x.join_mode, money_mode = x.money_mode,
         domains = x.domains
    from (select * from jsonb_populate_record(null::public.clubs, (select row from private.demo_rows where tbl = 'clubs'))) x
   where c.id = m.club_id;
  perform private.demo_seed_bets(m.club_id);       -- sample bets and exchange, rebuilt on every reset
  set local session_replication_role = origin;
  update private.demo_meta set last_reset = now() where only_row;
  return true;
end $$;


-- put the demo back now, with the samples
select public.demo_restore(true);
