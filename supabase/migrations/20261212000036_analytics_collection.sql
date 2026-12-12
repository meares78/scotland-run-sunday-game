-- First-party product analytics, part 1: the store, the event registry, collection from the app, business events
-- recorded by the database when they really happen, and the history rebuilt from existing records.
-- Everything lives in the private `analytics` schema (not exposed through the API). The app reaches it only through
-- public.analytics_* functions, each of which checks who is asking. See ANALYTICS.md.
--
-- Rules that hold throughout:
--  * Analytics never blocks the app: every database emitter swallows its own errors.
--  * Business outcomes come from the database (source 'server'/'system'/'historical'); the app's own events are
--    intent, navigation, engagement, errors and performance (source 'client'). The two never describe the same thing.
--  * Users are stored by a random key (analytics.user_keys), never by name, email or account id.
--  * Event ids are stable: the app makes one per event and keeps it across retries; the database derives its own from
--    the record (md5 of name + record), so a replayed trigger or a re-run backfill can't count twice.

create schema if not exists analytics;
revoke all on schema analytics from public, anon, authenticated;

-- ------------------------------------------------------------------ settings
create table analytics.settings (
  only_row boolean primary key default true check (only_row),
  environment text not null default 'development',          -- 'production' on the live database
  platform_time_zone text not null default 'America/New_York', -- for events with no club
  session_timeout_minutes int not null default 30,
  tracking_started_at timestamptz not null default now(),    -- when app-side (behavioural) tracking began
  backfilled_at timestamptz,
  last_refresh timestamptz,
  retention_days int not null default 730,                   -- raw events older than this are deleted by analytics.purge()
  insight_min_sample int not null default 10,
  insight_min_change_pct numeric not null default 25,
  lifecycle jsonb not null default '{"new_days": 14, "at_risk_days": 21, "dormant_days": 45}'
);
insert into analytics.settings default values;

-- ------------------------------------------------------------------ people
create table analytics.user_keys (
  user_id uuid primary key,
  user_key uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now()
);
create or replace function analytics.key_of(p_user uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare k uuid;
begin
  if p_user is null then return null; end if;
  select user_key into k from analytics.user_keys where user_id = p_user;
  if k is null then
    insert into analytics.user_keys (user_id) values (p_user) on conflict (user_id) do nothing;
    select user_key into k from analytics.user_keys where user_id = p_user;
  end if;
  return k;
end $$;

create table analytics.admins (user_id uuid primary key, added_at timestamptz not null default now());   -- extra analytics viewers
create table analytics.internal_users (user_key uuid primary key, note text, added_at timestamptz not null default now()); -- left out of reports

create or replace function analytics.can_view() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_platform_owner() or exists (select 1 from analytics.admins where user_id = (select auth.uid()));
$$;

create or replace function analytics.role_of(p_user uuid, p_club uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p_user is null then 'system'
    when exists (select 1 from public.profiles where id = p_user and is_guest) then 'guest'
    when p_club is null then case when exists (select 1 from public.platform_owners where user_id = p_user) then 'platform_owner' else 'none' end
    else coalesce((select m.role::text from public.club_members m where m.club_id = p_club and m.user_id = p_user), 'none')
  end;
$$;

create or replace function analytics.eid(p text) returns uuid language sql immutable as $$ select md5(p)::uuid $$;

-- ------------------------------------------------------------------ registry
-- Every event the app or the database may send. Unknown names are refused (and counted in Data Quality).
create table analytics.event_registry (
  name text primary key,
  category text not null,
  source text not null check (source in ('client', 'server')),
  meaningful boolean not null default false,   -- counts toward "active" (intentional activity)
  organizer boolean not null default false,    -- counts toward "active organizers"
  feature_key text,
  required_props text[] not null default '{}',
  description text not null
);
insert into analytics.event_registry (name, category, source, meaningful, organizer, feature_key, required_props, description) values
-- app (client) events
('session_started',              'navigation', 'client', false, false, null, '{}', 'First event of a new session (30 minutes idle starts a new one).'),
('screen_viewed',                'navigation', 'client', true,  false, null, '{}', 'A screen opened by the golfer (not automatic refreshes).'),
('screen_engagement',            'navigation', 'client', false, false, null, '{active_ms}', 'Active (visible and recently touched) time spent on the screen just left.'),
('feature_used',                 'engagement', 'client', true,  false, null, '{action}', 'A meaningful tap on a feature that saves nothing (tab, filter, share).'),
('login_succeeded',              'account',    'client', true,  false, null, '{}', 'Signed in (the app confirmed it).'),
('login_failed',                 'account',    'client', false, false, null, '{reason}', 'Sign-in refused (reason category only).'),
('application_loaded',           'health',     'client', false, false, null, '{load_ms}', 'The app finished its first load (navigation timing).'),
('slow_screen_load',             'health',     'client', false, false, null, '{load_ms}', 'A screen took longer than 3 seconds.'),
('application_error',            'health',     'client', false, false, null, '{kind}', 'Uncaught error in the app (message grouped, nothing personal).'),
('api_request_failed',           'health',     'client', false, false, null, '{action}', 'A save or load the app could not complete.'),
('offline_mode_entered',         'health',     'client', false, false, null, '{}', 'The phone lost its connection.'),
('offline_mode_exited',          'health',     'client', false, false, null, '{offline_ms}', 'The connection came back.'),
('offline_sync_completed',       'health',     'client', false, false, null, '{queued}', 'Analytics held while offline were delivered.'),
('repeated_interaction_detected','health',     'client', false, false, null, '{target}', 'Four or more taps on the same control within a second.'),
-- database (server) events: business outcomes
('account_created',              'account',    'server', true,  false, null, '{}', 'A golfer created an account.'),
('profile_completed',            'account',    'server', true,  false, 'profile', '{}', 'A golfer finished their profile.'),
('club_joined',                  'account',    'server', false, false, null, '{}', 'A golfer became a member of a club.'),
('club_join_requested',          'account',    'server', true,  false, null, '{}', 'A golfer asked to join a club.'),
('join_request_approved',        'admin',      'server', true,  true,  'member_list', '{}', 'An admin approved a join request.'),
('join_request_declined',        'admin',      'server', true,  true,  'member_list', '{}', 'An admin declined a join request.'),
('golfers_invited',              'admin',      'server', true,  true,  'member_list', '{}', 'An admin approved an email to join.'),
('notification_permission_updated','account',  'server', true,  false, 'alerts', '{}', 'Alerts turned on for a phone.'),
('game_created',                 'game',       'server', false, false, null, '{}', 'A game day was scheduled (usually automatic).'),
('game_registration_completed',  'game',       'server', true,  false, 'game_signup', '{}', 'A golfer was signed up for a game.'),
('game_registration_cancelled',  'game',       'server', true,  false, 'game_signup', '{}', 'A golfer dropped out of a game.'),
('guest_added',                  'game',       'server', true,  true,  'guests', '{}', 'An organizer added a guest.'),
('game_locked',                  'game',       'server', true,  true,  'organize', '{}', 'Sign-ups closed and the field locked.'),
('game_reopened',                'game',       'server', true,  true,  'organize', '{}', 'Sign-ups reopened.'),
('handicaps_saved',              'game',       'server', true,  true,  'organize', '{}', 'Handicaps and tees saved for a game.'),
('groups_published',             'game',       'server', true,  true,  'organize', '{}', 'Groups published to golfers.'),
('scorekeeper_assigned',         'game',       'server', true,  true,  'organize', '{}', 'A scorekeeper was assigned to a group.'),
('game_started',                 'game',       'server', false, false, null, '{}', 'The first score of a game was saved.'),
('game_completed',               'game',       'server', true,  true,  'organize', '{}', 'Results made official.'),
('game_cancelled',               'game',       'server', true,  true,  'organize', '{}', 'A game was cancelled.'),
('entry_paid_marked',            'game',       'server', true,  true,  'payments', '{}', 'An entry fee was marked paid.'),
('payout_marked',                'game',       'server', true,  true,  'payments', '{}', 'Winnings were marked paid out.'),
('score_submission_succeeded',   'scoring',    'server', true,  false, 'score_entry', '{}', 'A hole score was saved.'),
('score_submission_failed',      'scoring',    'server', false, false, 'score_entry', '{reason}', 'A hole score was refused (someone else changed it).'),
('score_corrected',              'scoring',    'server', true,  false, 'score_entry', '{}', 'A saved hole score was changed.'),
('scorecard_submitted',          'scoring',    'server', true,  false, 'card_signoff', '{}', 'A card was submitted.'),
('scorecard_signed',             'scoring',    'server', true,  false, 'card_signoff', '{}', 'A card was signed.'),
('bet_created',                  'bets',       'server', true,  false, 'bets', '{}', 'A bet was offered.'),
('bet_accepted',                 'bets',       'server', true,  false, 'bets', '{}', 'A bet was accepted.'),
('bet_declined',                 'bets',       'server', true,  false, 'bets', '{}', 'A bet was declined.'),
('bet_countered',                'bets',       'server', true,  false, 'bets', '{}', 'A bet was countered.'),
('bet_cancelled',                'bets',       'server', true,  false, 'bets', '{}', 'A bet was withdrawn.'),
('bet_settled',                  'bets',       'server', false, false, 'bets', '{}', 'A bet''s result was recorded.'),
('exchange_offer_created',       'bets',       'server', true,  false, 'exchange', '{}', 'An exchange offer was posted.'),
('exchange_offer_accepted',      'bets',       'server', true,  false, 'exchange', '{}', 'An exchange offer was taken.'),
('exchange_offer_settled',       'bets',       'server', false, false, 'exchange', '{}', 'An exchange offer was settled.'),
('course_published',             'admin',      'server', true,  true,  'course_editor', '{}', 'A course version was published.'),
('club_settings_published',      'admin',      'server', true,  true,  'club_settings', '{}', 'Club settings were published.'),
('club_created',                 'platform',   'server', false, false, 'platform', '{}', 'A club was created.');

-- Features the app actually has, how they are used and who can use them (the adoption denominator).
-- eligibility: member (every active member), organizer (club admins and assigned organizers), admin (club admins),
-- platform (platform owner), or a club feature switch: bets, team_bets, season, exchange.
create table analytics.features (
  key text primary key,
  name text not null,
  category text not null,
  eligibility text not null check (eligibility in ('member', 'organizer', 'admin', 'platform', 'bets', 'team_bets', 'season', 'exchange')),
  released_on date,
  use_events text[] not null default '{}',   -- events that count as using it (database events or feature_used)
  view_screens text[] not null default '{}', -- screens that count as viewing it
  sort int not null default 100,
  description text not null
);
insert into analytics.features (key, name, category, eligibility, released_on, use_events, view_screens, sort, description) values
('game_signup',  'Game sign-up',            'Games',        'member',    null, '{game_registration_completed,game_registration_cancelled}', '{home,game}', 10, 'Signing up for (or dropping out of) a game.'),
('my_game',      'My game',                 'Games',        'member',    null, '{}', '{my_game}', 20, 'The golfer''s own game-day page.'),
('score_entry',  'Score entry',             'Scoring',      'member',    null, '{score_submission_succeeded,score_corrected}', '{score_entry}', 30, 'Keeping score hole by hole.'),
('card_signoff', 'Card submit & sign',      'Scoring',      'member',    null, '{scorecard_submitted,scorecard_signed}', '{}', 40, 'Submitting and signing cards.'),
('scorecards',   'Scorecards',              'Scoring',      'member',    null, '{}', '{game_card}', 50, 'Viewing a golfer''s card.'),
('live_leaderboard','Live leaderboard',     'Leaderboards', 'member',    null, '{}', '{live}', 60, 'Following the game live.'),
('game_results', 'Results & payouts',       'Leaderboards', 'member',    null, '{}', '{game_results}', 70, 'Official results and payouts.'),
('season',       'Season standings',        'Leaderboards', 'season',    null, '{}', '{season}', 80, 'Season standings.'),
('bets',         '1-on-1 bets',             'Bets',         'bets',      null, '{bet_created,bet_accepted,bet_declined,bet_countered,bet_cancelled}', '{bets,bet,bet_new,bets_golfer}', 90, 'Nassau bets between two golfers.'),
('team_bets',    'Team bets',               'Bets',         'team_bets', null, '{bet_created,bet_accepted}', '{bet_new_team}', 100, 'Better ball and Vegas team bets.'),
('exchange',     'Bet exchange',            'Bets',         'exchange',  null, '{exchange_offer_created,exchange_offer_accepted}', '{exchange,exchange_offer,exchange_new,exchange_match}', 110, 'Play-credit offers between golfers.'),
('alerts',       'Alerts',                  'Account',      'member',    null, '{notification_permission_updated}', '{notifications}', 120, 'Phone alerts.'),
('profile',      'Profile',                 'Account',      'member',    null, '{profile_completed}', '{profile}', 130, 'The golfer''s profile, handicap and tees.'),
('organize',     'Game setup',              'Organizer',    'organizer', null, '{game_locked,game_reopened,handicaps_saved,groups_published,scorekeeper_assigned,game_completed,game_cancelled}', '{organize,game_manage}', 140, 'Locking the field, handicaps, groups, scorekeepers, results.'),
('payments',     'Payment tracking',        'Organizer',    'organizer', null, '{entry_paid_marked,payout_marked}', '{}', 150, 'Marking entries paid and winnings paid out.'),
('guests',       'Guests',                  'Organizer',    'organizer', '2026-12-10', '{guest_added}', '{}', 160, 'Adding guests to a game.'),
('member_list',  'Member list & sign-up',   'Admin',        'admin',     '2026-12-10', '{golfers_invited,join_request_approved,join_request_declined}', '{admin_members}', 170, 'The member list, invites and join requests.'),
('course_editor','Course editor',           'Admin',        'admin',     '2026-12-09', '{course_published}', '{admin_courses,admin_course}', 180, 'Editing and publishing courses.'),
('club_settings','Club settings',           'Admin',        'admin',     null, '{club_settings_published}', '{admin_club}', 190, 'Game days, formats and fees.'),
('golfer_admin', 'Golfer admin',            'Admin',        'admin',     null, '{}', '{admin_golfer}', 200, 'One golfer''s admin page.'),
('platform',     'Platform admin',          'Platform',     'platform',  '2026-12-09', '{club_created}', '{platform}', 210, 'Clubs, money mode, enquiries.');

-- ------------------------------------------------------------------ the store
create table analytics.events (
  event_id uuid primary key,
  event_name text not null,
  event_version int not null default 1,
  event_ts timestamptz not null,                 -- when it happened (kept as sent, even after offline sync)
  received_ts timestamptz not null default now(),
  user_key uuid,                                 -- who did it (pseudonymous); null for automatic/system work
  anonymous_id text,                             -- before sign-in
  session_id text,
  club_id uuid,
  game_id uuid,
  workflow_id text,
  user_role text,                                -- role at the time (admin, member, guest, platform_owner, none, system)
  feature_key text,
  screen_name text,
  previous_screen text,
  app_version text,
  platform text,
  os text,
  browser text,
  device_category text,
  connection_state text,
  environment text,
  source text not null check (source in ('client', 'server', 'system', 'historical')),
  props jsonb not null default '{}',
  experiment_id text,
  experiment_variant text,
  is_demo boolean not null default false         -- the demo club or the shared demo golfer: never in reports
);
create index on analytics.events (event_ts);
create index on analytics.events (received_ts);
create index on analytics.events (event_name, event_ts);
create index on analytics.events (user_key, event_ts);
create index on analytics.events (club_id, event_ts);
create index on analytics.events (game_id) where game_id is not null;
create index on analytics.events (session_id) where session_id is not null;

create table analytics.rejected_events (
  id bigserial primary key,
  received_ts timestamptz not null default now(),
  reason text not null,
  event_name text,
  user_key uuid,
  detail text
);
create index on analytics.rejected_events (received_ts);

-- delivery counts by day (accepted / duplicate / rejected), for Data Quality
create table analytics.ingest_stats (
  day date not null,
  accepted int not null default 0,
  duplicates int not null default 0,
  rejected int not null default 0,
  late int not null default 0,      -- arrived more than an hour after it happened (offline sync)
  primary key (day)
);
create table analytics.rate_limits (minute timestamptz not null, who text not null, n int not null, primary key (minute, who));

-- who looked at a named golfer in the User Explorer
create table analytics.access_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  viewer uuid not null,
  user_key uuid,
  action text not null
);

-- ------------------------------------------------------------------ database emitter
-- Records a business event when the database change really happens. Never raises.
create or replace function analytics.emit(
  p_name text, p_key text, p_club uuid, p_subject uuid default null, p_game uuid default null,
  p_props jsonb default '{}', p_ts timestamptz default null, p_source text default 'server', p_actor uuid default null,
  p_feature text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid; v_demo boolean;
begin
  begin
    v_actor := coalesce(p_actor, (select auth.uid()));
    v_demo := coalesce((select is_demo from public.clubs where id = p_club), false)
              or coalesce(v_actor = (select user_id from private.demo_meta), false)
              or coalesce(p_subject = (select user_id from private.demo_meta), false);
    insert into analytics.events (event_id, event_name, event_ts, user_key, club_id, game_id, user_role, feature_key,
                                  environment, source, props, is_demo)
    values (analytics.eid(p_name || ':' || p_key), p_name, coalesce(p_ts, now()), analytics.key_of(v_actor), p_club, p_game,
            analytics.role_of(v_actor, p_club),
            coalesce(p_feature, (select feature_key from analytics.event_registry where name = p_name)),
            (select environment from analytics.settings),
            case when p_source = 'server' and v_actor is null then 'system' else p_source end,
            coalesce(p_props, '{}') || case when p_subject is null then '{}'::jsonb else jsonb_build_object('subject_key', analytics.key_of(p_subject)) end,
            v_demo)
    on conflict (event_id) do nothing;
  exception when others then
    begin
      insert into analytics.rejected_events (reason, event_name, detail) values ('database emitter failed', p_name, left(sqlerrm, 200));
    exception when others then null;
    end;
  end;
end $$;

-- ------------------------------------------------------------------ triggers on the app's tables
create or replace function analytics.t_profiles() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.is_guest then
      perform analytics.emit('guest_added', 'guest:' || new.id, new.guest_club_id, new.id, null, '{}', new.created_at, 'server', new.guest_of);
    else
      perform analytics.emit('account_created', 'acct:' || new.id, null, new.id, null, '{}', new.created_at, 'server', new.id);
    end if;
  elsif old.profile_completed_at is null and new.profile_completed_at is not null then
    perform analytics.emit('profile_completed', 'pc:' || new.id, null, new.id, null, '{}', new.profile_completed_at, 'server', new.id);
  end if;
  return null;
end $$;
create trigger zz_analytics after insert or update of profile_completed_at on public.profiles for each row execute function analytics.t_profiles();

create or replace function analytics.t_club_members() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.emit('club_joined', 'cj:' || new.club_id || ':' || new.user_id, new.club_id, new.user_id, null, jsonb_build_object('role', new.role), new.joined_at, 'server', coalesce((select auth.uid()), new.user_id));
  return null;
end $$;
create trigger zz_analytics after insert on public.club_members for each row execute function analytics.t_club_members();

create or replace function analytics.t_join_requests() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform analytics.emit('club_join_requested', 'jr:' || new.id, new.club_id, new.user_id, null, '{}', new.created_at, 'server', new.user_id);
  elsif old.status = 'pending' and new.status in ('approved', 'declined') then
    perform analytics.emit('join_request_' || new.status, 'jrd:' || new.id, new.club_id, new.user_id, null, '{}', coalesce(new.decided_at, now()), 'server', new.decided_by);
  end if;
  return null;
end $$;
create trigger zz_analytics after insert or update of status on public.join_requests for each row execute function analytics.t_join_requests();

create or replace function analytics.t_registrations() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'registered' and (tg_op = 'INSERT' or old.status is distinct from 'registered') then
    perform analytics.emit('game_registration_completed', 'reg:' || new.id || ':' || extract(epoch from new.registered_at)::bigint, new.club_id, new.user_id, new.game_id,
      jsonb_build_object('by_organizer', new.added_by is not null and new.added_by <> new.user_id), new.registered_at, 'server', coalesce(new.added_by, new.user_id));
  elsif tg_op = 'UPDATE' and new.status = 'withdrawn' and old.status = 'registered' then
    perform analytics.emit('game_registration_cancelled', 'wd:' || new.id || ':' || extract(epoch from coalesce(new.withdrawn_at, now()))::bigint, new.club_id, new.user_id, new.game_id,
      '{}', coalesce(new.withdrawn_at, now()));
  end if;
  return null;
end $$;
create trigger zz_analytics after insert or update of status on public.registrations for each row execute function analytics.t_registrations();

create or replace function analytics.t_games() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_n text; v_key text;
begin
  if tg_op = 'INSERT' then
    perform analytics.emit('game_created', 'gc:' || new.id, new.club_id, null, new.id, jsonb_build_object('format', new.format, 'game_date', new.game_date), new.created_at);
    return null;
  end if;
  if new.state is not distinct from old.state then return null; end if;
  v_n := case new.state::text
           when 'registration_closed' then case when old.state = 'registration_open' then 'game_locked' end
           when 'registration_open' then 'game_reopened'
           when 'groups_published' then 'groups_published'
           when 'in_progress' then 'game_started'
           when 'finalized' then 'game_completed'
           when 'cancelled' then 'game_cancelled' end;
  if v_n is null then return null; end if;
  -- outcomes happen once per game; the steps before them can repeat (reopen, lock again)
  v_key := case when v_n in ('game_started', 'game_completed', 'game_cancelled') then v_n || ':' || new.id
                else v_n || ':' || new.id || ':' || extract(epoch from now())::bigint end;
  perform analytics.emit(v_n, v_key, new.club_id, null, new.id,
    jsonb_build_object('format', new.format,
      'participants', (select count(*) from public.participants p where p.game_id = new.id and p.status = 'active')),
    case when v_n = 'game_completed' then coalesce(new.finalized_at, now()) else now() end);
  return null;
end $$;
create trigger zz_analytics after insert or update of state on public.games for each row execute function analytics.t_games();

create or replace function analytics.t_handicaps() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.emit('handicaps_saved', 'hs:' || new.game_id || ':' || date_trunc('minute', coalesce(new.confirmed_at, now())), new.club_id, null, new.game_id, '{}',
    coalesce(new.confirmed_at, now()), 'server', coalesce((select auth.uid()), new.confirmed_by));
  return null;
end $$;
create trigger zz_analytics after insert on public.handicap_snapshots for each row execute function analytics.t_handicaps();

create or replace function analytics.t_scorekeepers() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.emit('scorekeeper_assigned', 'sk:' || new.id, new.club_id, new.user_id,
    (select game_id from public.groups where id = new.group_id), '{}', new.started_at);
  return null;
end $$;
create trigger zz_analytics after insert on public.scorekeeper_assignments for each row execute function analytics.t_scorekeepers();

create or replace function analytics.t_scorecards() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.status = 'in_progress' and new.status = 'submitted' then
    perform analytics.emit('scorecard_submitted', 'sub:' || new.id, new.club_id, new.user_id, new.game_id,
      jsonb_build_object('self', new.submitted_by = new.user_id), coalesce(new.submitted_at, now()), 'server', new.submitted_by);
  end if;
  if old.signed_at is null and new.signed_at is not null then
    perform analytics.emit('scorecard_signed', 'sig:' || new.id, new.club_id, new.user_id, new.game_id,
      jsonb_build_object('self', new.signed_by = new.user_id), new.signed_at, 'server', new.signed_by);
  end if;
  return null;
end $$;
create trigger zz_analytics after update of status, signed_at on public.scorecards for each row execute function analytics.t_scorecards();

create or replace function analytics.t_score_mutations() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c record;
begin
  select game_id, user_id into c from public.scorecards where id = new.scorecard_id;
  if new.result = 'applied' then
    perform analytics.emit('score_submission_succeeded', 'sm:' || new.mutation_id, new.club_id, c.user_id, c.game_id,
      jsonb_build_object('hole', new.hole_number), new.created_at);
  else
    perform analytics.emit('score_submission_failed', 'sm:' || new.mutation_id, new.club_id, c.user_id, c.game_id,
      jsonb_build_object('hole', new.hole_number, 'reason', new.result), new.created_at);
  end if;
  return null;
end $$;
create trigger zz_analytics after insert on public.score_mutations for each row execute function analytics.t_score_mutations();

create or replace function analytics.t_hole_scores() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.gross is not null and new.gross is distinct from old.gross then
    perform analytics.emit('score_corrected', 'corr:' || new.scorecard_id || ':' || new.hole_number || ':' || new.version, new.club_id,
      (select user_id from public.scorecards where id = new.scorecard_id), (select game_id from public.scorecards where id = new.scorecard_id),
      jsonb_build_object('hole', new.hole_number), coalesce(new.updated_at, now()), 'server', coalesce((select auth.uid()), new.updated_by));
  end if;
  return null;
end $$;
create trigger zz_analytics after update of gross on public.hole_scores for each row execute function analytics.t_hole_scores();

create or replace function analytics.t_bets() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_team boolean := new.proposer_partner_id is not null; v_feature text; v_props jsonb;
begin
  v_feature := case when v_team then 'team_bets' else 'bets' end;
  v_props := jsonb_build_object('kind', new.kind, 'format', coalesce(new.format, 'nassau'), 'team', v_team, 'participants', case when v_team then 4 else 2 end);
  if tg_op = 'INSERT' then
    perform analytics.emit('bet_created', 'bet:' || new.id, new.club_id, null, new.game_id, v_props, new.created_at, 'server', new.proposer_id, v_feature);
  else
    if new.counters > coalesce(old.counters, 0) then
      perform analytics.emit('bet_countered', 'bk:' || new.id || ':' || new.counters, new.club_id, null, new.game_id, v_props, now(), 'server', null, v_feature);
    end if;
    if new.status is distinct from old.status then
      if new.status = 'accepted' then
        perform analytics.emit('bet_accepted', 'ba:' || new.id, new.club_id, null, new.game_id,
          v_props || jsonb_build_object('seconds_to_accept', extract(epoch from coalesce(new.accepted_at, now()) - new.created_at)::int),
          coalesce(new.accepted_at, now()), 'server', null, v_feature);
      elsif new.status in ('declined', 'cancelled') then
        perform analytics.emit('bet_' || new.status, 'b' || left(new.status::text, 1) || ':' || new.id, new.club_id, null, new.game_id, v_props, now(), 'server', null, v_feature);
      end if;
    end if;
  end if;
  return null;
end $$;
create trigger zz_analytics after insert or update of status, counters on public.bets for each row execute function analytics.t_bets();

create or replace function analytics.t_bet_results() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.emit('bet_settled', 'bs:' || new.bet_id, new.club_id, null, (select game_id from public.bets where id = new.bet_id), '{}', new.recorded_at, 'server', new.recorded_by);
  return null;
end $$;
create trigger zz_analytics after insert on public.bet_results for each row execute function analytics.t_bet_results();

create or replace function analytics.t_exchange() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform analytics.emit('exchange_offer_created', 'xo:' || new.id, new.club_id, null, new.game_id, jsonb_build_object('market', new.market), new.created_at, 'server', new.creator_id);
  else
    if old.accepted_at is null and new.accepted_at is not null then
      perform analytics.emit('exchange_offer_accepted', 'xa:' || new.id, new.club_id, null, new.game_id,
        jsonb_build_object('market', new.market, 'seconds_to_accept', extract(epoch from new.accepted_at - new.created_at)::int), new.accepted_at, 'server', new.taker_id);
    end if;
    if old.settled_at is null and new.settled_at is not null then
      perform analytics.emit('exchange_offer_settled', 'xs:' || new.id, new.club_id, null, new.game_id, jsonb_build_object('market', new.market), new.settled_at);
    end if;
  end if;
  return null;
end $$;
create trigger zz_analytics after insert or update of accepted_at, settled_at on public.exchange_offers for each row execute function analytics.t_exchange();

create or replace function analytics.t_payment_marks() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.entry_paid_at is not null and (tg_op = 'INSERT' or old.entry_paid_at is null) then
    perform analytics.emit('entry_paid_marked', 'ep:' || new.game_id || ':' || new.user_id, new.club_id, new.user_id, new.game_id, '{}', new.entry_paid_at, 'server', new.entry_paid_by);
  end if;
  if new.paid_out_at is not null and (tg_op = 'INSERT' or old.paid_out_at is null) then
    perform analytics.emit('payout_marked', 'po:' || new.game_id || ':' || new.user_id, new.club_id, new.user_id, new.game_id, '{}', new.paid_out_at, 'server', new.paid_out_by);
  end if;
  return null;
end $$;
create trigger zz_analytics after insert or update on public.payment_marks for each row execute function analytics.t_payment_marks();

create or replace function analytics.t_push() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.emit('notification_permission_updated', 'push:' || new.id, null, new.user_id, null, jsonb_build_object('granted', true), new.created_at, 'server', new.user_id);
  return null;
end $$;
create trigger zz_analytics after insert on public.push_subscriptions for each row execute function analytics.t_push();

create or replace function analytics.t_invites() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.emit('golfers_invited', 'inv:' || new.id, new.club_id, null, null, jsonb_build_object('role', new.role), new.created_at, 'server', new.invited_by);
  return null;
end $$;
create trigger zz_analytics after insert on public.club_invites for each row execute function analytics.t_invites();

create or replace function analytics.t_config() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'published' and old.status is distinct from 'published' then
    perform analytics.emit('club_settings_published', 'cfg:' || new.id, new.club_id, null, null, jsonb_build_object('version', new.version), coalesce(new.published_at, now()), 'server', new.published_by);
  end if;
  return null;
end $$;
create trigger zz_analytics after update of status on public.club_config_versions for each row execute function analytics.t_config();

create or replace function analytics.t_course_versions() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.is_current and not coalesce(old.is_current, false) then
    perform analytics.emit('course_published', 'cv:' || new.id, new.club_id, null, null, jsonb_build_object('version', new.version), coalesce(new.published_at, now()));
  end if;
  return null;
end $$;
create trigger zz_analytics after update of is_current on public.course_versions for each row execute function analytics.t_course_versions();

create or replace function analytics.t_clubs() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.emit('club_created', 'club:' || new.id, new.id, null, null, '{}', new.created_at);
  return null;
end $$;
create trigger zz_analytics after insert on public.clubs for each row execute function analytics.t_clubs();

-- ------------------------------------------------------------------ collection from the app
-- Batches of up to 50 events. The caller's identity comes from their sign-in, never from the batch.
-- p_ctx carries what the server worked out (environment, app version, platform, browser, device) plus the
-- app's own session id, anonymous id, connection state and current club.
create or replace function public.analytics_ingest(p_events jsonb, p_ctx jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_key uuid := analytics.key_of(v_uid);
  v_who text := coalesce(v_uid::text, left(p_ctx ->> 'anonymous_id', 64), 'anonymous');
  v_club uuid;
  v_n int := 0; v_ok int := 0; v_dup int := 0; v_bad int := 0; v_late int := 0;
  v_minute timestamptz := date_trunc('minute', now());
  v_count int;
  e jsonb; r analytics.event_registry; v_ts timestamptz; v_id uuid; v_props jsonb; v_screen text; v_feature text; v_ins int;
  v_demo boolean;
begin
  if jsonb_typeof(p_events) <> 'array' then return jsonb_build_object('error', 'events must be a list'); end if;
  if jsonb_array_length(p_events) > 50 or length(p_events::text) > 100000 then
    insert into analytics.rejected_events (reason, user_key, detail) values ('batch too large', v_key, jsonb_array_length(p_events)::text);
    return jsonb_build_object('error', 'batch too large');
  end if;
  -- at most 600 events a minute from one golfer or browser
  insert into analytics.rate_limits (minute, who, n) values (v_minute, v_who, jsonb_array_length(p_events))
  on conflict (minute, who) do update set n = analytics.rate_limits.n + excluded.n returning n into v_count;
  if v_count > 600 then
    insert into analytics.rejected_events (reason, user_key) values ('rate limited', v_key);
    return jsonb_build_object('error', 'rate limited');
  end if;

  -- the club the app says it's showing: only kept if the golfer belongs to it (or nobody is signed in yet)
  begin v_club := (p_ctx ->> 'club_id')::uuid; exception when others then v_club := null; end;
  if v_club is not null and v_uid is not null and not exists (select 1 from public.club_members where club_id = v_club and user_id = v_uid) then
    v_club := null;
  end if;
  if v_club is not null and not exists (select 1 from public.clubs where id = v_club) then v_club := null; end if;
  v_demo := coalesce((select is_demo from public.clubs where id = v_club), false)
            or coalesce(v_uid = (select user_id from private.demo_meta), false);

  for e in select * from jsonb_array_elements(p_events) loop
    v_n := v_n + 1;
    select * into r from analytics.event_registry where name = e ->> 'event_name';
    if not found or r.source <> 'client' then
      v_bad := v_bad + 1;
      insert into analytics.rejected_events (reason, event_name, user_key) values (case when not found then 'unknown event' else 'database-only event sent by app' end, left(e ->> 'event_name', 80), v_key);
      continue;
    end if;
    begin
      v_id := (e ->> 'event_id')::uuid;
      v_ts := (e ->> 'event_ts')::timestamptz;
    exception when others then
      v_bad := v_bad + 1;
      insert into analytics.rejected_events (reason, event_name, user_key) values ('bad id or time', r.name, v_key);
      continue;
    end;
    if v_id is null or v_ts is null or v_ts > now() + interval '10 minutes' or v_ts < now() - interval '14 days' then
      v_bad := v_bad + 1;
      insert into analytics.rejected_events (reason, event_name, user_key, detail) values ('time out of range', r.name, v_key, v_ts::text);
      continue;
    end if;
    -- properties: a flat object of short plain values; anything that looks personal or secret is dropped
    v_props := coalesce((select jsonb_object_agg(k, v) from jsonb_each(case when jsonb_typeof(e -> 'props') = 'object' then e -> 'props' else '{}' end) x(k, v)
                where jsonb_typeof(v) in ('string', 'number', 'boolean')
                  and length(v::text) <= 200
                  and k !~* '(password|token|secret|auth|cookie|email|phone|name|address|venmo|ghin|card)'), '{}');
    if exists (select 1 from unnest(r.required_props) p where not v_props ? p) then
      v_bad := v_bad + 1;
      insert into analytics.rejected_events (reason, event_name, user_key, detail) values ('missing required property', r.name, v_key, array_to_string(r.required_props, ','));
      continue;
    end if;
    v_screen := left(e ->> 'screen_name', 60);
    v_feature := coalesce(r.feature_key,
                   case when r.name = 'screen_viewed' then (select key from analytics.features where v_screen = any (view_screens) order by sort limit 1) end,
                   case when r.name = 'feature_used' then (select key from analytics.features where key = v_props ->> 'feature') end);
    insert into analytics.events (event_id, event_name, event_version, event_ts, user_key, anonymous_id, session_id, club_id, game_id, workflow_id,
      user_role, feature_key, screen_name, previous_screen, app_version, platform, os, browser, device_category, connection_state, environment,
      source, props, experiment_id, experiment_variant, is_demo)
    values (v_id, r.name, coalesce((e ->> 'event_version')::int, 1), v_ts, v_key,
      case when v_uid is null then left(p_ctx ->> 'anonymous_id', 64) end, left(p_ctx ->> 'session_id', 64), v_club,
      case when (e ->> 'game_id') ~ '^[0-9a-f-]{36}$' then (e ->> 'game_id')::uuid end, left(e ->> 'workflow_id', 64),
      analytics.role_of(v_uid, v_club), v_feature, v_screen, left(e ->> 'previous_screen', 60),
      left(p_ctx ->> 'app_version', 40), left(p_ctx ->> 'platform', 20), left(p_ctx ->> 'os', 20), left(p_ctx ->> 'browser', 20),
      left(p_ctx ->> 'device_category', 20), left(e ->> 'connection_state', 20), left(p_ctx ->> 'environment', 20),
      'client', v_props, left(e ->> 'experiment_id', 60), left(e ->> 'experiment_variant', 60), v_demo)
    on conflict (event_id) do nothing;
    get diagnostics v_ins = row_count;
    if v_ins = 0 then v_dup := v_dup + 1; else v_ok := v_ok + 1; if v_ts < now() - interval '1 hour' then v_late := v_late + 1; end if; end if;
  end loop;

  insert into analytics.ingest_stats (day, accepted, duplicates, rejected, late) values (current_date, v_ok, v_dup, v_bad, v_late)
  on conflict (day) do update set accepted = analytics.ingest_stats.accepted + v_ok, duplicates = analytics.ingest_stats.duplicates + v_dup,
    rejected = analytics.ingest_stats.rejected + v_bad, late = analytics.ingest_stats.late + v_late;
  return jsonb_build_object('accepted', v_ok, 'duplicates', v_dup, 'rejected', v_bad);
end $$;

-- ------------------------------------------------------------------ history
-- Rebuilds business events from existing records, with the same event ids the triggers use, so it can be run any
-- number of times and never duplicates. It never invents screen views, sessions, taps or time spent.
create or replace function public.analytics_backfill() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_before bigint; v_after bigint; x record;
begin
  if not (analytics.can_view() or session_user = 'postgres') then raise exception 'Only the platform owner can do this'; end if;
  select count(*) into v_before from analytics.events;
  for x in select * from public.profiles loop
    if x.is_guest then
      perform analytics.emit('guest_added', 'guest:' || x.id, x.guest_club_id, x.id, null, '{}', x.created_at, 'historical', x.guest_of);
    else
      perform analytics.emit('account_created', 'acct:' || x.id, null, x.id, null, '{}', x.created_at, 'historical', x.id);
      if x.profile_completed_at is not null then
        perform analytics.emit('profile_completed', 'pc:' || x.id, null, x.id, null, '{}', x.profile_completed_at, 'historical', x.id);
      end if;
    end if;
  end loop;
  for x in select * from public.club_members loop
    perform analytics.emit('club_joined', 'cj:' || x.club_id || ':' || x.user_id, x.club_id, x.user_id, null, jsonb_build_object('role', x.role), x.joined_at, 'historical', x.user_id);
  end loop;
  for x in select * from public.join_requests loop
    perform analytics.emit('club_join_requested', 'jr:' || x.id, x.club_id, x.user_id, null, '{}', x.created_at, 'historical', x.user_id);
    if x.status in ('approved', 'declined') then
      perform analytics.emit('join_request_' || x.status, 'jrd:' || x.id, x.club_id, x.user_id, null, '{}', coalesce(x.decided_at, x.created_at), 'historical', x.decided_by);
    end if;
  end loop;
  for x in select * from public.registrations loop
    perform analytics.emit('game_registration_completed', 'reg:' || x.id || ':' || extract(epoch from x.registered_at)::bigint, x.club_id, x.user_id, x.game_id,
      jsonb_build_object('by_organizer', x.added_by is not null and x.added_by <> x.user_id), x.registered_at, 'historical', coalesce(x.added_by, x.user_id));
    if x.status = 'withdrawn' and x.withdrawn_at is not null then
      perform analytics.emit('game_registration_cancelled', 'wd:' || x.id || ':' || extract(epoch from x.withdrawn_at)::bigint, x.club_id, x.user_id, x.game_id, '{}', x.withdrawn_at, 'historical');
    end if;
  end loop;
  for x in select g.*, (select count(*) from public.participants p where p.game_id = g.id and p.status = 'active') n from public.games g loop
    perform analytics.emit('game_created', 'gc:' || x.id, x.club_id, null, x.id, jsonb_build_object('format', x.format, 'game_date', x.game_date), x.created_at, 'historical');
    if x.state = 'finalized' then
      perform analytics.emit('game_completed', 'game_completed:' || x.id, x.club_id, null, x.id, jsonb_build_object('format', x.format, 'participants', x.n),
        coalesce(x.finalized_at, x.updated_at), 'historical');
    elsif x.state = 'cancelled' then
      perform analytics.emit('game_cancelled', 'game_cancelled:' || x.id, x.club_id, null, x.id, jsonb_build_object('format', x.format), x.updated_at, 'historical');
    end if;
    if x.state not in ('registration_open', 'registration_closed', 'groups_published', 'cancelled')
       and exists (select 1 from public.score_mutations m join public.scorecards s on s.id = m.scorecard_id where s.game_id = x.id) then
      perform analytics.emit('game_started', 'game_started:' || x.id, x.club_id, null, x.id, jsonb_build_object('format', x.format),
        (select min(m.created_at) from public.score_mutations m join public.scorecards s on s.id = m.scorecard_id where s.game_id = x.id), 'historical');
    end if;
  end loop;
  for x in select game_id, club_id, date_trunc('minute', confirmed_at) m, min(confirmed_by::text)::uuid by_user from public.handicap_snapshots where confirmed_at is not null group by 1, 2, 3 loop
    perform analytics.emit('handicaps_saved', 'hs:' || x.game_id || ':' || x.m, x.club_id, null, x.game_id, '{}', x.m, 'historical', x.by_user);
  end loop;
  for x in select a.*, g.game_id from public.scorekeeper_assignments a join public.groups g on g.id = a.group_id loop
    perform analytics.emit('scorekeeper_assigned', 'sk:' || x.id, x.club_id, x.user_id, x.game_id, '{}', x.started_at, 'historical');
  end loop;
  for x in select * from public.scorecards loop
    if x.status = 'submitted' and x.submitted_at is not null then
      perform analytics.emit('scorecard_submitted', 'sub:' || x.id, x.club_id, x.user_id, x.game_id, jsonb_build_object('self', x.submitted_by = x.user_id), x.submitted_at, 'historical', x.submitted_by);
    end if;
    if x.signed_at is not null then
      perform analytics.emit('scorecard_signed', 'sig:' || x.id, x.club_id, x.user_id, x.game_id, jsonb_build_object('self', x.signed_by = x.user_id), x.signed_at, 'historical', x.signed_by);
    end if;
  end loop;
  for x in select m.*, s.game_id, s.user_id from public.score_mutations m join public.scorecards s on s.id = m.scorecard_id loop
    perform analytics.emit(case when x.result = 'applied' then 'score_submission_succeeded' else 'score_submission_failed' end, 'sm:' || x.mutation_id,
      x.club_id, x.user_id, x.game_id, jsonb_build_object('hole', x.hole_number) || case when x.result = 'applied' then '{}'::jsonb else jsonb_build_object('reason', x.result) end,
      x.created_at, 'historical',
      (select h.updated_by from public.hole_scores h where h.scorecard_id = x.scorecard_id and h.hole_number = x.hole_number and h.last_mutation_id = x.mutation_id));
  end loop;
  for x in select * from public.bets loop
    perform analytics.emit('bet_created', 'bet:' || x.id, x.club_id, null, x.game_id,
      jsonb_build_object('kind', x.kind, 'format', coalesce(x.format, 'nassau'), 'team', x.proposer_partner_id is not null, 'participants', case when x.proposer_partner_id is not null then 4 else 2 end),
      x.created_at, 'historical', x.proposer_id, case when x.proposer_partner_id is not null then 'team_bets' else 'bets' end);
    if x.status = 'accepted' and x.accepted_at is not null then
      perform analytics.emit('bet_accepted', 'ba:' || x.id, x.club_id, null, x.game_id,
        jsonb_build_object('kind', x.kind, 'format', coalesce(x.format, 'nassau'), 'team', x.proposer_partner_id is not null,
          'seconds_to_accept', extract(epoch from x.accepted_at - x.created_at)::int),
        x.accepted_at, 'historical', x.opponent_id, case when x.proposer_partner_id is not null then 'team_bets' else 'bets' end);
    elsif x.status in ('declined', 'cancelled') then
      perform analytics.emit('bet_' || x.status, 'b' || left(x.status::text, 1) || ':' || x.id, x.club_id, null, x.game_id, jsonb_build_object('kind', x.kind, 'team', x.proposer_partner_id is not null),
        x.updated_at, 'historical', null, case when x.proposer_partner_id is not null then 'team_bets' else 'bets' end);
    end if;
  end loop;
  for x in select distinct on (bet_id) * from public.bet_results order by bet_id, recorded_at loop
    perform analytics.emit('bet_settled', 'bs:' || x.bet_id, x.club_id, null, (select game_id from public.bets where id = x.bet_id), '{}', x.recorded_at, 'historical', x.recorded_by);
  end loop;
  for x in select * from public.exchange_offers loop
    perform analytics.emit('exchange_offer_created', 'xo:' || x.id, x.club_id, null, x.game_id, jsonb_build_object('market', x.market), x.created_at, 'historical', x.creator_id);
    if x.accepted_at is not null then
      perform analytics.emit('exchange_offer_accepted', 'xa:' || x.id, x.club_id, null, x.game_id,
        jsonb_build_object('market', x.market, 'seconds_to_accept', extract(epoch from x.accepted_at - x.created_at)::int), x.accepted_at, 'historical', x.taker_id);
    end if;
    if x.settled_at is not null then
      perform analytics.emit('exchange_offer_settled', 'xs:' || x.id, x.club_id, null, x.game_id, jsonb_build_object('market', x.market), x.settled_at, 'historical');
    end if;
  end loop;
  for x in select * from public.payment_marks loop
    if x.entry_paid_at is not null then
      perform analytics.emit('entry_paid_marked', 'ep:' || x.game_id || ':' || x.user_id, x.club_id, x.user_id, x.game_id, '{}', x.entry_paid_at, 'historical', x.entry_paid_by);
    end if;
    if x.paid_out_at is not null then
      perform analytics.emit('payout_marked', 'po:' || x.game_id || ':' || x.user_id, x.club_id, x.user_id, x.game_id, '{}', x.paid_out_at, 'historical', x.paid_out_by);
    end if;
  end loop;
  for x in select * from public.push_subscriptions loop
    perform analytics.emit('notification_permission_updated', 'push:' || x.id, null, x.user_id, null, jsonb_build_object('granted', true), x.created_at, 'historical', x.user_id);
  end loop;
  for x in select * from public.club_invites loop
    perform analytics.emit('golfers_invited', 'inv:' || x.id, x.club_id, null, null, jsonb_build_object('role', x.role), x.created_at, 'historical', x.invited_by);
  end loop;
  for x in select * from public.club_config_versions where status in ('published', 'archived') and published_at is not null loop
    perform analytics.emit('club_settings_published', 'cfg:' || x.id, x.club_id, null, null, jsonb_build_object('version', x.version), x.published_at, 'historical', x.published_by);
  end loop;
  for x in select * from public.course_versions where published_at is not null loop
    perform analytics.emit('course_published', 'cv:' || x.id, x.club_id, null, null, jsonb_build_object('version', x.version), x.published_at, 'historical');
  end loop;
  for x in select * from public.clubs loop
    perform analytics.emit('club_created', 'club:' || x.id, x.id, null, null, '{}', x.created_at, 'historical');
  end loop;
  update analytics.settings set backfilled_at = now() where only_row;
  select count(*) into v_after from analytics.events;
  return jsonb_build_object('added', v_after - v_before, 'total', v_after);
end $$;

-- ------------------------------------------------------------------ housekeeping
create or replace function analytics.purge() returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  delete from analytics.events where event_ts < now() - make_interval(days => (select retention_days from analytics.settings));
  get diagnostics n = row_count;
  delete from analytics.rejected_events where received_ts < now() - interval '90 days';
  delete from analytics.rate_limits where minute < now() - interval '1 hour';
  return n;
end $$;

-- forget a golfer completely (privacy request): drops their key, so no event can be tied back to them
create or replace function public.analytics_forget_user(p_user uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare k uuid; n int;
begin
  if not (analytics.can_view() or session_user = 'postgres') then raise exception 'Only the platform owner can do this'; end if;
  select user_key into k from analytics.user_keys where user_id = p_user;
  if k is null then return 0; end if;
  delete from analytics.events where user_key = k or props ->> 'subject_key' = k::text;
  get diagnostics n = row_count;
  -- summaries are built later (reporting migration); clear them too when they exist
  if to_regclass('analytics.daily_user') is not null then
    execute 'delete from analytics.daily_user where user_key = $1' using k;
    execute 'delete from analytics.daily_feature where user_key = $1' using k;
    execute 'delete from analytics.sessions where user_key = $1' using k;
  end if;
  delete from analytics.internal_users where user_key = k;
  delete from analytics.user_keys where user_id = p_user;
  return n;
end $$;

revoke all on all functions in schema analytics from public, anon, authenticated;
revoke all on function public.analytics_backfill(), public.analytics_forget_user(uuid) from public, anon;
grant execute on function public.analytics_backfill(), public.analytics_forget_user(uuid) to authenticated;
revoke all on function public.analytics_ingest(jsonb, jsonb) from public;
grant execute on function public.analytics_ingest(jsonb, jsonb) to anon, authenticated;
