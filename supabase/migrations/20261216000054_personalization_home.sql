-- Adaptive homepage (Phase 1): rollout switches, the homepage components, decision configuration v1, and the
-- functions the app uses to read state, log decisions and save a golfer's own choices. Plus the owner's dashboard.
--
-- Still off everywhere after this migration: personalization.settings.app_enabled stays false and no club or golfer
-- is in the rollout. The platform owner turns it on (for themselves first) from Analytics → Personalization.
--
-- Universal: rollout, preferences, decision log, configuration and the dashboard know nothing about golf.
-- Member Game's choices: the registry rows below (which homepage cards exist and their defaults).
--
-- Boundary: these functions write only to the personalization schema, audit_log and analytics events. They never touch
-- games, scores, handicaps, bets, payouts, memberships or roles, and nothing here grants a permission.
--
-- Rollback: drop function public.personalization_state(uuid, text), public.personalization_log_decision(uuid, jsonb),
--   public.personalization_save(uuid, text, text, jsonb), public.personalization_reset(uuid),
--   public.personalization_admin(jsonb), public.analytics_personalization(date, date, uuid);
--   drop table personalization.club_rollout; delete from personalization.registry; delete from personalization.config_versions;
--   delete from analytics.features where key = 'personalization';

-- ------------------------------------------------------------------ club rollout
create table personalization.club_rollout (
  club_id uuid primary key references public.clubs (id) on delete cascade,
  enabled boolean not null default false,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table personalization.club_rollout enable row level security;
alter table personalization.club_rollout force row level security;
do $$ begin execute format('create policy owner_all on personalization.club_rollout for all to %I using (true) with check (true)', current_user); end $$;
revoke all on personalization.club_rollout from public, anon, authenticated;

-- which component looks like a small tile (two to a row) rather than a full-width card
alter table personalization.registry add column kind text not null default 'card' check (kind in ('card', 'tile'));
-- shown only when personalization is on (new cards); the standard homepage stays exactly as it was
alter table personalization.registry add column personalized_only boolean not null default false;

-- ------------------------------------------------------------------ Member Game homepage components
-- default_priority reproduces today's homepage order exactly; mandatory ones are obligations and always come first.
insert into personalization.registry (feature_key, display, component, route, kind, required_permission, club_feature,
  eligible_contexts, default_priority, mandatory, pinnable, dismissible, reorderable, wagering, personalized_only, measure_events) values
('complete_profile', 'Add your name and Handicap Index', 'CompleteProfile', '/profile', 'card', 'member', null, '{profile_incomplete}', 100, true, false, false, false, false, false, '{profile_completed}'),
('bet_offer',        'Bet offers waiting for your answer', 'BetOffers', '/bets', 'card', 'member', 'bets', '{bet_offer_waiting}', 98, true, false, false, false, true, false, '{bet_accepted,bet_declined,bet_countered}'),
('sign_card',        'Sign your scorecard', 'SignCard', null, 'card', 'member', null, '{card_to_sign}', 96, true, false, false, false, false, false, '{scorecard_signed}'),
('enter_scores',     'Enter scores for your group', 'EnterScores', null, 'card', 'scorekeeper', null, '{assigned_scorekeeper}', 94, true, false, false, false, false, true, '{score_submission_succeeded,scorecard_submitted}'),
('organizer_duty',   'Your organizer job for today', 'OrganizerDuty', null, 'card', 'organizer', null, '{organizer_responsibility}', 92, true, false, false, false, false, true, '{groups_published,game_completed}'),
('game_day_live',    'Game day is on', 'GameDayLive', '/live', 'card', 'member', null, '{active_round}', 80, false, true, false, true, false, false, '{}'),
('test_game',        'Test game', 'TestGame', null, 'card', 'member', null, '{test_game}', 75, false, false, false, true, false, false, '{}'),
('alerts_prompt',    'Turn on game alerts', 'AlertPrompt', null, 'card', 'member', null, '{}', 72, false, false, false, true, false, false, '{notification_permission_updated}'),
('next_game',        'Your next game', 'NextGame', '/games', 'card', 'member', null, '{}', 70, false, true, false, true, false, false, '{game_registration_completed}'),
('my_tee_time',      'Your group and tee time', 'MyTeeTime', null, 'card', 'member', null, '{groups_published}', 69, false, true, true, true, false, true, '{}'),
('manage_game',      'Manage games', 'ManageGame', '/organize', 'card', 'organizer', null, '{}', 66, false, true, true, true, false, true, '{groups_published,game_completed}'),
('my_upcoming',      'Games you''re signed up for', 'MyUpcoming', '/games', 'tile', 'member', null, '{}', 40, false, true, true, true, false, false, '{}'),
('bets_tile',        'Bets', 'BetsTile', '/bets', 'tile', 'member', 'bets', '{}', 38, false, true, true, true, true, false, '{bet_created}'),
('season_standings', 'Season standings', 'SeasonStandings', '/season', 'tile', 'member', 'season', '{}', 30, false, true, true, true, false, true, '{}'),
('my_stats',         'My Game', 'MyStats', '/my-game', 'tile', 'member', null, '{}', 28, false, true, true, true, false, true, '{}')
on conflict (feature_key) do nothing;

-- ------------------------------------------------------------------ decision configuration v1
-- Weights are the brief's hypotheses (they sum to 100). Behavioral ones stay at work but contribute nothing until
-- profiles exist (Phase 2): their inputs are zero. Discovery is off until there is usage history to discover from.
insert into personalization.config_versions (version, status, config, note, published_at) values
(1, 'published', jsonb_build_object(
  'weights', jsonb_build_object('context', 30, 'historical', 20, 'recent', 15, 'role', 15, 'predicted', 10, 'daytime', 5, 'discovery', 5),
  'score_bucket', 10,                 -- scores within the same 10 points keep their previous order (no jitter)
  'reuse_hours', 12,                  -- an unchanged situation keeps the last order for this long
  'hold_minutes', 3,                  -- and any order holds this long after it was shown (no jumping on screen)
  'decision_ttl_hours', 12,
  'closing_soon_hours', 24,
  'tee_time_soon_minutes', 120,
  'recent_result_days', 3,
  'wagering', 'obligations_or_pins_only'
), 'Phase 1: context, role and time of day; behavior at zero until profiles exist', now())
on conflict (version) do nothing;

-- ------------------------------------------------------------------ analytics feature
insert into analytics.features (key, name, category, eligibility, released_on, use_events, view_screens, sort, description) values
('personalization', 'Personalized homepage', 'Experience', 'member', null,
 '{personalization_feature_pinned,personalization_preference_updated,personalization_reset,personalization_disabled,personalization_recommendation_dismissed}',
 '{home_customize}', 300, 'A homepage ordered for each golfer, with pins, order, hide and an off switch.')
on conflict (key) do nothing;
update analytics.event_registry set feature_key = 'personalization' where name like 'personalization\_%';

-- ------------------------------------------------------------------ state: one call per homepage load
create or replace function public.personalization_state(p_club uuid, p_surface text default 'home') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_app boolean; v_club_on boolean; v_user_on boolean; v_pref personalization.user_preferences;
  v_reason text; v_enabled boolean;
begin
  if v_uid is null or not private.is_member(p_club) then
    return jsonb_build_object('enabled', false, 'reason', 'off');
  end if;
  select app_enabled into v_app from personalization.settings;
  select enabled into v_club_on from personalization.club_rollout where club_id = p_club;
  select enabled into v_user_on from personalization.user_rollout where user_id = v_uid;
  select * into v_pref from personalization.user_preferences where club_id = p_club and user_id = v_uid;
  v_reason := case
    when not coalesce(v_app, false) then 'off'
    when not (coalesce(v_club_on, false) or coalesce(v_user_on, false)) then 'club_off'
    when v_pref.enabled is false then 'user_off'
  end;
  v_enabled := v_reason is null;
  return jsonb_build_object(
    'enabled', v_enabled,
    'reason', v_reason,
    -- the golfer can see their own switch even when it's off for the club (the customize screen explains why)
    'available', coalesce(v_app, false) and (coalesce(v_club_on, false) or coalesce(v_user_on, false)),
    'prefs', jsonb_build_object('enabled', coalesce(v_pref.enabled, true), 'pinned', coalesce(to_jsonb(v_pref.pinned), '[]'),
                                'manual_order', coalesce(to_jsonb(v_pref.manual_order), '[]'), 'dismissed', coalesce(v_pref.dismissed, '{}'),
                                'updated_at', v_pref.updated_at),
    'config', (select jsonb_build_object('version', version, 'config', config) from personalization.config_versions where status = 'published'),
    'registry', (select coalesce(jsonb_agg(to_jsonb(r) - 'created_at' order by r.default_priority desc), '[]')
                   from personalization.registry r where r.active and p_surface = any (r.surfaces)),
    'last', case when v_enabled then (
       select jsonb_build_object('decision_id', d.decision_id, 'signature', d.context ->> 'signature', 'order', d.context -> 'order',
                                 'since', d.context ->> 'since', 'selected', d.selected,
                                 'config_version', d.config_version, 'created_at', d.created_at)
         from personalization.decisions d
        where d.club_id = p_club and d.user_id = v_uid and d.surface = p_surface and not d.simulated and d.expires_at > now()
        order by d.created_at desc limit 1) end
  );
end $$;

-- ------------------------------------------------------------------ log a decision (called after the page is sent)
create or replace function public.personalization_log_decision(p_club uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_id uuid; v_ttl int; v_keep int; v_cfg int; v_lat int; v_reused boolean;
begin
  if v_uid is null or not private.is_member(p_club) then raise exception 'Not a member of this club'; end if;
  v_cfg := case when (p ->> 'config_version') ~ '^\d{1,6}$' then (p ->> 'config_version')::int end;
  v_lat := case when (p ->> 'latency_ms') ~ '^\d{1,7}$' then (p ->> 'latency_ms')::int end;
  v_reused := coalesce(p ->> 'reused', '') = 'true';
  begin v_id := (p ->> 'decision_id')::uuid; exception when others then raise exception 'Bad decision id'; end;
  if v_id is null then raise exception 'Bad decision id'; end if;
  v_ttl := coalesce((select (config ->> 'decision_ttl_hours')::int from personalization.config_versions where status = 'published'), 12);
  -- the log must never fail on a malformed list: keep only real lists
  if jsonb_typeof(p -> 'order') is distinct from 'array' then p := p || '{"order": []}'; end if;
  if jsonb_typeof(p -> 'selected') is distinct from 'array' then p := p || '{"selected": []}'; end if;
  if jsonb_typeof(p -> 'tags') is distinct from 'array' then p := p || '{"tags": []}'; end if;
  insert into personalization.decisions (decision_id, club_id, user_id, surface, context, selected, config_version, expires_at)
  values (v_id, p_club, v_uid, left(coalesce(p ->> 'surface', 'home'), 30),
          jsonb_build_object('signature', left(p ->> 'signature', 400), 'order', coalesce(p -> 'order', '[]'), 'tags', coalesce(p -> 'tags', '[]'),
                             'since', case when (p ->> 'since') ~ '^\d{4}-\d{2}-\d{2}T' then p ->> 'since' end,
                             'reused', v_reused, 'latency_ms', v_lat),
          coalesce(p -> 'selected', '[]'), v_cfg, now() + make_interval(hours => v_ttl))
  on conflict (decision_id) do nothing;
  perform analytics.emit('personalization_decision_generated', 'pd:' || v_id, p_club, null, null,
    jsonb_build_object('decision_id', v_id::text, 'surface', coalesce(p ->> 'surface', 'home'), 'config_version', v_cfg,
                       'components', jsonb_array_length(p -> 'order'), 'reused', v_reused, 'latency_ms', v_lat),
    now(), 'server', v_uid, 'personalization');
  -- keep the log short: drop this golfer's decisions past the retention window
  select decisions_retention_days into v_keep from personalization.settings;
  delete from personalization.decisions where user_id = v_uid and created_at < now() - make_interval(days => coalesce(v_keep, 90));
end $$;

-- ------------------------------------------------------------------ a golfer's own choices
-- p_action: pin (value true/false), order (value [keys]), hide (value: until timestamp or null = until shown again),
-- show, enabled (value true/false), seen_intro (the one-time note was dismissed). Only what the registry allows.
create or replace function public.personalization_save(p_club uuid, p_action text, p_key text default null, p_value jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  r personalization.registry;
  v_pref personalization.user_preferences;
  v_keys text[];
begin
  if v_uid is null or not private.is_member(p_club) then raise exception 'Not a member of this club'; end if;
  insert into personalization.user_preferences (club_id, user_id) values (p_club, v_uid) on conflict do nothing;
  select * into v_pref from personalization.user_preferences where club_id = p_club and user_id = v_uid for update;
  if p_key is not null then
    select * into r from personalization.registry where feature_key = p_key and active;
    if not found then raise exception 'Unknown homepage card'; end if;
  end if;

  if p_action = 'pin' then
    if not r.pinnable then raise exception 'That card can''t be pinned'; end if;
    if coalesce((p_value)::text, 'true') = 'true' then
      update personalization.user_preferences set pinned = array_append(array_remove(pinned, p_key), p_key),
             dismissed = dismissed - p_key, updated_at = now() where club_id = p_club and user_id = v_uid;
    else
      update personalization.user_preferences set pinned = array_remove(pinned, p_key), updated_at = now() where club_id = p_club and user_id = v_uid;
    end if;
    perform analytics.emit('personalization_feature_pinned', 'pp:' || v_uid || ':' || p_key || ':' || extract(epoch from clock_timestamp()), p_club, null, null,
      jsonb_build_object('component', p_key, 'pinned', coalesce((p_value)::text, 'true') = 'true'), now(), 'server', v_uid, 'personalization');

  elsif p_action = 'order' then
    if jsonb_typeof(p_value) <> 'array' then raise exception 'Order must be a list'; end if;
    select array_agg(k order by ord) into v_keys from jsonb_array_elements_text(p_value) with ordinality x(k, ord)
     where exists (select 1 from personalization.registry g where g.feature_key = k and g.active and g.reorderable and not g.mandatory);
    update personalization.user_preferences set manual_order = coalesce(v_keys, '{}'), updated_at = now() where club_id = p_club and user_id = v_uid;
    perform analytics.emit('personalization_preference_updated', 'pu:' || v_uid || ':' || extract(epoch from clock_timestamp()), p_club, null, null,
      jsonb_build_object('setting', 'order', 'components', coalesce(array_length(v_keys, 1), 0)), now(), 'server', v_uid, 'personalization');

  elsif p_action = 'hide' then
    if not r.dismissible then raise exception 'That card can''t be hidden'; end if;
    update personalization.user_preferences
       set dismissed = dismissed || jsonb_build_object(p_key, coalesce(p_value, 'null'::jsonb)), pinned = array_remove(pinned, p_key), updated_at = now()
     where club_id = p_club and user_id = v_uid;
    perform analytics.emit('personalization_recommendation_dismissed', 'pdm:' || v_uid || ':' || p_key || ':' || extract(epoch from clock_timestamp()), p_club, null, null,
      jsonb_build_object('component', p_key), now(), 'server', v_uid, 'personalization');

  elsif p_action = 'show' then
    update personalization.user_preferences set dismissed = dismissed - p_key, updated_at = now() where club_id = p_club and user_id = v_uid;
    perform analytics.emit('personalization_preference_updated', 'pu:' || v_uid || ':' || extract(epoch from clock_timestamp()), p_club, null, null,
      jsonb_build_object('setting', 'show', 'component', p_key), now(), 'server', v_uid, 'personalization');

  elsif p_action = 'seen_intro' then
    update personalization.user_preferences set dismissed = dismissed || jsonb_build_object('_intro', now()), updated_at = now()
     where club_id = p_club and user_id = v_uid;

  elsif p_action = 'enabled' then
    if jsonb_typeof(p_value) <> 'boolean' then raise exception 'On or off?'; end if;
    update personalization.user_preferences set enabled = (p_value)::text::boolean, updated_at = now() where club_id = p_club and user_id = v_uid;
    perform analytics.emit('personalization_disabled', 'pdis:' || v_uid || ':' || extract(epoch from clock_timestamp()), p_club, null, null,
      jsonb_build_object('enabled', (p_value)::text::boolean), now(), 'server', v_uid, 'personalization');
  else
    raise exception 'Unknown change';
  end if;

  select * into v_pref from personalization.user_preferences where club_id = p_club and user_id = v_uid;
  return jsonb_build_object('enabled', v_pref.enabled, 'pinned', to_jsonb(v_pref.pinned), 'manual_order', to_jsonb(v_pref.manual_order), 'dismissed', v_pref.dismissed);
end $$;

-- Start over at this club: pins, order, hidden cards and anything learned are cleared; personalization stays on.
create or replace function public.personalization_reset(p_club uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null or not private.is_member(p_club) then raise exception 'Not a member of this club'; end if;
  update personalization.user_preferences set pinned = '{}', manual_order = '{}', dismissed = '{}', enabled = true, updated_at = now()
   where club_id = p_club and user_id = v_uid;
  delete from personalization.feature_affinity where club_id = p_club and user_id = v_uid;
  delete from personalization.profiles where club_id = p_club and user_id = v_uid;
  delete from personalization.profile_history where club_id = p_club and user_id = v_uid;
  delete from personalization.ai_recommendations where club_id = p_club and user_id = v_uid;
  -- the next homepage starts fresh rather than reusing the last order
  update personalization.decisions set expires_at = now() where club_id = p_club and user_id = v_uid and expires_at > now();
  perform analytics.emit('personalization_reset', 'pr:' || v_uid || ':' || extract(epoch from clock_timestamp()), p_club, null, null,
    '{}', now(), 'server', v_uid, 'personalization');
end $$;

-- ------------------------------------------------------------------ rollout (platform owner only)
-- p: {"app_enabled": bool} | {"club": uuid, "enabled": bool} | {"user": uuid, "enabled": bool} | {} (read only)
create or replace function public.personalization_admin(p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if not private.is_platform_owner() then raise exception 'Only the platform owner can do this'; end if;
  if p ? 'app_enabled' then
    update personalization.settings set app_enabled = (p ->> 'app_enabled')::boolean, updated_at = now() where only_row;   -- Supabase refuses an UPDATE without WHERE from the API
    insert into public.audit_log (table_name, row_pk, action, new_row, reason, actor)
    values ('personalization.settings', 'app', 'update', jsonb_build_object('app_enabled', (p ->> 'app_enabled')::boolean), 'Personalization switched', v_uid);
  end if;
  if p ? 'club' then
    insert into personalization.club_rollout (club_id, enabled, updated_by) values ((p ->> 'club')::uuid, (p ->> 'enabled')::boolean, v_uid)
    on conflict (club_id) do update set enabled = excluded.enabled, updated_by = v_uid, updated_at = now();
    insert into public.audit_log (table_name, row_pk, action, new_row, reason, actor)
    values ('personalization.club_rollout', p ->> 'club', 'update', jsonb_build_object('enabled', (p ->> 'enabled')::boolean), 'Club rollout', v_uid);
  end if;
  if p ? 'user' then
    insert into personalization.user_rollout (user_id, enabled, updated_by) values ((p ->> 'user')::uuid, (p ->> 'enabled')::boolean, v_uid)
    on conflict (user_id) do update set enabled = excluded.enabled, updated_by = v_uid, updated_at = now();
    insert into public.audit_log (table_name, row_pk, action, new_row, reason, actor)
    values ('personalization.user_rollout', p ->> 'user', 'update', jsonb_build_object('enabled', (p ->> 'enabled')::boolean), 'Golfer rollout', v_uid);
  end if;
  return jsonb_build_object(
    'app_enabled', (select app_enabled from personalization.settings),
    'me', v_uid,
    'clubs', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'enabled', coalesce(r.enabled, false)) order by c.name), '[]')
                from public.clubs c left join personalization.club_rollout r on r.club_id = c.id),
    'users', (select coalesce(jsonb_agg(jsonb_build_object('id', u.user_id, 'name', trim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')),
                                                           'enabled', u.enabled) order by pr.last_name), '[]')
                from personalization.user_rollout u join public.profiles pr on pr.id = u.user_id),
    'config_version', (select version from personalization.config_versions where status = 'published'));
end $$;

-- ------------------------------------------------------------------ dashboard (platform owner only)
create or replace function public.analytics_personalization(p_from date, p_to date, p_club uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_from timestamptz := p_from::timestamp at time zone 'UTC'; v_to timestamptz := (p_to + 1)::timestamp at time zone 'UTC';
begin
  perform analytics.guard();
  return (
  with ev as (
    select e.* from analytics.events e
     where e.event_ts >= v_from and e.event_ts < v_to and analytics.reportable(e) and (p_club is null or e.club_id = p_club)
  ), home as (
    select user_key, count(*) filter (where screen_name = 'home' and event_name = 'screen_viewed') views from ev group by user_key
  ), starts as (
    select user_key, workflow_id, props ->> 'task' task, event_ts, props ->> 'component' component from ev where event_name = 'personalization_task_started'
  ), outcomes as (
    select user_key, event_name, event_ts from ev where source in ('server', 'system')
  ), matched as (
    select s.*, (select min(o.event_ts) from outcomes o where o.user_key = s.user_key and o.event_ts >= s.event_ts
                   and o.event_ts <= s.event_ts + interval '30 minutes'
                   and o.event_name = any (case s.task
                     when 'register' then array['game_registration_completed'] when 'sign_card' then array['scorecard_signed']
                     when 'enter_scores' then array['score_submission_succeeded'] when 'submit_card' then array['scorecard_submitted']
                     when 'publish_groups' then array['groups_published'] when 'finalize_game' then array['game_completed']
                     when 'answer_bet' then array['bet_accepted', 'bet_declined', 'bet_countered'] when 'complete_profile' then array['profile_completed']
                     else array[]::text[] end)) done_at
      from starts s
  )
  select jsonb_build_object(
    'rollout', (select jsonb_build_object('app_enabled', app_enabled) from personalization.settings),
    'summary', jsonb_build_object(
      'home_viewers', (select count(*) from home where views > 0),
      'personalized_users', (select count(distinct user_key) from ev where event_name = 'personalization_decision_generated'),
      'decisions', (select count(*) from ev where event_name = 'personalization_decision_generated'),
      'reused', (select count(*) from ev where event_name = 'personalization_decision_generated' and (props ->> 'reused')::boolean),
      'latency_p50', (select percentile_cont(0.5) within group (order by (props ->> 'latency_ms')::numeric) from ev where event_name = 'personalization_decision_generated'),
      'latency_p95', (select percentile_cont(0.95) within group (order by (props ->> 'latency_ms')::numeric) from ev where event_name = 'personalization_decision_generated'),
      'impressions', (select count(*) from ev where event_name = 'personalization_component_impression'),
      'clicks', (select count(*) from ev where event_name = 'personalization_component_clicked'),
      'fallbacks', (select count(*) from ev where event_name = 'personalization_fallback_used'),
      'pins', (select count(*) from ev where event_name = 'personalization_feature_pinned' and (props ->> 'pinned')::boolean),
      'customizers', (select count(distinct user_key) from ev where event_name in ('personalization_feature_pinned', 'personalization_preference_updated', 'personalization_recommendation_dismissed')),
      'opt_outs', (select count(distinct user_key) from ev where event_name = 'personalization_disabled' and not (props ->> 'enabled')::boolean),
      'resets', (select count(*) from ev where event_name = 'personalization_reset'),
      'tasks_started', (select count(*) from matched),
      'tasks_completed', (select count(*) from matched where done_at is not null),
      'task_seconds_p50', (select percentile_cont(0.5) within group (order by extract(epoch from done_at - event_ts)) from matched where done_at is not null),
      'entries_personalized', (select count(*) from ev where event_name = 'screen_viewed' and props ->> 'entry' = 'home_personalized'),
      'entries_default', (select count(*) from ev where event_name = 'screen_viewed' and props ->> 'entry' = 'home_default'),
      'entries_tab_bar', (select count(*) from ev where event_name = 'screen_viewed' and props ->> 'entry' = 'tab_bar')),
    'by_component', (select coalesce(jsonb_agg(x order by (x ->> 'impressions')::int desc), '[]') from (
       select jsonb_build_object('component', props ->> 'component',
         'impressions', count(*) filter (where event_name = 'personalization_component_impression'),
         'clicks', count(*) filter (where event_name = 'personalization_component_clicked'),
         'avg_position', round(avg((props ->> 'position')::numeric) filter (where event_name = 'personalization_component_impression'), 1),
         'pins', count(*) filter (where event_name = 'personalization_feature_pinned' and (props ->> 'pinned')::boolean),
         'hides', count(*) filter (where event_name = 'personalization_recommendation_dismissed')) x
         from ev where event_name in ('personalization_component_impression', 'personalization_component_clicked',
                                      'personalization_feature_pinned', 'personalization_recommendation_dismissed')
        group by props ->> 'component') z),
    'by_position', (select coalesce(jsonb_agg(x order by (x ->> 'position')::int), '[]') from (
       select jsonb_build_object('position', (props ->> 'position')::int,
         'impressions', count(*) filter (where event_name = 'personalization_component_impression'),
         'clicks', count(*) filter (where event_name = 'personalization_component_clicked')) x
         from ev where event_name in ('personalization_component_impression', 'personalization_component_clicked') and props ? 'position'
        group by (props ->> 'position')::int) z),
    'fallback_reasons', (select coalesce(jsonb_object_agg(reason, n), '{}') from (
       select props ->> 'reason' reason, count(*) n from ev where event_name = 'personalization_fallback_used' group by 1) z),
    'tasks', (select coalesce(jsonb_agg(x order by (x ->> 'started')::int desc), '[]') from (
       select jsonb_build_object('task', task, 'started', count(*), 'completed', count(done_at),
         'seconds_p50', round((percentile_cont(0.5) within group (order by extract(epoch from done_at - event_ts)))::numeric)) x
         from matched group by task) z)
  ));
end $$;

revoke all on function public.personalization_state(uuid, text), public.personalization_log_decision(uuid, jsonb),
  public.personalization_save(uuid, text, text, jsonb), public.personalization_reset(uuid),
  public.personalization_admin(jsonb), public.analytics_personalization(date, date, uuid) from public, anon;
grant execute on function public.personalization_state(uuid, text), public.personalization_log_decision(uuid, jsonb),
  public.personalization_save(uuid, text, text, jsonb), public.personalization_reset(uuid),
  public.personalization_admin(jsonb), public.analytics_personalization(date, date, uuid) to authenticated;
