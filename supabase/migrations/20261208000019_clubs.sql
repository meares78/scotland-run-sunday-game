-- Multi-club foundation (ARCHITECTURE.md step 1 + club settings).
-- Every club's data carries a club_id; access is by club membership; club rules live in clubs.settings.
-- Scotland Run becomes the first club (fixed id, same on dev and live). Nothing changes for its golfers.
--
-- How club_id is kept right: root tables (courses, rule_sets, game_series) are set explicitly; every other
-- table copies club_id from its parent row in a BEFORE trigger, so app code and RPCs never pass it and a
-- row can't end up in a different club from its game.

-- ------------------------------------------------------------------ clubs and membership
create or replace function private.valid_time_zone(p text) returns boolean
language plpgsql immutable set search_path = '' as $$
begin
  perform now() at time zone p;
  return true;
exception when others then
  return false;
end $$;

create table public.clubs (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  name text not null check (btrim(name) <> ''),
  time_zone text not null default 'America/New_York' check (private.valid_time_zone(time_zone)),
  domains text[] not null default '{}',          -- web addresses that open this club's app
  settings jsonb not null default '{}' check (jsonb_typeof(settings) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.clubs is 'One row per club. settings: branding, features, season and other club choices (readable by anyone: no secrets here).';
create trigger clubs_touch before update on public.clubs for each row execute function private.touch_updated_at();

insert into public.clubs (id, slug, name, time_zone, settings)
values ('5c07a1d0-5c07-4a1d-8000-000000000001', 'scotland-run', 'Scotland Run', 'America/New_York',
  jsonb_build_object(
    'branding', jsonb_build_object(
      'club_name', 'Scotland Run',
      'app_name', 'Sunday Game',
      'full_name', 'Scotland Run Sunday Game',
      'description', 'Scotland Run Sunday Game: sign-ups, groups, live scoring and payouts.'),
    'primary_series_id', (select id from public.game_series where name = 'Sunday Game'),
    'features', jsonb_build_object('bets', true, 'team_bets', true, 'vegas', true, 'season', true),
    'season', jsonb_build_object('rank_by', 'winnings')));

create type public.club_role as enum ('member', 'admin');

create table public.club_members (
  club_id uuid not null references public.clubs (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role public.club_role not null default 'member',
  joined_at timestamptz not null default now(),
  primary key (club_id, user_id)
);
create index club_members_user on public.club_members (user_id);

-- everyone today is a Scotland Run golfer; today's admins are its admins
insert into public.club_members (club_id, user_id, role, joined_at)
select '5c07a1d0-5c07-4a1d-8000-000000000001', p.id,
       case when exists (select 1 from public.app_admins a where a.user_id = p.id) then 'admin'::public.club_role else 'member' end,
       p.created_at
  from public.profiles p;

comment on table public.app_admins is 'DEPRECATED: club admins are club_members.role = admin. Kept only so older app builds keep working; drop later.';

-- ------------------------------------------------------------------ club_id on every club table
-- Constant default fills existing rows without rewriting them or firing row triggers.
do $$
declare t text;
begin
  foreach t in array array[
    'courses', 'course_versions', 'holes', 'tee_sets', 'tee_hole_yardages', 'rule_sets', 'game_series', 'games',
    'organizer_assignments', 'registrations', 'participants', 'groups', 'group_members', 'scorekeeper_assignments',
    'handicap_snapshots', 'scorecards', 'hole_scores', 'score_mutations', 'result_runs', 'ledger_entries',
    'payment_marks', 'bets', 'bet_results', 'exchange_settings', 'exchange_offers', 'exchange_ledger', 'exchange_events']
  loop
    execute format('alter table public.%I add column club_id uuid not null default %L references public.clubs (id)',
                   t, '5c07a1d0-5c07-4a1d-8000-000000000001');
    execute format('alter table public.%I alter column club_id drop default', t);
  end loop;
end $$;
-- notifications and audit rows may have no club (personal notices, profile edits)
alter table public.notifications add column club_id uuid references public.clubs (id);
update public.notifications n set club_id = g.club_id from public.games g where g.id = n.game_id;
alter table public.audit_log add column club_id uuid references public.clubs (id);
update public.audit_log set club_id = '5c07a1d0-5c07-4a1d-8000-000000000001' where table_name <> 'profiles';

create index courses_club on public.courses (club_id);
create index rule_sets_club on public.rule_sets (club_id);
create index game_series_club on public.game_series (club_id);
create index games_club_date on public.games (club_id, game_date);
create index bets_club on public.bets (club_id);
create index exchange_offers_club on public.exchange_offers (club_id, status);
create index audit_log_club on public.audit_log (club_id, at);

-- ------------------------------------------------------------------ helpers
create or replace function private.is_member(p_club uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.club_members where club_id = p_club and user_id = (select auth.uid()));
$$;

create or replace function private.is_club_admin(p_club uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.club_members where club_id = p_club and user_id = (select auth.uid()) and role = 'admin');
$$;

create or replace function private.user_in_club(p_club uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.club_members where club_id = p_club and user_id = p_user);
$$;

-- the caller and p_user are in at least one club together
create or replace function private.shares_club(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.club_members a join public.club_members b on b.club_id = a.club_id
                  where a.user_id = (select auth.uid()) and b.user_id = p_user);
$$;

-- the caller is an admin of a club p_user belongs to
create or replace function private.admins_user(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.club_members a join public.club_members b on b.club_id = a.club_id
                  where a.user_id = (select auth.uid()) and a.role = 'admin' and b.user_id = p_user);
$$;

create or replace function private.game_club(p_game uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select club_id from public.games where id = p_game;
$$;

create or replace function private.club_tz(p_club uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select time_zone from public.clubs where id = p_club), 'UTC');
$$;

-- a club feature switch from clubs.settings.features (on unless the club turned it off)
create or replace function private.club_feature(p_club uuid, p_feature text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select (settings -> 'features' ->> p_feature)::boolean from public.clubs where id = p_club), true);
$$;

-- with no club given: the one club the caller administers (null if none or several)
create or replace function private.my_admin_club() returns uuid
language sql stable security definer set search_path = '' as $$
  select case when count(*) = 1 then min(club_id::text)::uuid end
    from public.club_members where user_id = (select auth.uid()) and role = 'admin';
$$;

-- "admin" now means admin of some club. Kept for compatibility; club-scoped checks use is_club_admin(club).
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.club_members where user_id = (select auth.uid()) and role = 'admin');
$$;

create or replace function private.can_manage_game(p_game uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_club_admin(private.game_club(p_game)) or private.is_organizer(p_game);
$$;

-- copy club_id from the parent row: tg_argv = (parent table, foreign-key column[, 'optional'])
create or replace function private.inherit_club() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_parent uuid := (to_jsonb(new) ->> tg_argv[1])::uuid;
  v_club uuid;
begin
  if v_parent is not null then
    execute format('select club_id from public.%I where id = $1', tg_argv[0]) into v_club using v_parent;
    if v_club is not null then new.club_id := v_club; end if;
  end if;
  if new.club_id is null and coalesce(tg_argv[2], '') <> 'optional' then
    raise exception '% row has no club (its % is missing)', tg_table_name, tg_argv[0];
  end if;
  return new;
end $$;

do $$
declare r record;
begin
  for r in select * from (values
    ('course_versions', 'courses', 'course_id', ''),
    ('holes', 'course_versions', 'course_version_id', ''),
    ('tee_sets', 'course_versions', 'course_version_id', ''),
    ('tee_hole_yardages', 'tee_sets', 'tee_set_id', ''),
    ('games', 'game_series', 'series_id', ''),
    ('organizer_assignments', 'games', 'game_id', ''),
    ('registrations', 'games', 'game_id', ''),
    ('participants', 'games', 'game_id', ''),
    ('groups', 'games', 'game_id', ''),
    ('group_members', 'games', 'game_id', ''),
    ('scorekeeper_assignments', 'groups', 'group_id', ''),
    ('handicap_snapshots', 'games', 'game_id', ''),
    ('scorecards', 'games', 'game_id', ''),
    ('hole_scores', 'scorecards', 'scorecard_id', ''),
    ('score_mutations', 'scorecards', 'scorecard_id', ''),
    ('result_runs', 'games', 'game_id', ''),
    ('ledger_entries', 'games', 'game_id', ''),
    ('payment_marks', 'games', 'game_id', ''),
    ('bets', 'games', 'game_id', ''),
    ('bet_results', 'bets', 'bet_id', ''),
    ('exchange_offers', 'games', 'game_id', ''),
    ('exchange_ledger', 'exchange_offers', 'offer_id', ''),
    ('exchange_events', 'exchange_offers', 'offer_id', ''),
    ('notifications', 'games', 'game_id', 'optional')) as x(tbl, parent, fk, opt)
  loop
    -- "aa_" so it runs before the table's other BEFORE triggers
    execute format('create trigger aa_club before insert or update of club_id, %I on public.%I for each row execute function private.inherit_club(%L, %L, %L)',
                   r.fk, r.tbl, r.parent, r.fk, r.opt);
  end loop;
end $$;

-- a game's course, rules and series all belong to one club; golfers in a game belong to its club
create or replace function private.check_game_club() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.rule_sets where id = new.rule_set_id and club_id <> new.club_id)
     or exists (select 1 from public.course_versions where id = new.course_version_id and club_id <> new.club_id) then
    raise exception 'A game''s course and rules must belong to its club';
  end if;
  return new;
end $$;
create trigger ab_game_club before insert or update on public.games for each row execute function private.check_game_club();

create or replace function private.check_series_club() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.courses where id = new.course_id and club_id <> new.club_id)
     or exists (select 1 from public.rule_sets where id = new.default_rule_set_id and club_id <> new.club_id)
     or exists (select 1 from public.course_versions where id = new.default_course_version_id and club_id <> new.club_id) then
    raise exception 'A day''s course and rules must belong to its club';
  end if;
  return new;
end $$;
create trigger ab_series_club before insert or update on public.game_series for each row execute function private.check_series_club();

create or replace function private.require_club_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not private.user_in_club(new.club_id, new.user_id) then
    raise exception 'That golfer isn''t a member of this club';
  end if;
  return new;
end $$;
create trigger ab_member before insert or update of user_id, club_id on public.registrations for each row execute function private.require_club_member();
create trigger ab_member before insert or update of user_id, club_id on public.participants for each row execute function private.require_club_member();
create trigger ab_member before insert or update of user_id, club_id on public.organizer_assignments for each row execute function private.require_club_member();
create trigger ab_member before insert or update of user_id, club_id on public.scorekeeper_assignments for each row execute function private.require_club_member();

-- audit rows carry the club of the row they record
create or replace function private.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_pk text;
begin
  v_pk := coalesce(v_row ->> 'id',
                   (v_row ->> 'scorecard_id') || ':' || (v_row ->> 'hole_number'),
                   '?');
  insert into public.audit_log (table_name, row_pk, action, old_row, new_row, reason, actor, club_id)
  values (tg_table_name, v_pk, tg_op,
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end,
          nullif(current_setting('app.audit_reason', true), ''),
          (select auth.uid()),
          (v_row ->> 'club_id')::uuid);
  return coalesce(new, old);
end $$;

-- ------------------------------------------------------------------ new golfers join a club
-- The app passes the club in the sign-up metadata. With none given and exactly one club, join it.
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_club uuid;
begin
  insert into public.profiles (id, email, first_name, last_name)
  values (new.id, coalesce(new.email, ''),
          coalesce(new.raw_user_meta_data ->> 'first_name', ''),
          coalesce(new.raw_user_meta_data ->> 'last_name', ''));
  select id into v_club from public.clubs
   where id::text = new.raw_user_meta_data ->> 'club_id' or slug = new.raw_user_meta_data ->> 'club';
  if v_club is null and (select count(*) from public.clubs) = 1 then
    select id into v_club from public.clubs;
  end if;
  if v_club is not null then
    insert into public.club_members (club_id, user_id) values (v_club, new.id) on conflict do nothing;
  end if;
  return new;
end $$;

-- ------------------------------------------------------------------ exchange settings: one row per club
alter table public.exchange_settings drop constraint exchange_settings_id_check;
alter table public.exchange_settings add constraint exchange_settings_club_key unique (club_id);
create sequence public.exchange_settings_id_seq owned by public.exchange_settings.id;
select setval('public.exchange_settings_id_seq', greatest((select max(id) from public.exchange_settings), 1));
alter table public.exchange_settings alter column id set default nextval('public.exchange_settings_id_seq');

create or replace function private.exchange_enabled(p_club uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select enabled from public.exchange_settings where club_id = p_club), false);
$$;
drop function private.exchange_enabled();

create or replace function private.exchange_exposure(p_user uuid, p_club uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case when creator_id = p_user then stake else taker_risk end), 0)::int
    from public.exchange_offers
   where club_id = p_club and (creator_id = p_user or taker_id = p_user)
     and status in ('open', 'accepted', 'locked', 'pending_result', 'under_review');
$$;
drop function private.exchange_exposure(uuid);

-- lock time and tee times are in the club's own time zone
create or replace function private.exchange_lock_at(p_bet uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select least(
    ((g.game_date + s.lock_time) at time zone c.time_zone),
    (select min((g.game_date + gr.tee_time) at time zone c.time_zone)
       from public.group_members gm join public.groups gr on gr.id = gm.group_id
      where gm.game_id = g.id and gm.user_id = any (private.bet_players(b)) and gr.tee_time is not null))
  from public.bets b
  join public.games g on g.id = b.game_id
  join public.clubs c on c.id = b.club_id
  join public.exchange_settings s on s.club_id = b.club_id
  where b.id = p_bet;
$$;

create or replace function public.create_exchange_offer(p_bet uuid, p_market public.exchange_market, p_pick text, p_odds integer, p_stake integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  s public.exchange_settings;
  b public.bets;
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
  if private.exchange_exposure(v_uid, b.club_id) + p_stake > s.max_exposure then
    raise exception 'That would put more than % credits at risk at once', s.max_exposure;
  end if;
  insert into public.exchange_offers (bet_id, game_id, market, pick, odds, stake, taker_risk, creator_id)
  values (p_bet, b.game_id, p_market, p_pick, p_odds, p_stake, v_risk, v_uid) returning id into v_id;
  insert into public.exchange_events (offer_id, to_status, actor, reason) values (v_id, 'open', v_uid, 'Offer created');
  return v_id;
end $$;

create or replace function public.accept_exchange_offer(p_offer uuid, p_odds integer, p_stake integer, p_taker_risk integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  s public.exchange_settings;
  o public.exchange_offers;
  b public.bets;
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  select * into o from public.exchange_offers where id = p_offer for update;   -- one taker: concurrent accepts queue here
  if not found or not private.is_member(o.club_id) then raise exception 'Offer not found'; end if;
  select * into s from public.exchange_settings where club_id = o.club_id;
  if not coalesce(s.enabled, false) then raise exception 'The exchange is turned off'; end if;
  if o.odds <> p_odds or o.stake <> p_stake or o.taker_risk <> p_taker_risk then raise exception 'The terms you saw don''t match this offer'; end if;
  if o.creator_id = v_uid then raise exception 'You can''t take your own offer'; end if;
  select * into b from public.bets where id = o.bet_id;
  if v_uid = any (private.bet_players(b)) then raise exception 'You can''t take offers on a match you''re playing in'; end if;
  perform private.exchange_sweep(o.bet_id);
  select * into o from public.exchange_offers where id = p_offer;
  if o.status <> 'open' then raise exception 'This offer is no longer open (%)', o.status; end if;
  if private.exchange_locked(o.bet_id) then raise exception 'This match is closed to offers'; end if;
  if private.exchange_exposure(v_uid, o.club_id) + o.taker_risk > s.max_exposure then
    raise exception 'That would put more than % credits at risk at once', s.max_exposure;
  end if;
  update public.exchange_offers set taker_id = v_uid, status = 'accepted', accepted_at = now() where id = p_offer;
  insert into public.exchange_events (offer_id, from_status, to_status, actor, reason) values (p_offer, 'open', 'accepted', v_uid, 'Offer accepted');
end $$;

create or replace function public.exchange_admin_resettle(p_offer uuid, p_reason text)
returns public.exchange_status language plpgsql security definer set search_path = '' as $$
declare
  o public.exchange_offers;
  r public.bet_results;
begin
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  select * into o from public.exchange_offers where id = p_offer for update;
  if not found or not private.is_club_admin(o.club_id) then raise exception 'Admins only'; end if;
  if o.status <> 'under_review' then raise exception 'Only offers under review can be re-settled'; end if;
  select * into r from public.bet_results where bet_id = o.bet_id and market = o.market;
  if not found then raise exception 'There is no recorded result for this match'; end if;
  perform private.exchange_reverse(o);
  update public.exchange_offers set creator_result = null, taker_result = null where id = p_offer;
  select * into o from public.exchange_offers where id = p_offer;
  return private.exchange_apply(o, r.outcome, 'Re-settled by an admin: ' || btrim(p_reason));
end $$;

create or replace function public.exchange_admin_void(p_offer uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.exchange_offers;
begin
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  select * into o from public.exchange_offers where id = p_offer for update;
  if not found or not private.is_club_admin(o.club_id) then raise exception 'Admins only'; end if;
  if o.status in ('cancelled', 'expired', 'voided') then raise exception 'This offer is already closed'; end if;
  if o.status in ('settled', 'under_review') then
    perform private.exchange_reverse(o);
    update public.exchange_offers set creator_result = 0, taker_result = 0 where id = p_offer;
  end if;
  perform private.exchange_move(o, 'voided', 'Voided by an admin: ' || btrim(p_reason));
end $$;

drop function public.exchange_admin_settings(jsonb, text);
create function public.exchange_admin_settings(p jsonb, p_reason text default null, p_club uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_club uuid := coalesce(p_club, private.my_admin_club());
  old public.exchange_settings;
begin
  if v_club is null or not private.is_club_admin(v_club) then raise exception 'Admins only'; end if;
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
    updated_by = (select auth.uid()), updated_at = now()
  where club_id = v_club;
  insert into public.exchange_events (actor, reason, detail, club_id)
  values ((select auth.uid()), coalesce(nullif(btrim(p_reason), ''), 'Settings changed'), jsonb_build_object('before', to_jsonb(old), 'change', p), v_club);
end $$;

create or replace function public.exchange_match_status(p_bets uuid[])
returns table(bet_id uuid, lock_at timestamptz, locked boolean)
language sql stable security definer set search_path = '' as $$
  select x, private.exchange_lock_at(x), private.exchange_locked(x)
    from unnest(p_bets) x
   where private.is_member((select club_id from public.bets where id = x));
$$;

create or replace function public.exchange_refresh(p_game uuid default null)
returns table(offer_id uuid, status public.exchange_status)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare v_bet uuid;
begin
  if (select auth.uid()) is null then return; end if;
  for v_bet in select distinct x.bet_id from public.exchange_offers x
                where x.status in ('open', 'accepted', 'locked', 'pending_result') and (p_game is null or x.game_id = p_game)
                  and private.is_member(x.club_id) loop
    return query select * from private.exchange_sweep(v_bet);
  end loop;
end $$;

create or replace function public.record_bet_results(p_game uuid, p_results jsonb)
returns table(offer_id uuid, status public.exchange_status)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_uid uuid := (select auth.uid());
  e jsonb;
  m public.exchange_market;
  v_out text;
  v_bet uuid;
begin
  if not private.can_manage_game(p_game) then raise exception 'Only the organizer or an admin can record results'; end if;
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

-- ------------------------------------------------------------------ bets: club feature switches
create or replace function private.check_bet_feature() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not private.club_feature(new.club_id, 'bets') then raise exception 'Bets are turned off for this club'; end if;
  if new.format = 'better_ball' and not private.club_feature(new.club_id, 'team_bets') then raise exception '2v2 bets are turned off for this club'; end if;
  if new.format = 'vegas' and not private.club_feature(new.club_id, 'vegas') then raise exception 'Vegas bets are turned off for this club'; end if;
  return new;
end $$;
create trigger ab_bet_feature before insert on public.bets for each row execute function private.check_bet_feature();

create or replace function public.respond_bet(p_bet uuid, p_action text, p_kind public.bet_kind default null, p_front integer default null,
                                              p_back integer default null, p_overall integer default null, p_birdie integer default null,
                                              p_point integer default null)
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
    elsif b.status in ('offered', 'accepted') and private.can_manage_game(b.game_id) then null;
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

  -- 1v1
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

-- ------------------------------------------------------------------ schedules in each club's time zone
create or replace function public.ensure_upcoming_games(p_series uuid default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  s public.game_series;
  v_tz text;
  v_today date;
  v_first date;
  v_date date;
  v_created int := 0;
begin
  for s in select * from public.game_series where p_series is null or id = p_series loop
    v_tz := private.club_tz(s.club_id);
    v_today := (now() at time zone v_tz)::date;
    v_first := v_today + ((7 + s.day_of_week - extract(dow from v_today)::int) % 7);
    for i in 0 .. s.weeks_ahead - 1 loop
      v_date := v_first + i * 7;
      insert into public.games (series_id, game_date, course_version_id, rule_set_id, registration_closes_at, format)
      values (s.id, v_date, s.default_course_version_id, s.default_rule_set_id,
              (v_date::timestamp at time zone v_tz) - s.registration_close_offset, s.default_format)
      on conflict (series_id, game_date, is_demo) do nothing;
      if found then v_created := v_created + 1; end if;
    end loop;
  end loop;
  return v_created;
end $$;

-- the test game is built from the club's main day (clubs.settings.primary_series_id)
drop function public.reset_demo_game();
create function public.reset_demo_game(p_club uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_club uuid := coalesce(p_club, private.my_admin_club());
  v_series public.game_series;
  v_tz text;
  v_today date;
  v_date date;
  v_source uuid;
  v_game uuid;
begin
  if v_club is null or not private.is_club_admin(v_club) then raise exception 'Only an admin can reset the test game'; end if;
  v_tz := private.club_tz(v_club);
  v_today := (now() at time zone v_tz)::date;
  select * into v_series from public.game_series
   where club_id = v_club and id = (select (settings ->> 'primary_series_id')::uuid from public.clubs where id = v_club);
  if not found then
    select * into v_series from public.game_series where club_id = v_club order by sort_order limit 1;
  end if;
  if v_series.id is null then raise exception 'This club has no game days yet'; end if;

  -- exchange activity on the test game is practice data: clear it so the old test game can be removed
  delete from public.exchange_events where offer_id in (select o.id from public.exchange_offers o join public.games g on g.id = o.game_id where g.is_demo and g.club_id = v_club);
  delete from public.exchange_ledger where offer_id in (select o.id from public.exchange_offers o join public.games g on g.id = o.game_id where g.is_demo and g.club_id = v_club);
  delete from public.exchange_offers where game_id in (select id from public.games where is_demo and club_id = v_club);
  delete from public.games where is_demo and club_id = v_club;

  select id, game_date into v_source, v_date from public.games
   where not is_demo and series_id = v_series.id and state not in ('cancelled', 'finalized') and game_date >= v_today
   order by game_date limit 1;
  v_date := coalesce(v_date, v_today + ((7 + v_series.day_of_week - extract(dow from v_today)::int) % 7));

  insert into public.games (series_id, game_date, course_version_id, rule_set_id, registration_closes_at, is_demo, format)
  values (v_series.id, v_date, v_series.default_course_version_id, v_series.default_rule_set_id,
          (v_date::timestamp at time zone v_tz), true, 'sunday_game')
  returning id into v_game;

  insert into public.registrations (game_id, user_id, added_by)
  select v_game, r.user_id, v_uid from public.registrations r
   where r.game_id = v_source and r.status = 'registered';
  insert into public.registrations (game_id, user_id, added_by)
  values (v_game, v_uid, v_uid) on conflict (game_id, user_id) do nothing;

  insert into public.organizer_assignments (game_id, user_id, assigned_by) values (v_game, v_uid, v_uid);
  return v_game;
end $$;

-- ------------------------------------------------------------------ alerts: club admins
create or replace function public.push_targets(p_event text, p_ref uuid, p_user uuid default null)
returns table(user_id uuid, endpoint text, p256dh text, auth text)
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
    if not found or not private.is_member(o.club_id) then return; end if;
    -- a party, an admin/organizer, or anyone whose action just changed it (e.g. a refresh that expired it)
    if not (v_uid in (o.creator_id, o.taker_id) or private.can_manage_game(o.game_id)
            or exists (select 1 from public.exchange_events ev where ev.offer_id = o.id and ev.at > now() - interval '2 minutes')) then
      return;
    end if;
    v_users := array_remove(array[o.creator_id, o.taker_id], null);
  elsif p_event = 'new_member' then
    -- a golfer telling their clubs' admins they just joined / set up their profile: only about yourself, only when new
    v_cat := 'members';
    if p_ref <> v_uid or not exists (select 1 from public.profiles where id = v_uid and created_at > now() - interval '7 days') then return; end if;
    select coalesce(array_agg(distinct a.user_id), '{}') into v_users
      from public.club_members me join public.club_members a on a.club_id = me.club_id and a.role = 'admin'
     where me.user_id = v_uid;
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

-- ------------------------------------------------------------------ cards: members of the card's club only
create or replace function private.can_see_card(p_card uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.scorecards c
     where c.id = p_card
       and private.is_member(c.club_id)
       and (c.user_id = (select auth.uid())
            or private.can_manage_game(c.game_id)
            or private.game_is_locked(c.game_id)
            or private.has_signed(c.game_id)
            or exists (select 1 from public.group_members gm
                        where gm.group_id = c.group_id and gm.user_id = (select auth.uid()))));
$$;

-- ------------------------------------------------------------------ row-level security
alter table public.clubs enable row level security;
alter table public.club_members enable row level security;
grant select on public.clubs to anon, authenticated;
grant select on public.club_members to authenticated;
create policy "anyone reads clubs" on public.clubs for select to anon, authenticated using (true);
create policy "club admin edits club" on public.clubs for update to authenticated
  using (private.is_club_admin(id)) with check (private.is_club_admin(id));
create policy "members read members" on public.club_members for select to authenticated
  using (user_id = (select auth.uid()) or private.is_member(club_id));
create policy "club admin manages members" on public.club_members for all to authenticated
  using (private.is_club_admin(club_id)) with check (private.is_club_admin(club_id));

-- reads: members of the row's club
alter policy "read bet results" on public.bet_results using (private.is_member(club_id));
alter policy "read bets" on public.bets using (private.is_member(club_id));
alter policy "read course versions" on public.course_versions using (private.is_member(club_id));
alter policy "read courses" on public.courses using (private.is_member(club_id));
alter policy "read exchange events" on public.exchange_events using (private.is_member(club_id));
alter policy "read exchange ledger" on public.exchange_ledger using (private.is_member(club_id));
alter policy "read exchange offers" on public.exchange_offers using (private.is_member(club_id));
alter policy "read exchange settings" on public.exchange_settings using (private.is_member(club_id));
alter policy "read series" on public.game_series using (private.is_member(club_id));
alter policy "read games" on public.games using (private.is_member(club_id));
alter policy "read group members" on public.group_members using (
  private.is_member(club_id) and exists (select 1 from public.groups g
    where g.id = group_members.group_id and (g.published or private.can_manage_game(g.game_id))));
alter policy "read groups" on public.groups using (private.is_member(club_id) and (published or private.can_manage_game(game_id)));
alter policy "read handicaps" on public.handicap_snapshots using (private.is_member(club_id));
alter policy "read holes" on public.holes using (private.is_member(club_id));
alter policy "read organizers" on public.organizer_assignments using (private.is_member(club_id));
alter policy "read participants" on public.participants using (private.is_member(club_id));
alter policy "read payment marks" on public.payment_marks using (private.is_member(club_id));
alter policy "read registrations" on public.registrations using (private.is_member(club_id));
alter policy "read results" on public.result_runs using (private.is_member(club_id));
alter policy "read rules" on public.rule_sets using (private.is_member(club_id));
alter policy "read scorecards" on public.scorecards using (private.is_member(club_id));
alter policy "read scorekeepers" on public.scorekeeper_assignments using (private.is_member(club_id));
alter policy "read yardages" on public.tee_hole_yardages using (private.is_member(club_id));
alter policy "read tees" on public.tee_sets using (private.is_member(club_id));
alter policy "read profiles" on public.profiles using (id = (select auth.uid()) or private.shares_club(id));

-- admin writes: admins of the row's club
alter policy "admin writes course versions" on public.course_versions using (private.is_club_admin(club_id)) with check (private.is_club_admin(club_id));
alter policy "admin writes courses" on public.courses using (private.is_club_admin(club_id)) with check (private.is_club_admin(club_id));
alter policy "admin writes series" on public.game_series using (private.is_club_admin(club_id)) with check (private.is_club_admin(club_id));
alter policy "admin creates games" on public.games with check (private.is_club_admin(club_id));
alter policy "admin writes holes" on public.holes using (private.is_club_admin(club_id)) with check (private.is_club_admin(club_id));
alter policy "admin manages organizers" on public.organizer_assignments using (private.is_club_admin(club_id)) with check (private.is_club_admin(club_id));
alter policy "volunteer to organize" on public.organizer_assignments with check (
  ((user_id = (select auth.uid())) and active and private.is_member(club_id) and not private.game_is_locked(game_id))
  or private.is_club_admin(club_id));
alter policy "admin writes rules" on public.rule_sets using (private.is_club_admin(club_id)) with check (private.is_club_admin(club_id));
alter policy "admin writes yardages" on public.tee_hole_yardages using (private.is_club_admin(club_id)) with check (private.is_club_admin(club_id));
alter policy "admin writes tees" on public.tee_sets using (private.is_club_admin(club_id)) with check (private.is_club_admin(club_id));
alter policy "admin reads audit" on public.audit_log using (club_id is not null and private.is_club_admin(club_id));
alter policy "update own profile" on public.profiles
  using (id = (select auth.uid()) or private.admins_user(id))
  with check (id = (select auth.uid()) or private.admins_user(id));
alter policy "register self" on public.registrations with check (
  ((user_id = (select auth.uid())) and private.is_member(club_id) and exists (select 1 from public.games g
     where g.id = registrations.game_id and g.state = 'registration_open' and now() < g.registration_closes_at))
  or (private.can_manage_game(game_id) and not private.game_is_locked(game_id)));

-- ------------------------------------------------------------------ grants
revoke all on function private.valid_time_zone(text), private.is_member(uuid), private.is_club_admin(uuid),
  private.user_in_club(uuid, uuid), private.shares_club(uuid), private.admins_user(uuid), private.game_club(uuid),
  private.club_tz(uuid), private.club_feature(uuid, text), private.my_admin_club(), private.inherit_club(),
  private.check_game_club(), private.check_series_club(), private.require_club_member(), private.check_bet_feature(),
  private.exchange_enabled(uuid), private.exchange_exposure(uuid, uuid) from public, anon;
grant execute on function private.valid_time_zone(text), private.is_member(uuid), private.is_club_admin(uuid),
  private.user_in_club(uuid, uuid), private.shares_club(uuid), private.admins_user(uuid), private.game_club(uuid),
  private.club_tz(uuid), private.club_feature(uuid, text), private.my_admin_club(),
  private.exchange_enabled(uuid), private.exchange_exposure(uuid, uuid) to authenticated;
revoke execute on function public.exchange_admin_settings(jsonb, text, uuid), public.reset_demo_game(uuid) from public, anon;
grant execute on function public.exchange_admin_settings(jsonb, text, uuid), public.reset_demo_game(uuid) to authenticated;
