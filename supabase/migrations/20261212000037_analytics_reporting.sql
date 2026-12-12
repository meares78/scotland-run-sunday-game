-- First-party product analytics, part 2: daily summaries, KPI definitions, dashboard queries, and the
-- foundation for a future AI product-management agent (weekly snapshots, recommendations, read-only API tokens).
-- Dashboards never scan raw events for their headline numbers: analytics.refresh() keeps small daily tables up to
-- date, reprocessing only the days that received new events since the last run. See ANALYTICS.md.

alter table analytics.settings
  add column health_weights jsonb not null default '{"activity": 30, "retention": 25, "organizers": 20, "adoption": 15, "reliability": 10}',
  add column refresh_minutes int not null default 10;
insert into analytics.event_registry (name, category, source, meaningful, organizer, feature_key, required_props, description) values
('score_save_timed', 'health', 'client', false, false, 'score_entry', '{latency_ms}', 'How long a hole save took, from tap to confirmation.');

-- events that may appear in reports: not the demo, not internal people, not local/preview app builds on the live site
create or replace function analytics.reportable(e analytics.events) returns boolean
language sql stable security definer set search_path = '' as $$
  select not e.is_demo
     and (e.user_key is null or not exists (select 1 from analytics.internal_users i where i.user_key = e.user_key))
     and (e.source <> 'client' or (select environment from analytics.settings) <> 'production' or e.environment = 'production');
$$;

create or replace function analytics.local_day(p_ts timestamptz, p_club uuid) returns date
language sql stable security definer set search_path = '' as $$
  select (p_ts at time zone coalesce((select time_zone from public.clubs where id = p_club), (select platform_time_zone from analytics.settings)))::date;
$$;

-- ------------------------------------------------------------------ daily summaries
create table analytics.daily_user (
  day date not null,
  club_key uuid not null,             -- the club (or all-zero for activity outside any club)
  user_key uuid not null,
  role text,
  meaningful_events int not null default 0,
  organizer_events int not null default 0,
  active_ms bigint not null default 0,
  sessions int not null default 0,
  screens int not null default 0,
  device_category text, os text, browser text, app_version text,
  primary key (day, club_key, user_key)
);
create index on analytics.daily_user (user_key, day);
create table analytics.daily_feature (
  day date not null,
  club_key uuid not null,
  feature_key text not null,
  user_key uuid not null,
  uses int not null default 0,
  views int not null default 0,
  primary key (day, club_key, feature_key, user_key)
);
create index on analytics.daily_feature (feature_key, day);
create table analytics.sessions (
  session_id text primary key,
  user_key uuid,
  club_id uuid,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  active_ms bigint not null default 0,
  events int not null default 0,
  screens int not null default 0,
  entry_screen text, exit_screen text,
  device_category text, os text, browser text, app_version text
);
create index on analytics.sessions (started_at);

create table analytics.refresh_log (id bigserial primary key, started_at timestamptz not null default now(), finished_at timestamptz,
  from_day date, days int, ok boolean, detail text);

create or replace function analytics.refresh(p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_last timestamptz; v_now timestamptz := now(); v_from date; v_log bigint; v_zero uuid := '00000000-0000-0000-0000-000000000000';
begin
  select last_refresh into v_last from analytics.settings for update;
  if not p_force and v_last is not null and v_last > v_now - make_interval(mins => (select refresh_minutes from analytics.settings)) then
    return jsonb_build_object('skipped', true, 'last_refresh', v_last);
  end if;
  -- only the days that got something new (late offline events included)
  select min(analytics.local_day(e.event_ts, e.club_id)) into v_from from analytics.events e
   where p_force or v_last is null or e.received_ts > v_last - interval '1 minute';
  insert into analytics.refresh_log (from_day) values (v_from) returning id into v_log;
  if v_from is null then
    update analytics.settings set last_refresh = v_now where only_row;
    update analytics.refresh_log set finished_at = clock_timestamp(), days = 0, ok = true where id = v_log;
    perform analytics.snapshot_weeks();
    return jsonb_build_object('days', 0);
  end if;

  drop table if exists _ev;
  create temp table _ev on commit drop as
    select e.*, analytics.local_day(e.event_ts, e.club_id) as day, coalesce(e.club_id, v_zero) as club_key,
           r.meaningful, r.organizer
      from analytics.events e join analytics.event_registry r on r.name = e.event_name
     where e.event_ts >= (v_from - 1)::timestamp at time zone 'UTC' - interval '1 day' and analytics.reportable(e) and e.user_key is not null;
  delete from _ev where day < v_from;

  delete from analytics.daily_user where day >= v_from;
  insert into analytics.daily_user (day, club_key, user_key, role, meaningful_events, organizer_events, active_ms, sessions, screens, device_category, os, browser, app_version)
  select day, club_key, user_key,
         (array_agg(user_role order by event_ts desc) filter (where user_role is not null))[1],
         count(*) filter (where meaningful), count(*) filter (where organizer),
         coalesce(sum(case when event_name = 'screen_engagement' then least((props ->> 'active_ms')::bigint, 3600000) end), 0),
         count(distinct session_id), count(*) filter (where event_name = 'screen_viewed'),
         (array_agg(device_category order by event_ts desc) filter (where device_category is not null))[1],
         (array_agg(os order by event_ts desc) filter (where os is not null))[1],
         (array_agg(browser order by event_ts desc) filter (where browser is not null))[1],
         (array_agg(app_version order by event_ts desc) filter (where app_version is not null))[1]
    from _ev group by 1, 2, 3;

  delete from analytics.daily_feature where day >= v_from;
  insert into analytics.daily_feature (day, club_key, feature_key, user_key, uses, views)
  select e.day, e.club_key, e.feature_key, e.user_key,
         count(*) filter (where e.event_name <> 'screen_viewed' and (f.use_events @> array[e.event_name] or e.event_name = 'feature_used')),
         count(*) filter (where e.event_name = 'screen_viewed')
    from _ev e join analytics.features f on f.key = e.feature_key
   where e.meaningful
   group by 1, 2, 3, 4;

  insert into analytics.sessions (session_id, user_key, club_id, started_at, ended_at, active_ms, events, screens, entry_screen, exit_screen, device_category, os, browser, app_version)
  select s.session_id, (array_agg(s.user_key) filter (where s.user_key is not null))[1], (array_agg(s.club_id) filter (where s.club_id is not null))[1],
         min(s.event_ts), max(s.event_ts),
         coalesce(sum(case when s.event_name = 'screen_engagement' then least((s.props ->> 'active_ms')::bigint, 3600000) end), 0),
         count(*), count(*) filter (where s.event_name = 'screen_viewed'),
         (array_agg(s.screen_name order by s.event_ts) filter (where s.event_name = 'screen_viewed'))[1],
         (array_agg(s.screen_name order by s.event_ts desc) filter (where s.event_name = 'screen_viewed'))[1],
         max(s.device_category), max(s.os), max(s.browser), max(s.app_version)
    from analytics.events s
   where s.session_id in (select distinct session_id from _ev where session_id is not null) and analytics.reportable(s)
   group by s.session_id
  on conflict (session_id) do update set user_key = excluded.user_key, club_id = excluded.club_id, started_at = excluded.started_at,
    ended_at = excluded.ended_at, active_ms = excluded.active_ms, events = excluded.events, screens = excluded.screens,
    entry_screen = excluded.entry_screen, exit_screen = excluded.exit_screen, device_category = excluded.device_category,
    os = excluded.os, browser = excluded.browser, app_version = excluded.app_version;

  update analytics.settings set last_refresh = v_now where only_row;
  update analytics.refresh_log set finished_at = clock_timestamp(), days = (current_date - v_from) + 1, ok = true where id = v_log;
  perform analytics.snapshot_weeks();
  perform analytics.purge();
  return jsonb_build_object('from_day', v_from, 'days', (current_date - v_from) + 1);
exception when others then
  update analytics.refresh_log set finished_at = clock_timestamp(), ok = false, detail = left(sqlerrm, 300) where id = v_log;
  return jsonb_build_object('error', sqlerrm);
end $$;

-- ------------------------------------------------------------------ who counts (shared by every report)
-- Active golfers for a period: anyone with intentional, meaningful activity (see ANALYTICS.md "Active").
create or replace function analytics.active_users(p_from date, p_to date, p_club uuid default null, p_role text default null, p_device text default null)
returns table (user_key uuid)
language sql stable security definer set search_path = '' as $$
  select distinct d.user_key from analytics.daily_user d
   where d.day between p_from and p_to and d.meaningful_events > 0
     and (p_club is null or d.club_key = p_club)
     and (p_role is null or d.role = p_role)
     and (p_device is null or d.device_category = p_device);
$$;

-- Golfers who played in (were active participants of) a game finalized in the period with a submitted card.
-- Guests are reported separately. This is participation, not app use.
create or replace function analytics.completing_golfers(p_from date, p_to date, p_club uuid default null)
returns table (user_key uuid, is_guest boolean, game_id uuid)
language sql stable security definer set search_path = '' as $$
  select analytics.key_of(p.user_id), pr.is_guest, g.id
    from public.games g
    join public.clubs c on c.id = g.club_id and not c.is_demo
    join public.participants p on p.game_id = g.id and p.status = 'active'
    join public.profiles pr on pr.id = p.user_id
    join public.scorecards s on s.game_id = g.id and s.user_id = p.user_id and s.status = 'submitted'
   where g.state = 'finalized' and not g.is_demo
     and analytics.local_day(coalesce(g.finalized_at, g.updated_at), g.club_id) between p_from and p_to
     and (p_club is null or g.club_id = p_club)
     and not exists (select 1 from analytics.internal_users i where i.user_key = analytics.key_of(p.user_id));
$$;

create or replace function analytics.organizers(p_from date, p_to date, p_club uuid default null)
returns table (user_key uuid)
language sql stable security definer set search_path = '' as $$
  select distinct user_key from analytics.daily_user
   where day between p_from and p_to and organizer_events > 0 and (p_club is null or club_key = p_club);
$$;

-- eligible users for a feature: active in the period and allowed to use it (role, club switches, release date)
create or replace function analytics.eligible_users(p_feature text, p_from date, p_to date, p_club uuid default null)
returns table (user_key uuid)
language sql stable security definer set search_path = '' as $$
  with f as (select * from analytics.features where key = p_feature),
  act as (select distinct d.user_key, d.club_key, d.role from analytics.daily_user d, f
           where d.day between greatest(p_from, coalesce(f.released_on, p_from)) and p_to and d.meaningful_events > 0
             and (p_club is null or d.club_key = p_club))
  select distinct a.user_key from act a, f
   left join lateral (select 1) z on true
   where case f.eligibility
     when 'member' then a.role in ('member', 'admin', 'platform_owner')
     when 'admin' then a.role = 'admin'
     when 'organizer' then a.role = 'admin' or exists (
        select 1 from public.organizer_assignments o join analytics.user_keys k on k.user_id = o.user_id
         where k.user_key = a.user_key and o.club_id = a.club_key)
     when 'platform' then a.role = 'platform_owner' or exists (
        select 1 from public.platform_owners po join analytics.user_keys k on k.user_id = po.user_id where k.user_key = a.user_key)
     when 'exchange' then a.role in ('member', 'admin') and coalesce((select enabled from public.exchange_settings x where x.club_id = a.club_key), false)
     else a.role in ('member', 'admin') and coalesce(((select settings from public.clubs c where c.id = a.club_key) -> 'features' ->> f.eligibility)::boolean, true)
   end;
$$;

-- ------------------------------------------------------------------ metric definitions (the single source)
create table analytics.metric_definitions (
  key text primary key,
  name text not null,
  numerator text not null,
  denominator text,
  time_window text not null,
  eligibility text not null,
  exclusions text not null,
  notes text
);
insert into analytics.metric_definitions values
('golfers_completing', 'Golfers completing a game (north star)', 'Distinct registered golfers with an active participant row and a submitted card in a game finalized in the period', null, 'Selected period (weekly by default: 7 days ending on the last day)', 'Registered, non-guest golfers', 'Guests (counted separately), demo club, internal users', 'Participation, not app use: a golfer scored by someone else still counts. "Golfers using the app" is reported beside it.'),
('active_organizers', 'Active organizers (secondary north star)', 'Distinct people with at least one organizer event (lock field, handicaps, groups, scorekeepers, results, payments, guests, member list, course, settings)', null, 'Selected period', 'Anyone who did the work', 'Demo club, internal users, automatic system work', null),
('active_users', 'Active users', 'Distinct people with at least one meaningful event: a screen they opened, a feature tap, or a business action they took', null, 'DAU = 1 day, WAU = rolling 7 days, MAU = rolling 30 days, each ending on the last day of the period', 'Signed-in people', 'Automatic refreshes, timers, background work, notifications received, system jobs, demo, internal users', 'Calendar-week and calendar-month versions are separate metrics in Retention.'),
('stickiness', 'WAU / MAU and DAU / MAU', 'WAU (or DAU)', 'MAU', 'Ending on the last day of the period', 'Signed-in people', 'As Active users', 'Weekly golf makes WAU/MAU the meaningful one.'),
('games_completed', 'Games completed', 'Games finalized in the period', null, 'Selected period, club time zone', 'Games of real clubs', 'Demo club and test games', null),
('completion_rate', 'Game completion rate', 'Games finalized', 'Games dated in the period that had at least one sign-up and are finalized, cancelled, or past their date without results', 'Games dated in the period', 'Games of real clubs', 'Future games and games still in play', null),
('avg_participants', 'Average players per game', 'Active participants in finalized games', 'Finalized games', 'Selected period', 'Finalized games', 'Guests included (they play)', null),
('retention_4w', 'Four-week retention', 'People active in both the earlier and the latest 4 weeks', 'People active in the 4 weeks before the latest 4 weeks', 'The 8 weeks ending on the last day of the period', 'Signed-in people', 'As Active users', 'A seasonal club with no games will look low here; see Retention for opportunity-adjusted views.'),
('feature_adoption', 'Feature adoption', 'Eligible active people who used the feature (not just looked at it)', 'Active people allowed to use it (role, club switches, release date)', 'Selected period', 'Per feature (see Feature Usage)', 'As Active users', 'Viewing is reported separately from using.'),
('repeat_usage', 'Repeat usage', 'Feature users who used it on 2 or more days', 'Feature users', 'Selected period', 'Feature users', 'As Active users', null),
('first_game_activation', 'First-game activation', 'New accounts that completed a game within 28 days of signing up', 'Accounts created in the period at least 28 days ago', 'Accounts created in the period', 'Registered golfers', 'Guests, demo, internal', 'Recent sign-ups are shown as not yet mature.'),
('second_game_conversion', 'Second-game conversion', 'Golfers who completed a second game within 28 days of their first', 'Golfers whose first completed game was in the period at least 28 days ago', 'First games in the period', 'Registered golfers', 'Guests, demo, internal', null),
('score_failure_rate', 'Score save failure rate', 'Hole saves refused (someone else changed the score first)', 'All hole save attempts', 'Selected period', 'All', 'Demo', null),
('error_rate', 'App error rate', 'Sessions with at least one app error', 'Sessions', 'Selected period', 'App sessions', 'Demo, internal', null),
('club_health', 'Club health score (0-100)', 'Weighted mix of activity, retention, organizer engagement, feature adoption and reliability (weights in settings)', null, 'Last 28 days', 'Clubs with 5+ members and a game in the last 60 days', 'Clubs with too little data show "insufficient data"', 'A heuristic for spotting trouble, not a validated prediction.');

-- ------------------------------------------------------------------ helpers for the dashboards
create or replace function analytics.guard() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not analytics.can_view() then raise exception 'Analytics is only available to the platform owner'; end if;
end $$;

create or replace function analytics.kpis(p_from date, p_to date, p_club uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with cg as (select * from analytics.completing_golfers(p_from, p_to, p_club)),
  g as (select g.* from public.games g join public.clubs c on c.id = g.club_id and not c.is_demo
         where not g.is_demo and g.game_date between p_from and p_to and (p_club is null or g.club_id = p_club)
           and exists (select 1 from public.registrations r where r.game_id = g.id)),
  fin as (select g.id, (select count(*) from public.participants p where p.game_id = g.id and p.status = 'active') n
            from public.games g join public.clubs c on c.id = g.club_id and not c.is_demo
           where g.state = 'finalized' and not g.is_demo and (p_club is null or g.club_id = p_club)
             and analytics.local_day(coalesce(g.finalized_at, g.updated_at), g.club_id) between p_from and p_to),
  early as (select * from analytics.active_users(p_to - 55, p_to - 28, p_club)),
  late as (select * from analytics.active_users(p_to - 27, p_to, p_club))
  select jsonb_build_object(
    'golfers_completing', (select count(distinct user_key) from cg where not is_guest),
    'guests_completing', (select count(distinct user_key) from cg where is_guest),
    'golfers_using_app', (select count(distinct cg.user_key) from cg join analytics.active_users(p_from, p_to, p_club) a on a.user_key = cg.user_key where not cg.is_guest),
    'active_organizers', (select count(*) from analytics.organizers(p_from, p_to, p_club)),
    'active_users', (select count(*) from analytics.active_users(p_from, p_to, p_club)),
    'dau', (select count(*) from analytics.active_users(p_to, p_to, p_club)),
    'wau', (select count(*) from analytics.active_users(p_to - 6, p_to, p_club)),
    'mau', (select count(*) from analytics.active_users(p_to - 29, p_to, p_club)),
    'games_completed', (select count(*) from fin),
    'avg_participants', (select round(avg(n), 1) from fin),
    'completion_rate', (select case when count(*) filter (where state in ('finalized', 'cancelled') or game_date < current_date) = 0 then null
                          else round(100.0 * count(*) filter (where state = 'finalized') / count(*) filter (where state in ('finalized', 'cancelled') or game_date < current_date), 1) end from g),
    'retention_4w', (select case when count(*) < 1 then null else round(100.0 * count(*) filter (where user_key in (select user_key from late)) / count(*), 1) end from early),
    'retention_4w_base', (select count(*) from early)
  );
$$;

create or replace function analytics.period_compare(p_from date, p_to date, p_club uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  -- the previous comparable period: same length, immediately before (a partial current period is compared with
  -- the same elapsed portion of the previous one)
  select jsonb_build_object('current', analytics.kpis(p_from, p_to, p_club),
                            'previous', analytics.kpis(p_from - (p_to - p_from + 1), p_from - 1, p_club),
                            'previous_from', p_from - (p_to - p_from + 1), 'previous_to', p_from - 1);
$$;

-- ------------------------------------------------------------------ dashboard functions (platform owner only)
create or replace function public.analytics_status() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.guard();
  perform analytics.refresh(false);
  return (select jsonb_build_object('last_refresh', last_refresh, 'tracking_started_at', tracking_started_at, 'backfilled_at', backfilled_at,
    'environment', environment, 'last_event', (select max(received_ts) from analytics.events),
    'clubs', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name), '[]') from public.clubs where not is_demo),
    'releases', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'released_on', released_on, 'feature_key', feature_key) order by released_on), '[]') from analytics.releases))
   from analytics.settings);
end $$;

create or replace function public.analytics_overview(p_from date, p_to date, p_club uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_zero uuid := '00000000-0000-0000-0000-000000000000';
begin
  perform analytics.guard();
  return jsonb_build_object(
    'kpis', analytics.period_compare(p_from, p_to, p_club),
    'daily_active', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'users', (select count(distinct user_key) from analytics.daily_user u
         where u.day = d and u.meaningful_events > 0 and (p_club is null or u.club_key = p_club))) order by d), '[]')
       from generate_series(p_from, p_to, interval '1 day') d),
    'weekly', (select coalesce(jsonb_agg(w order by w ->> 'week'), '[]') from (
       select jsonb_build_object('week', wk::date,
         'active', (select count(*) from analytics.active_users(wk::date, least(wk::date + 6, p_to), p_club)),
         'new', (select count(*) from analytics.active_users(wk::date, least(wk::date + 6, p_to), p_club) a
                  where not exists (select 1 from analytics.daily_user o where o.user_key = a.user_key and o.day < wk::date and o.meaningful_events > 0)),
         'games_completed', ((analytics.kpis(wk::date, least(wk::date + 6, p_to), p_club)) ->> 'games_completed')::int,
         'golfers_completing', ((analytics.kpis(wk::date, least(wk::date + 6, p_to), p_club)) ->> 'golfers_completing')::int) w
         from generate_series(date_trunc('week', p_from)::date, p_to, interval '7 days') wk) x),
    'top_features', (select coalesce(jsonb_agg(x order by (x ->> 'users')::int desc), '[]') from (
       select jsonb_build_object('feature', f.key, 'name', f.name,
         'users', count(distinct d.user_key) filter (where d.uses > 0), 'viewers', count(distinct d.user_key) filter (where d.views > 0)) x
         from analytics.features f left join analytics.daily_feature d on d.feature_key = f.key and d.day between p_from and p_to and (p_club is null or d.club_key = p_club)
        group by f.key, f.name) y),
    'by_weekday', (select coalesce(jsonb_agg(jsonb_build_object('dow', dow, 'users', n) order by dow), '[]') from (
       select extract(isodow from day)::int dow, count(distinct user_key) n from analytics.daily_user
        where day between p_from and p_to and meaningful_events > 0 and (p_club is null or club_key = p_club) group by 1) z),
    'by_hour', (select coalesce(jsonb_agg(jsonb_build_object('hour', h, 'events', n) order by h), '[]') from (
       select extract(hour from e.event_ts at time zone coalesce(c.time_zone, (select platform_time_zone from analytics.settings)))::int h, count(*) n
         from analytics.events e left join public.clubs c on c.id = e.club_id join analytics.event_registry r on r.name = e.event_name and r.meaningful
        where e.event_ts >= p_from::timestamp at time zone 'UTC' - interval '1 day' and e.event_ts < (p_to + 2)::timestamp at time zone 'UTC'
          and analytics.local_day(e.event_ts, e.club_id) between p_from and p_to and e.user_key is not null and analytics.reportable(e)
          and (p_club is null or e.club_id = p_club)
        group by 1) z),
    'health', analytics.health_summary(p_from, p_to, p_club)
  );
end $$;

create or replace function analytics.health_summary(p_from date, p_to date, p_club uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with e as (select * from analytics.events e
              where e.event_ts >= p_from::timestamp at time zone 'UTC' - interval '1 day' and e.event_ts < (p_to + 2)::timestamp at time zone 'UTC'
                and analytics.local_day(e.event_ts, e.club_id) between p_from and p_to and analytics.reportable(e)
                and (p_club is null or e.club_id = p_club))
  select jsonb_build_object(
    'sessions', (select count(distinct session_id) from e where session_id is not null),
    'sessions_with_error', (select count(distinct session_id) from e where event_name = 'application_error'),
    'errors', (select count(*) from e where event_name = 'application_error'),
    'error_users', (select count(distinct coalesce(user_key::text, anonymous_id)) from e where event_name = 'application_error'),
    'load_p50', (select percentile_cont(0.5) within group (order by (props ->> 'load_ms')::numeric) from e where event_name = 'application_loaded'),
    'load_p75', (select percentile_cont(0.75) within group (order by (props ->> 'load_ms')::numeric) from e where event_name = 'application_loaded'),
    'load_p95', (select percentile_cont(0.95) within group (order by (props ->> 'load_ms')::numeric) from e where event_name = 'application_loaded'),
    'score_saves', (select count(*) from e where event_name in ('score_submission_succeeded', 'score_submission_failed')),
    'score_failures', (select count(*) from e where event_name = 'score_submission_failed'),
    'score_corrections', (select count(*) from e where event_name = 'score_corrected'),
    'save_p50', (select percentile_cont(0.5) within group (order by (props ->> 'latency_ms')::numeric) from e where event_name = 'score_save_timed'),
    'save_p95', (select percentile_cont(0.95) within group (order by (props ->> 'latency_ms')::numeric) from e where event_name = 'score_save_timed'),
    'api_failures', (select count(*) from e where event_name = 'api_request_failed'),
    'offline_sessions', (select count(distinct session_id) from e where event_name = 'offline_mode_entered'),
    'offline_syncs', (select count(*) from e where event_name = 'offline_sync_completed'),
    'repeated_taps', (select count(*) from e where event_name = 'repeated_interaction_detected'),
    'slow_screens', (select count(*) from e where event_name = 'slow_screen_load'));
$$;

create or replace function public.analytics_features(p_from date, p_to date, p_club uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_prev_from date := p_from - (p_to - p_from + 1); v_prev_to date := p_from - 1;
begin
  perform analytics.guard();
  return (select coalesce(jsonb_agg(row order by (row ->> 'sort')::int), '[]') from (
    select jsonb_build_object(
      'key', f.key, 'name', f.name, 'category', f.category, 'eligibility', f.eligibility, 'released_on', f.released_on, 'sort', f.sort,
      'description', f.description, 'measured_by', case when cardinality(f.use_events) > 0 then 'actions' else 'views' end,
      'eligible', (select count(*) from analytics.eligible_users(f.key, p_from, p_to, p_club)),
      'users', u.users, 'viewers', u.viewers, 'interactions', u.uses, 'views', u.views, 'repeat_users', u.repeat_users,
      'prev_users', (select count(distinct user_key) from analytics.daily_feature d where d.feature_key = f.key and d.day between v_prev_from and v_prev_to
                       and (case when cardinality(f.use_events) > 0 then d.uses > 0 else d.views > 0 end) and (p_club is null or d.club_key = p_club)),
      'prev_eligible', (select count(*) from analytics.eligible_users(f.key, v_prev_from, v_prev_to, p_club)),
      'first_use', (select min(day) from analytics.daily_feature d where d.feature_key = f.key and (d.uses > 0 or d.views > 0) and (p_club is null or d.club_key = p_club)),
      'weekly', (select coalesce(jsonb_agg(n order by wk), '[]') from (
          select wk, (select count(distinct user_key) from analytics.daily_feature d where d.feature_key = f.key and d.day between wk::date and wk::date + 6
                       and (case when cardinality(f.use_events) > 0 then d.uses > 0 else d.views > 0 end) and (p_club is null or d.club_key = p_club)) n
            from generate_series(date_trunc('week', p_to - 7 * 11)::date, p_to, interval '7 days') wk) w)) row
      from analytics.features f
      cross join lateral (
        select count(distinct user_key) filter (where case when cardinality(f.use_events) > 0 then uses > 0 else views > 0 end) users,
               count(distinct user_key) filter (where views > 0) viewers,
               coalesce(sum(uses), 0) uses, coalesce(sum(views), 0) views,
               (select count(*) from (select user_key from analytics.daily_feature d2 where d2.feature_key = f.key and d2.day between p_from and p_to
                   and (case when cardinality(f.use_events) > 0 then d2.uses > 0 else d2.views > 0 end) and (p_club is null or d2.club_key = p_club)
                   group by user_key having count(distinct day) >= 2) r) repeat_users
          from analytics.daily_feature d where d.feature_key = f.key and d.day between p_from and p_to and (p_club is null or d.club_key = p_club)) u
  ) z);
end $$;

create or replace function public.analytics_feature_detail(p_feature text, p_from date, p_to date, p_club uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare f analytics.features;
begin
  perform analytics.guard();
  select * into f from analytics.features where key = p_feature;
  if not found then raise exception 'No such feature'; end if;
  return jsonb_build_object(
    'feature', to_jsonb(f),
    'weekly', (select coalesce(jsonb_agg(x order by x ->> 'week'), '[]') from (
       select jsonb_build_object('week', wk::date,
         'eligible', (select count(*) from analytics.eligible_users(f.key, wk::date, wk::date + 6, p_club)),
         'users', count(distinct d.user_key) filter (where d.uses > 0 or (cardinality(f.use_events) = 0 and d.views > 0)),
         'first_time', count(distinct d.user_key) filter (where (d.uses > 0 or (cardinality(f.use_events) = 0 and d.views > 0)) and not exists (
             select 1 from analytics.daily_feature o where o.user_key = d.user_key and o.feature_key = f.key and o.day < wk::date and (o.uses > 0 or (cardinality(f.use_events) = 0 and o.views > 0)))),
         'uses', coalesce(sum(d.uses), 0), 'views', coalesce(sum(d.views), 0)) x
         from generate_series(date_trunc('week', p_from)::date, p_to, interval '7 days') wk
         left join analytics.daily_feature d on d.feature_key = f.key and d.day between wk::date and wk::date + 6 and (p_club is null or d.club_key = p_club)
        group by wk) y),
    'by_club', (select coalesce(jsonb_agg(jsonb_build_object('club', coalesce(c.name, 'No club'), 'users', n) order by n desc), '[]') from (
       select club_key, count(distinct user_key) n from analytics.daily_feature where feature_key = f.key and day between p_from and p_to and (uses > 0 or views > 0) group by 1) z
       left join public.clubs c on c.id = z.club_key),
    'by_role', (select coalesce(jsonb_agg(jsonb_build_object('role', coalesce(role, 'unknown'), 'users', n) order by n desc), '[]') from (
       select u.role, count(distinct d.user_key) n from analytics.daily_feature d
         join analytics.daily_user u on u.day = d.day and u.club_key = d.club_key and u.user_key = d.user_key
        where d.feature_key = f.key and d.day between p_from and p_to and (d.uses > 0 or d.views > 0) and (p_club is null or d.club_key = p_club) group by 1) z),
    'by_device', (select coalesce(jsonb_agg(jsonb_build_object('device', coalesce(device_category, 'server only'), 'users', n) order by n desc), '[]') from (
       select u.device_category, count(distinct d.user_key) n from analytics.daily_feature d
         join analytics.daily_user u on u.day = d.day and u.club_key = d.club_key and u.user_key = d.user_key
        where d.feature_key = f.key and d.day between p_from and p_to and (d.uses > 0 or d.views > 0) and (p_club is null or d.club_key = p_club) group by 1) z),
    'errors', (select count(*) from analytics.events e where e.event_name in ('application_error', 'api_request_failed', 'score_submission_failed')
                and e.event_ts >= p_from::timestamp at time zone 'UTC' and e.event_ts < (p_to + 1)::timestamp at time zone 'UTC'
                and (e.feature_key = f.key or e.screen_name = any (f.view_screens)) and analytics.reportable(e)),
    'median_days_to_first_use', (select percentile_cont(0.5) within group (order by first_use - joined) from (
       select k.user_key, min(d.day) first_use, min(m.joined_at)::date joined from analytics.daily_feature d
         join analytics.user_keys k on k.user_key = d.user_key join public.club_members m on m.user_id = k.user_id and m.club_id = d.club_key
        where d.feature_key = f.key and (d.uses > 0 or (cardinality(f.use_events) = 0 and d.views > 0)) group by 1) z where first_use >= joined),
    'release_compare', case when f.released_on is null then null else jsonb_build_object(
       'before_users', (select count(distinct user_key) from analytics.daily_feature where feature_key = f.key and uses > 0 and day between f.released_on - 28 and f.released_on - 1),
       'after_users', (select count(distinct user_key) from analytics.daily_feature where feature_key = f.key and uses > 0 and day between f.released_on and f.released_on + 27),
       'after_days_available', least(28, current_date - f.released_on + 1)) end,
    'releases', (select coalesce(jsonb_agg(to_jsonb(r) order by released_on), '[]') from analytics.releases r where r.feature_key = f.key)
  );
end $$;

-- ------------------------------------------------------------------ journeys
create or replace function public.analytics_funnels(p_from date, p_to date, p_club uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.guard();
  return jsonb_build_object(
    -- A. new account -> first sign-up -> first completed game -> second completed game (28-day windows)
    'activation', (with a as (
        select p.id u, p.created_at t0,
               (select min(r.registered_at) from public.registrations r where r.user_id = p.id) t1,
               (select min(coalesce(g.finalized_at, g.updated_at)) from public.participants pa join public.games g on g.id = pa.game_id
                 where pa.user_id = p.id and pa.status = 'active' and g.state = 'finalized') t2,
               (select coalesce(g.finalized_at, g.updated_at) from public.participants pa join public.games g on g.id = pa.game_id
                 where pa.user_id = p.id and pa.status = 'active' and g.state = 'finalized' order by coalesce(g.finalized_at, g.updated_at) offset 1 limit 1) t3
          from public.profiles p
         where not p.is_guest and not p.is_demo and p.created_at::date between p_from and p_to
           and p.id is distinct from (select user_id from private.demo_meta)
           and not exists (select 1 from analytics.internal_users i where i.user_key = analytics.key_of(p.id))
           and (p_club is null or exists (select 1 from public.club_members m where m.user_id = p.id and m.club_id = p_club)))
      select jsonb_build_object('steps', jsonb_build_array(
          jsonb_build_object('step', 'Account created', 'n', count(*)),
          jsonb_build_object('step', 'Signed up for a game', 'n', count(t1), 'median_hours', percentile_cont(0.5) within group (order by extract(epoch from t1 - t0) / 3600)),
          jsonb_build_object('step', 'First completed game', 'n', count(t2), 'median_hours', percentile_cont(0.5) within group (order by extract(epoch from t2 - t0) / 3600)),
          jsonb_build_object('step', 'Second completed game', 'n', count(t3), 'median_hours', percentile_cont(0.5) within group (order by extract(epoch from t3 - t2) / 3600))),
        'immature', count(*) filter (where t0 > now() - interval '28 days' and t2 is null)) from a),
    -- B. game day -> locked -> handicaps -> groups -> scoring -> official
    'game_ops', (with g as (
        select g.*, exists (select 1 from public.handicap_snapshots h where h.game_id = g.id) hcp,
               exists (select 1 from public.groups gr where gr.game_id = g.id and gr.published) grp,
               exists (select 1 from public.score_mutations m join public.scorecards s on s.id = m.scorecard_id where s.game_id = g.id) scored
          from public.games g join public.clubs c on c.id = g.club_id and not c.is_demo
         where not g.is_demo and g.game_date between p_from and p_to and (p_club is null or g.club_id = p_club)
           and exists (select 1 from public.registrations r where r.game_id = g.id and r.status = 'registered'))
      select jsonb_build_object('steps', jsonb_build_array(
          jsonb_build_object('step', 'Game with sign-ups', 'n', count(*)),
          jsonb_build_object('step', 'Field locked', 'n', count(*) filter (where state not in ('registration_open'))),
          jsonb_build_object('step', 'Handicaps saved', 'n', count(*) filter (where hcp)),
          jsonb_build_object('step', 'Groups published', 'n', count(*) filter (where grp)),
          jsonb_build_object('step', 'Scoring started', 'n', count(*) filter (where scored)),
          jsonb_build_object('step', 'Results official', 'n', count(*) filter (where state = 'finalized'))),
        'cancelled', count(*) filter (where state = 'cancelled'),
        'pending', count(*) filter (where state not in ('finalized', 'cancelled') and game_date >= current_date),
        'abandoned', count(*) filter (where state not in ('finalized', 'cancelled') and game_date < current_date)) from g),
    -- C. sign-up -> played -> card submitted -> game official (per golfer per game)
    'participation', (with r as (
        select r.*, g.state, g.game_date, exists (select 1 from public.participants p where p.game_id = r.game_id and p.user_id = r.user_id and p.status = 'active') played,
               exists (select 1 from public.scorecards s where s.game_id = r.game_id and s.user_id = r.user_id and s.status = 'submitted') carded
          from public.registrations r join public.games g on g.id = r.game_id join public.clubs c on c.id = g.club_id and not c.is_demo
         where not g.is_demo and g.game_date between p_from and p_to and (p_club is null or g.club_id = p_club))
      select jsonb_build_object('steps', jsonb_build_array(
          jsonb_build_object('step', 'Signed up', 'n', count(*)),
          jsonb_build_object('step', 'Still in at lock', 'n', count(*) filter (where status = 'registered')),
          jsonb_build_object('step', 'Played', 'n', count(*) filter (where played)),
          jsonb_build_object('step', 'Card submitted', 'n', count(*) filter (where carded)),
          jsonb_build_object('step', 'Game official', 'n', count(*) filter (where carded and state = 'finalized'))),
        'withdrew', count(*) filter (where status = 'withdrawn'),
        'pending', count(*) filter (where game_date >= current_date and state <> 'finalized')) from r),
    -- D. bet offered -> accepted -> settled (declines and withdrawals are choices, not drop-off)
    'bets', (with b as (
        select b.*, g.state game_state, g.game_date, exists (select 1 from public.bet_results x where x.bet_id = b.id) settled
          from public.bets b join public.games g on g.id = b.game_id join public.clubs c on c.id = b.club_id and not c.is_demo
         where b.created_at::date between p_from and p_to and (p_club is null or b.club_id = p_club))
      select jsonb_build_object('steps', jsonb_build_array(
          jsonb_build_object('step', 'Bet offered', 'n', count(*)),
          jsonb_build_object('step', 'Accepted', 'n', count(*) filter (where status = 'accepted'),
             'median_hours', percentile_cont(0.5) within group (order by extract(epoch from accepted_at - created_at) / 3600) filter (where status = 'accepted')),
          jsonb_build_object('step', 'Settled', 'n', count(*) filter (where settled))),
        'declined', count(*) filter (where status = 'declined'), 'withdrawn', count(*) filter (where status = 'cancelled'),
        'pending', count(*) filter (where status = 'offered' and game_state <> 'finalized'),
        'expired', count(*) filter (where status = 'offered' and game_state = 'finalized'),
        'team', count(*) filter (where proposer_partner_id is not null)) from b),
    -- E. first score saved -> card submitted -> card signed (per card)
    'scoring', (with s as (
        select s.*, (select min(m.created_at) from public.score_mutations m where m.scorecard_id = s.id and m.result = 'applied') first_score,
               (select count(distinct m.hole_number) from public.score_mutations m where m.scorecard_id = s.id and m.result = 'applied') holes
          from public.scorecards s join public.games g on g.id = s.game_id join public.clubs c on c.id = g.club_id and not c.is_demo
         where not g.is_demo and g.game_date between p_from and p_to and (p_club is null or g.club_id = p_club))
      select jsonb_build_object('steps', jsonb_build_array(
          jsonb_build_object('step', 'Card started', 'n', count(*) filter (where first_score is not null)),
          jsonb_build_object('step', 'All 18 holes', 'n', count(*) filter (where holes >= 18)),
          jsonb_build_object('step', 'Submitted', 'n', count(*) filter (where status = 'submitted'),
             'median_hours', percentile_cont(0.5) within group (order by extract(epoch from submitted_at - first_score) / 3600) filter (where status = 'submitted')),
          jsonb_build_object('step', 'Signed', 'n', count(*) filter (where signed_at is not null)))) from s),
    -- F. club created -> course published -> settings published -> first completed game
    'club_onboarding', (with c as (
        select c.*, exists (select 1 from public.course_versions v where v.club_id = c.id and v.is_current) course,
               exists (select 1 from public.club_config_versions v where v.club_id = c.id and v.status = 'published' and v.version > 1) has_settings,
               exists (select 1 from public.games g where g.club_id = c.id and g.state = 'finalized') played
          from public.clubs c where not c.is_demo and c.created_at::date between p_from and p_to)
      select jsonb_build_object('steps', jsonb_build_array(
          jsonb_build_object('step', 'Club created', 'n', count(*)),
          jsonb_build_object('step', 'Course published', 'n', count(*) filter (where course)),
          jsonb_build_object('step', 'Settings published', 'n', count(*) filter (where has_settings)),
          jsonb_build_object('step', 'First game completed', 'n', count(*) filter (where played)))) from c)
  );
end $$;

create or replace function public.analytics_paths(p_screen text, p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.guard();
  return jsonb_build_object(
    'screens', (select coalesce(jsonb_agg(jsonb_build_object('screen', screen_name, 'views', n) order by n desc), '[]') from (
       select screen_name, count(*) n from analytics.events e where event_name = 'screen_viewed' and e.event_ts >= p_from::timestamp at time zone 'UTC'
          and e.event_ts < (p_to + 1)::timestamp at time zone 'UTC' and analytics.reportable(e) group by 1 limit 40) z),
    'previous', (select coalesce(jsonb_agg(jsonb_build_object('screen', coalesce(previous_screen, '(entry)'), 'n', n) order by n desc), '[]') from (
       select previous_screen, count(*) n from analytics.events e where event_name = 'screen_viewed' and screen_name = p_screen
          and e.event_ts >= p_from::timestamp at time zone 'UTC' and e.event_ts < (p_to + 1)::timestamp at time zone 'UTC' and analytics.reportable(e)
        group by 1 order by 2 desc limit 8) z),
    'next', (select coalesce(jsonb_agg(jsonb_build_object('screen', screen_name, 'n', n) order by n desc), '[]') from (
       select screen_name, count(*) n from analytics.events e where event_name = 'screen_viewed' and previous_screen = p_screen
          and e.event_ts >= p_from::timestamp at time zone 'UTC' and e.event_ts < (p_to + 1)::timestamp at time zone 'UTC' and analytics.reportable(e)
        group by 1 order by 2 desc limit 8) z),
    'exits', (select count(*) from analytics.sessions where exit_screen = p_screen and started_at >= p_from::timestamp at time zone 'UTC'));
end $$;

-- ------------------------------------------------------------------ retention
-- p_basis: first_activity | registration | first_game | feature:<key>. p_grain: week | month.
create or replace function public.analytics_retention(p_basis text, p_grain text, p_from date, p_to date, p_club uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_len int := case when p_grain = 'month' then 30 else 7 end; v_lc jsonb := (select lifecycle from analytics.settings);
begin
  perform analytics.guard();
  return jsonb_build_object(
    'cohorts', (with starts as (
        select user_key, min(day) d0 from analytics.daily_user
         where p_basis = 'first_activity' and meaningful_events > 0 and (p_club is null or club_key = p_club) group by 1
        union all
        select analytics.key_of(p.id), p.created_at::date from public.profiles p
         where p_basis = 'registration' and not p.is_guest and not p.is_demo and p.id is distinct from (select user_id from private.demo_meta)
           and (p_club is null or exists (select 1 from public.club_members m where m.user_id = p.id and m.club_id = p_club))
        union all
        select user_key, min(g.day) from (select cg.user_key, analytics.local_day(coalesce(ga.finalized_at, ga.updated_at), ga.club_id) as day
             from analytics.completing_golfers('2000-01-01', current_date, p_club) cg join public.games ga on ga.id = cg.game_id where not cg.is_guest) g
         where p_basis = 'first_game' group by 1
        union all
        select user_key, min(day) from analytics.daily_feature
         where p_basis like 'feature:%' and feature_key = substr(p_basis, 9) and uses > 0 and (p_club is null or club_key = p_club) group by 1),
      c as (select user_key, case when p_grain = 'month' then date_trunc('month', d0)::date else date_trunc('week', d0)::date end cohort from starts
             where d0 between p_from and p_to and not exists (select 1 from analytics.internal_users i where i.user_key = starts.user_key)),
      act as (select distinct user_key, case when p_grain = 'month' then date_trunc('month', day)::date else date_trunc('week', day)::date end period
                from analytics.daily_user where meaningful_events > 0 and (p_club is null or club_key = p_club))
      select coalesce(jsonb_agg(x order by x ->> 'cohort'), '[]') from (
        select jsonb_build_object('cohort', c.cohort, 'size', count(distinct c.user_key),
          'periods', (select jsonb_agg(jsonb_build_object('offset', k,
               'mature', (case when p_grain = 'month' then (c.cohort + make_interval(months => k + 1))::date else c.cohort + (k + 1) * 7 end) <= current_date,
               'retained', (select count(distinct a.user_key) from act a where a.user_key in (select user_key from c c2 where c2.cohort = c.cohort)
                             and a.period = case when p_grain = 'month' then (c.cohort + make_interval(months => k))::date else c.cohort + k * 7 end)) order by k)
             from generate_series(0, 11) k
            where (case when p_grain = 'month' then (c.cohort + make_interval(months => k))::date else c.cohort + k * 7 end) <= current_date)) x
          from c group by c.cohort) y),
    'lifecycle', (with last_seen as (select user_key, max(day) last_day, min(day) first_day,
                          count(distinct day) days from analytics.daily_user where meaningful_events > 0 and (p_club is null or club_key = p_club) group by 1),
        -- a golfer is only at risk / dormant if their club actually had games they could have played
        opp as (select distinct k.user_key from analytics.user_keys k join public.club_members m on m.user_id = k.user_id
                  join public.games g on g.club_id = m.club_id and g.game_date between current_date - (v_lc ->> 'at_risk_days')::int and current_date
                 where g.state <> 'cancelled' and not g.is_demo)
      select jsonb_build_object(
        'new', count(*) filter (where first_day > current_date - (v_lc ->> 'new_days')::int),
        'active', count(*) filter (where last_day > current_date - (v_lc ->> 'at_risk_days')::int and first_day <= current_date - (v_lc ->> 'new_days')::int),
        'at_risk', count(*) filter (where last_day <= current_date - (v_lc ->> 'at_risk_days')::int and last_day > current_date - (v_lc ->> 'dormant_days')::int and user_key in (select user_key from opp)),
        'dormant', count(*) filter (where last_day <= current_date - (v_lc ->> 'dormant_days')::int and user_key in (select user_key from opp)),
        'off_season', count(*) filter (where last_day <= current_date - (v_lc ->> 'at_risk_days')::int and user_key not in (select user_key from opp)),
        'avg_active_days', round(avg(days), 1),
        'settings', v_lc) from last_seen),
    'reactivated', (select count(distinct a.user_key) from analytics.daily_user a
       where a.day between p_from and p_to and a.meaningful_events > 0 and (p_club is null or a.club_key = p_club)
         and exists (select 1 from analytics.daily_user b where b.user_key = a.user_key and b.day < a.day - (v_lc ->> 'dormant_days')::int)
         and not exists (select 1 from analytics.daily_user b where b.user_key = a.user_key and b.day between a.day - (v_lc ->> 'dormant_days')::int and a.day - 1)),
    'games_per_golfer', (select round(avg(n), 2) from (select user_key, count(distinct game_id) n from analytics.completing_golfers(p_from, p_to, p_club) where not is_guest group by 1) z),
    'opportunity', (select case when sum(avail) = 0 then null else round(100.0 * sum(played) / sum(avail), 1) end from (
        select m.user_id, count(distinct g.id) avail,
               count(distinct g.id) filter (where exists (select 1 from public.participants p where p.game_id = g.id and p.user_id = m.user_id and p.status = 'active')) played
          from public.club_members m join public.games g on g.club_id = m.club_id and g.state = 'finalized' and g.game_date between greatest(p_from, m.joined_at::date) and p_to
          join public.clubs c on c.id = m.club_id and not c.is_demo
         where m.status = 'active' and (p_club is null or m.club_id = p_club) group by 1) z),
    'by_feature', (select coalesce(jsonb_agg(x), '[]') from (
        -- people who used a feature in the first half of the period vs those who didn't: share active again in the second half.
        -- An association, not proof the feature keeps people coming back.
        select jsonb_build_object('feature', f.key, 'name', f.name,
          'users', count(*) filter (where used), 'users_returned', count(*) filter (where used and back),
          'others', count(*) filter (where not used), 'others_returned', count(*) filter (where not used and back)) x
          from analytics.features f cross join lateral (
            select a.user_key,
                   exists (select 1 from analytics.daily_feature d where d.user_key = a.user_key and d.feature_key = f.key and d.uses > 0 and d.day between p_from and p_from + (p_to - p_from) / 2) used,
                   exists (select 1 from analytics.daily_user u where u.user_key = a.user_key and u.meaningful_events > 0 and u.day > p_from + (p_to - p_from) / 2 and u.day <= p_to) back
              from analytics.active_users(p_from, p_from + (p_to - p_from) / 2, p_club) a) z
         where cardinality(f.use_events) > 0
         group by f.key, f.name, f.sort order by f.sort) y)
  );
end $$;

-- ------------------------------------------------------------------ product health detail
create or replace function public.analytics_health(p_from date, p_to date, p_club uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.guard();
  return jsonb_build_object(
    'summary', analytics.health_summary(p_from, p_to, p_club),
    'errors', (select coalesce(jsonb_agg(x order by (x ->> 'n')::int desc), '[]') from (
       select jsonb_build_object('kind', props ->> 'kind', 'message', props ->> 'message', 'screen', max(screen_name), 'n', count(*),
         'users', count(distinct coalesce(user_key::text, anonymous_id)), 'versions', jsonb_agg(distinct app_version), 'browsers', jsonb_agg(distinct browser),
         'first', min(event_ts), 'last', max(event_ts)) x
         from analytics.events e where event_name = 'application_error' and e.event_ts >= p_from::timestamp at time zone 'UTC'
          and e.event_ts < (p_to + 1)::timestamp at time zone 'UTC' and analytics.reportable(e) and (p_club is null or club_id = p_club)
        group by props ->> 'kind', props ->> 'message' limit 30) z),
    'failed_actions', (select coalesce(jsonb_agg(jsonb_build_object('action', a, 'n', n) order by n desc), '[]') from (
       select props ->> 'action' a, count(*) n from analytics.events e where event_name = 'api_request_failed' and e.event_ts >= p_from::timestamp at time zone 'UTC'
          and e.event_ts < (p_to + 1)::timestamp at time zone 'UTC' and analytics.reportable(e) group by 1) z),
    'by_version', (select coalesce(jsonb_agg(x order by x ->> 'version' desc), '[]') from (
       select jsonb_build_object('version', coalesce(app_version, 'unknown'), 'sessions', count(distinct session_id),
         'errors', count(*) filter (where event_name = 'application_error'),
         'load_p75', percentile_cont(0.75) within group (order by (props ->> 'load_ms')::numeric) filter (where event_name = 'application_loaded'),
         'save_p75', percentile_cont(0.75) within group (order by (props ->> 'latency_ms')::numeric) filter (where event_name = 'score_save_timed')) x
         from analytics.events e where source = 'client' and e.event_ts >= p_from::timestamp at time zone 'UTC'
          and e.event_ts < (p_to + 1)::timestamp at time zone 'UTC' and analytics.reportable(e) group by app_version) z),
    'by_platform', (select coalesce(jsonb_agg(x), '[]') from (
       select jsonb_build_object('device', device_category, 'os', os, 'browser', browser, 'sessions', count(distinct session_id),
         'errors', count(*) filter (where event_name = 'application_error'),
         'load_p75', percentile_cont(0.75) within group (order by (props ->> 'load_ms')::numeric) filter (where event_name = 'application_loaded')) x
         from analytics.events e where source = 'client' and e.event_ts >= p_from::timestamp at time zone 'UTC'
          and e.event_ts < (p_to + 1)::timestamp at time zone 'UTC' and analytics.reportable(e) group by device_category, os, browser) z),
    'daily', (select coalesce(jsonb_agg(x order by x ->> 'day'), '[]') from (
       select jsonb_build_object('day', d::date,
         'errors', count(*) filter (where event_name = 'application_error'),
         'score_failures', count(*) filter (where event_name = 'score_submission_failed'),
         'score_saves', count(*) filter (where event_name in ('score_submission_succeeded', 'score_submission_failed'))) x
         from generate_series(p_from, p_to, interval '1 day') d left join analytics.events e on e.event_ts >= d and e.event_ts < d + interval '1 day'
          and e.event_name in ('application_error', 'score_submission_failed', 'score_submission_succeeded') and analytics.reportable(e)
        group by d) z),
    'duplicates', (select coalesce(sum(duplicates), 0) from analytics.ingest_stats where day between p_from and p_to));
end $$;

-- ------------------------------------------------------------------ clubs
create or replace function public.analytics_clubs(p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w jsonb := (select health_weights from analytics.settings);
begin
  perform analytics.guard();
  return (select coalesce(jsonb_agg(x order by x ->> 'name'), '[]') from (
    select jsonb_build_object('id', c.id, 'name', c.name, 'created_at', c.created_at,
      'members', m.members, 'active', m.active, 'organizers', m.organizers,
      'active_pct', case when m.members > 0 then round(100.0 * m.active / m.members, 1) end,
      'games_completed', k ->> 'games_completed', 'avg_participants', k ->> 'avg_participants', 'completion_rate', k ->> 'completion_rate',
      'retention_4w', k ->> 'retention_4w', 'last_game', m.last_game, 'last_organizer_day', m.last_org,
      'errors', (analytics.health_summary(p_from, p_to, c.id)) ->> 'errors',
      'onboarding', jsonb_build_object('course', exists (select 1 from public.course_versions v where v.club_id = c.id and v.is_current),
                                       'first_game', m.last_game is not null),
      'insufficient', m.members < 5 or m.last_game is null or m.last_game < current_date - 60,
      'health', case when m.members < 5 or m.last_game is null or m.last_game < current_date - 60 then null else round(
          (w ->> 'activity')::numeric * least(1, m.active::numeric / nullif(m.members, 0) / 0.5)
        + (w ->> 'retention')::numeric * coalesce((k ->> 'retention_4w')::numeric / 100, 0)
        + (w ->> 'organizers')::numeric * case when m.last_org >= current_date - 14 then 1 when m.last_org >= current_date - 28 then 0.5 else 0 end
        + (w ->> 'adoption')::numeric * least(1, m.features_used::numeric / 6)
        + (w ->> 'reliability')::numeric * greatest(0, 1 - coalesce(((analytics.health_summary(current_date - 27, current_date, c.id)) ->> 'sessions_with_error')::numeric
              / nullif(((analytics.health_summary(current_date - 27, current_date, c.id)) ->> 'sessions')::numeric, 0), 0) * 5)) end,
      'health_weights', w) x
      from public.clubs c
      cross join lateral analytics.kpis(current_date - 27, current_date, c.id) k
      cross join lateral (select
          (select count(*) from public.club_members cm where cm.club_id = c.id and cm.status = 'active') members,
          (select count(*) from analytics.active_users(current_date - 27, current_date, c.id)) active,
          (select count(*) from analytics.organizers(current_date - 27, current_date, c.id)) organizers,
          (select max(game_date) from public.games g where g.club_id = c.id and g.state = 'finalized') last_game,
          (select max(day) from analytics.daily_user d where d.club_key = c.id and d.organizer_events > 0) last_org,
          (select count(distinct feature_key) from analytics.daily_feature d where d.club_key = c.id and d.uses > 0 and d.day >= current_date - 27) features_used) m
     where not c.is_demo) y);
end $$;

-- ------------------------------------------------------------------ user explorer (every look at a named golfer is logged)
create or replace function public.analytics_user_search(p_q text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.guard();
  if length(trim(coalesce(p_q, ''))) < 2 then return '[]'; end if;
  insert into analytics.access_log (viewer, action) values ((select auth.uid()), 'search');
  return (select coalesce(jsonb_agg(jsonb_build_object('user_key', analytics.key_of(p.id), 'name', p.first_name || ' ' || p.last_name,
            'clubs', (select jsonb_agg(c.name) from public.club_members m join public.clubs c on c.id = m.club_id where m.user_id = p.id))), '[]')
    from (select * from public.profiles where not is_guest and not is_demo and (first_name || ' ' || last_name) ilike '%' || trim(p_q) || '%' limit 20) p);
end $$;

create or replace function public.analytics_user_detail(p_user_key uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select user_id from analytics.user_keys where user_key = p_user_key); v_lc jsonb := (select lifecycle from analytics.settings);
begin
  perform analytics.guard();
  if v_uid is null then raise exception 'Unknown golfer'; end if;
  insert into analytics.access_log (viewer, user_key, action) values ((select auth.uid()), p_user_key, 'view');
  return jsonb_build_object(
    'name', (select first_name || ' ' || last_name from public.profiles where id = v_uid),
    'registered', (select created_at from public.profiles where id = v_uid),
    'first_activity', (select min(day) from analytics.daily_user where user_key = p_user_key and meaningful_events > 0),
    'last_activity', (select max(day) from analytics.daily_user where user_key = p_user_key and meaningful_events > 0),
    'clubs', (select coalesce(jsonb_agg(jsonb_build_object('club', c.name, 'role', m.role, 'joined', m.joined_at, 'status', m.status)), '[]')
                from public.club_members m join public.clubs c on c.id = m.club_id where m.user_id = v_uid),
    'sessions', (select count(*) from analytics.sessions where user_key = p_user_key),
    'active_days', (select count(distinct day) from analytics.daily_user where user_key = p_user_key and meaningful_events > 0),
    'active_minutes', (select round(sum(active_ms) / 60000.0) from analytics.daily_user where user_key = p_user_key),
    'games_played', (select count(*) from public.participants p join public.games g on g.id = p.game_id where p.user_id = v_uid and p.status = 'active' and g.state = 'finalized'),
    'games_organized', (select count(distinct game_id) from analytics.events where user_key = p_user_key and event_name in ('game_locked', 'groups_published', 'game_completed')),
    'features', (select coalesce(jsonb_agg(jsonb_build_object('feature', f.name, 'uses', u, 'views', v, 'last', l) order by u desc), '[]') from (
        select feature_key, sum(uses) u, sum(views) v, max(day) l from analytics.daily_feature where user_key = p_user_key group by 1) z join analytics.features f on f.key = z.feature_key),
    'segment', (select case when max(day) is null then 'never active'
                            when min(day) > current_date - (v_lc ->> 'new_days')::int then 'new'
                            when max(day) > current_date - (v_lc ->> 'at_risk_days')::int then 'active'
                            when max(day) > current_date - (v_lc ->> 'dormant_days')::int then 'at risk' else 'dormant' end
                  from analytics.daily_user where user_key = p_user_key and meaningful_events > 0),
    'timeline', (select coalesce(jsonb_agg(jsonb_build_object('at', event_ts, 'event', event_name, 'screen', screen_name, 'feature', feature_key, 'source', source) order by event_ts desc), '[]')
                   from (select * from analytics.events where user_key = p_user_key and not is_demo order by event_ts desc limit 60) t),
    'errors', (select coalesce(jsonb_agg(jsonb_build_object('at', event_ts, 'kind', props ->> 'kind', 'message', props ->> 'message', 'screen', screen_name) order by event_ts desc), '[]')
                 from (select * from analytics.events where user_key = p_user_key and event_name in ('application_error', 'api_request_failed') order by event_ts desc limit 15) t),
    'internal', exists (select 1 from analytics.internal_users where user_key = p_user_key));
end $$;

create or replace function public.analytics_set_internal(p_user_key uuid, p_internal boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.guard();
  if p_internal then insert into analytics.internal_users (user_key, note) values (p_user_key, 'marked by platform owner') on conflict do nothing;
  else delete from analytics.internal_users where user_key = p_user_key; end if;
  insert into analytics.access_log (viewer, user_key, action) values ((select auth.uid()), p_user_key, case when p_internal then 'mark internal' else 'unmark internal' end);
  perform analytics.refresh(true);
end $$;

-- ------------------------------------------------------------------ data quality
create or replace function public.analytics_quality(p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.guard();
  return jsonb_build_object(
    'daily', (select coalesce(jsonb_agg(x order by x ->> 'day'), '[]') from (
       select jsonb_build_object('day', d::date,
         'client', (select count(*) from analytics.events where received_ts >= d and received_ts < d + interval '1 day' and source = 'client'),
         'server', (select count(*) from analytics.events where received_ts >= d and received_ts < d + interval '1 day' and source in ('server', 'system')),
         'rejected', coalesce((select rejected from analytics.ingest_stats where day = d::date), 0),
         'duplicates', coalesce((select duplicates from analytics.ingest_stats where day = d::date), 0),
         'late', coalesce((select late from analytics.ingest_stats where day = d::date), 0)) x
         from generate_series(p_from, p_to, interval '1 day') d) z),
    'last_event', (select max(received_ts) from analytics.events),
    'last_client_event', (select max(received_ts) from analytics.events where source = 'client'),
    'last_refresh', (select last_refresh from analytics.settings),
    'refreshes', (select coalesce(jsonb_agg(to_jsonb(r) order by r.id desc), '[]') from (select * from analytics.refresh_log order by id desc limit 5) r),
    'rejected', (select coalesce(jsonb_agg(jsonb_build_object('reason', reason, 'event', event_name, 'n', n) order by n desc), '[]') from (
       select reason, event_name, count(*) n from analytics.rejected_events where received_ts >= p_from::timestamp at time zone 'UTC' group by 1, 2) z),
    'by_source', (select coalesce(jsonb_object_agg(source, n), '{}') from (select source, count(*) n from analytics.events group by 1) z),
    'coverage', (select coalesce(jsonb_agg(jsonb_build_object('feature', f.name, 'last_30_days', (select count(*) from analytics.events e
          where (e.feature_key = f.key or e.screen_name = any (f.view_screens)) and e.event_ts > now() - interval '30 days'),
          'instrumented', cardinality(f.use_events) > 0 or cardinality(f.view_screens) > 0) order by f.sort), '[]') from analytics.features f),
    'anomalies', (select coalesce(jsonb_agg(x), '[]') from (
       -- a day with less than a third or more than three times the usual (median of the previous 14 days) client volume
       select jsonb_build_object('day', d, 'events', n, 'usual', med) x from (
         select d::date d, (select count(*) from analytics.events where source = 'client' and received_ts >= d and received_ts < d + interval '1 day') n,
                (select percentile_cont(0.5) within group (order by c) from (select count(*) c from analytics.events where source = 'client'
                    and received_ts >= d - interval '14 days' and received_ts < d group by date_trunc('day', received_ts)) q) med
           from generate_series(p_from, p_to, interval '1 day') d) z
        where med >= 20 and (n < med / 3 or n > med * 3)) y),
    'reconciliation', jsonb_build_array(
       jsonb_build_object('check', 'Games finalized vs game_completed events',
         'records', (select count(*) from public.games where state = 'finalized'),
         'events', (select count(*) from analytics.events where event_name = 'game_completed')),
       jsonb_build_object('check', 'Hole scores saved vs score_submission_succeeded events',
         'records', (select count(*) from public.score_mutations where result = 'applied'),
         'events', (select count(*) from analytics.events where event_name = 'score_submission_succeeded')),
       jsonb_build_object('check', 'Bets accepted vs bet_accepted events',
         'records', (select count(*) from public.bets where status = 'accepted'),
         'events', (select count(*) from analytics.events where event_name = 'bet_accepted')),
       jsonb_build_object('check', 'Golfer accounts vs account_created events',
         'records', (select count(*) from public.profiles where not is_guest),
         'events', (select count(*) from analytics.events where event_name = 'account_created')),
       jsonb_build_object('check', 'Cards signed vs scorecard_signed events',
         'records', (select count(*) from public.scorecards where signed_at is not null),
         'events', (select count(*) from analytics.events where event_name = 'scorecard_signed'))),
    'registry', (select jsonb_agg(to_jsonb(r) order by r.category, r.name) from analytics.event_registry r));
end $$;

-- ------------------------------------------------------------------ releases (annotations, before/after)
create table analytics.releases (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  feature_key text references analytics.features (key),
  released_on date not null,
  app_version text,
  description text,
  eligible text,                 -- clubs and roles it applies to (free text for now)
  primary_metric text references analytics.metric_definitions (key),
  guardrail_metrics text[] not null default '{}',
  target text,
  created_at timestamptz not null default now(),
  created_by uuid
);
create or replace function public.analytics_save_release(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  perform analytics.guard();
  insert into analytics.releases (name, feature_key, released_on, app_version, description, eligible, primary_metric, guardrail_metrics, target, created_by)
  values (p ->> 'name', nullif(p ->> 'feature_key', ''), (p ->> 'released_on')::date, nullif(p ->> 'app_version', ''), nullif(p ->> 'description', ''),
          nullif(p ->> 'eligible', ''), nullif(p ->> 'primary_metric', ''),
          coalesce(array(select jsonb_array_elements_text(p -> 'guardrail_metrics')), '{}'), nullif(p ->> 'target', ''), (select auth.uid()))
  returning id into v;
  if nullif(p ->> 'feature_key', '') is not null then
    update analytics.features set released_on = coalesce(released_on, (p ->> 'released_on')::date) where key = p ->> 'feature_key';
  end if;
  return v;
end $$;

-- ------------------------------------------------------------------ foundation for an AI product agent
-- Weekly snapshots of the headline metrics (platform-wide and per club) so trends survive definition-stable.
create table analytics.metric_snapshots (
  week_start date not null,
  metric_key text not null,
  club_key uuid not null,
  value numeric,
  detail jsonb,
  final boolean not null default false,     -- the week is over and the numbers are settled
  computed_at timestamptz not null default now(),
  primary key (week_start, metric_key, club_key)
);
create or replace function analytics.snapshot_weeks() returns void
language plpgsql security definer set search_path = '' as $$
declare wk date; c uuid; k jsonb; v_zero uuid := '00000000-0000-0000-0000-000000000000'; m text;
begin
  for wk in select generate_series(date_trunc('week', current_date - 14)::date, date_trunc('week', current_date)::date, interval '7 days')::date loop
    for c in select v_zero union all select id from public.clubs where not is_demo loop
      k := analytics.kpis(wk, least(wk + 6, current_date), nullif(c, v_zero));
      for m in select jsonb_object_keys(k) loop
        insert into analytics.metric_snapshots (week_start, metric_key, club_key, value, final, computed_at)
        values (wk, m, c, (k ->> m)::numeric, wk + 6 < current_date - 2, now())
        on conflict (week_start, metric_key, club_key) do update set value = excluded.value, final = excluded.final, computed_at = now()
          where not analytics.metric_snapshots.final;
      end loop;
    end loop;
  end loop;
end $$;

-- Product recommendations and the owner's decisions, linked to the work that followed and its evaluation.
create table analytics.recommendations (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  source text not null default 'owner' check (source in ('owner', 'agent')),
  title text not null,
  problem text,
  evidence jsonb not null default '{}',      -- metrics and report links that support it
  hypothesis text,
  proposed_change text,
  success_metric text references analytics.metric_definitions (key),
  guardrail_metrics text[] not null default '{}',
  target text,
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'rejected', 'modified', 'deferred', 'in_progress', 'released', 'evaluated')),
  decision_reason text,
  decided_at timestamptz,
  decided_by uuid,
  branch text,
  pull_request text,
  release_id uuid references analytics.releases (id),
  evaluation jsonb,                          -- before/after numbers once released, and the verdict
  evaluated_at timestamptz
);
create table analytics.recommendation_history (
  id bigserial primary key, recommendation_id uuid not null references analytics.recommendations (id) on delete cascade,
  at timestamptz not null default now(), actor text not null, status text, note text);

create or replace function public.analytics_recommendation_decide(p_id uuid, p_status text, p_reason text, p_links jsonb default '{}') returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.guard();   -- decisions are the owner's alone; an agent token can only propose
  update analytics.recommendations set status = p_status, decision_reason = p_reason, decided_at = now(), decided_by = (select auth.uid()),
    branch = coalesce(p_links ->> 'branch', branch), pull_request = coalesce(p_links ->> 'pull_request', pull_request),
    release_id = coalesce((p_links ->> 'release_id')::uuid, release_id)
   where id = p_id;
  insert into analytics.recommendation_history (recommendation_id, actor, status, note) values (p_id, 'owner', p_status, p_reason);
end $$;

-- Read-only (and propose-only) API tokens for programs, such as a scheduled Claude Code routine. Only a hash is kept.
create table analytics.api_tokens (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  token_hash text not null unique,
  scopes text[] not null default '{analytics:read}',   -- analytics:read, recommendations:propose
  created_at timestamptz not null default now(),
  created_by uuid,
  last_used_at timestamptz,
  revoked_at timestamptz
);
create or replace function public.analytics_create_token(p_name text, p_scopes text[]) returns text
language plpgsql security definer set search_path = '' as $$
declare v_token text := 'mga_' || encode(extensions.gen_random_bytes(24), 'hex');
begin
  perform analytics.guard();
  if exists (select 1 from unnest(p_scopes) s where s not in ('analytics:read', 'recommendations:propose')) then raise exception 'Unknown scope'; end if;
  insert into analytics.api_tokens (name, token_hash, scopes, created_by) values (p_name, encode(extensions.digest(v_token, 'sha256'), 'hex'), p_scopes, (select auth.uid()));
  return v_token;   -- shown once; never stored
end $$;
create or replace function public.analytics_revoke_token(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.guard();
  update analytics.api_tokens set revoked_at = now() where id = p_id;
end $$;
create or replace function public.analytics_admin_lists() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.guard();
  return jsonb_build_object(
    'tokens', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'scopes', scopes, 'created_at', created_at, 'last_used_at', last_used_at, 'revoked_at', revoked_at) order by created_at desc), '[]') from analytics.api_tokens),
    'recommendations', (select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc), '[]') from analytics.recommendations r),
    'releases', (select coalesce(jsonb_agg(to_jsonb(r) order by r.released_on desc), '[]') from analytics.releases r),
    'features', (select jsonb_agg(jsonb_build_object('key', key, 'name', name) order by sort) from analytics.features),
    'metrics', (select jsonb_agg(to_jsonb(m) order by key) from analytics.metric_definitions m),
    'internal', (select count(*) from analytics.internal_users),
    'settings', (select to_jsonb(s) from analytics.settings s));
end $$;

-- The machine interface. Aggregates and definitions only: never raw events, names or emails.
-- resources: definitions, weekly_report, snapshots, features, releases, recommendations, propose_recommendation
create or replace function public.analytics_api(p_token text, p_resource text, p_params jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t analytics.api_tokens; v_to date; v_from date; v_id uuid;
begin
  select * into t from analytics.api_tokens where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex') and revoked_at is null;
  if not found then raise exception 'Invalid or revoked token' using errcode = '28000'; end if;
  update analytics.api_tokens set last_used_at = now() where id = t.id;
  perform analytics.refresh(false);
  v_to := coalesce((p_params ->> 'to')::date, current_date);
  v_from := coalesce((p_params ->> 'from')::date, v_to - 6);
  if p_resource = 'propose_recommendation' then
    if not 'recommendations:propose' = any (t.scopes) then raise exception 'Token cannot propose' using errcode = '42501'; end if;
    insert into analytics.recommendations (source, title, problem, evidence, hypothesis, proposed_change, success_metric, guardrail_metrics, target)
    values ('agent', p_params ->> 'title', p_params ->> 'problem', coalesce(p_params -> 'evidence', '{}'), p_params ->> 'hypothesis', p_params ->> 'proposed_change',
            nullif(p_params ->> 'success_metric', ''), coalesce(array(select jsonb_array_elements_text(p_params -> 'guardrail_metrics')), '{}'), p_params ->> 'target')
    returning id into v_id;
    insert into analytics.recommendation_history (recommendation_id, actor, status, note) values (v_id, 'agent:' || t.name, 'proposed', null);
    return jsonb_build_object('id', v_id, 'status', 'proposed');
  end if;
  if not 'analytics:read' = any (t.scopes) then raise exception 'Token cannot read' using errcode = '42501'; end if;
  return case p_resource
    when 'definitions' then jsonb_build_object('metrics', (select jsonb_agg(to_jsonb(m)) from analytics.metric_definitions m),
                                               'features', (select jsonb_agg(to_jsonb(f)) from analytics.features f),
                                               'events', (select jsonb_agg(to_jsonb(r)) from analytics.event_registry r))
    when 'weekly_report' then jsonb_build_object('from', v_from, 'to', v_to, 'kpis', analytics.period_compare(v_from, v_to, null),
                                                 'health', analytics.health_summary(v_from, v_to, null),
                                                 'clubs', (select jsonb_agg(jsonb_build_object('club_id', c.id, 'kpis', analytics.kpis(v_from, v_to, c.id))) from public.clubs c where not c.is_demo))
    when 'snapshots' then (select coalesce(jsonb_agg(to_jsonb(s) order by s.week_start, s.metric_key), '[]') from analytics.metric_snapshots s
                            where s.week_start between v_from - 84 and v_to and (p_params ->> 'metric' is null or s.metric_key = p_params ->> 'metric'))
    when 'features' then (select coalesce(jsonb_agg(jsonb_build_object('key', f.key, 'eligible', (select count(*) from analytics.eligible_users(f.key, v_from, v_to, null)),
                            'users', (select count(distinct user_key) from analytics.daily_feature d where d.feature_key = f.key and d.day between v_from and v_to
                                        and (case when cardinality(f.use_events) > 0 then d.uses > 0 else d.views > 0 end)))), '[]') from analytics.features f)
    when 'releases' then (select coalesce(jsonb_agg(to_jsonb(r) order by r.released_on), '[]') from analytics.releases r)
    when 'recommendations' then (select coalesce(jsonb_agg(to_jsonb(r) - 'decided_by' order by r.created_at), '[]') from analytics.recommendations r)
    else jsonb_build_object('error', 'unknown resource') end;
end $$;

revoke all on all functions in schema analytics from public, anon, authenticated;
do $$
declare f text;
begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'analytics\_%' and p.proname not in ('analytics_ingest', 'analytics_api') loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
revoke all on function public.analytics_api(text, text, jsonb) from public;
grant execute on function public.analytics_api(text, text, jsonb) to anon, authenticated;
