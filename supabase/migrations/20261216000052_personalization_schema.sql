-- Individual Intelligence and Adaptive Experience: storage (Phase 0). Additive and empty: creates the
-- `personalization` schema with no data and nothing that reads or writes it yet, except a forget function.
-- Everything is off: personalization.settings.app_enabled = false.
--
-- Shape follows analytics: the schema isn't exposed through the API and app roles have no access to it. The app will
-- reach it only through public.personalization_* functions that check the caller (Phase 1). Row-level security is
-- also on, with policies limited to a golfer's own rows in a club they belong to, so a future grant can't leak
-- across clubs.
--
-- Universal (reusable for any SignalRung app): every table here is keyed by club, user and feature key; nothing in
-- it knows about golf. Golf facts stay in the existing tables and reach the engine through the Member Game adapter.
--
-- Boundary: nothing in this schema may write to games, scores, handicaps, bets, payouts, memberships or roles.
-- Personalization only chooses which existing components appear and in what order.
--
-- Rollback: drop schema personalization cascade; drop function public.personalization_forget_user(uuid);
--           (no other table, function or policy refers to this schema)

create schema if not exists personalization;
revoke all on schema personalization from public, anon, authenticated;

-- ------------------------------------------------------------------ settings (one row)
create table personalization.settings (
  only_row boolean primary key default true check (only_row),
  app_enabled boolean not null default false,              -- platform-wide switch; clubs and golfers have their own
  decisions_retention_days int not null default 90 check (decisions_retention_days between 7 and 730),
  updated_at timestamptz not null default now()
);
insert into personalization.settings default values;

-- ------------------------------------------------------------------ feature and component registry
-- What may be personalized, and the rules every decision must respect. Platform-wide; clubs switch features with
-- their own settings, which the engine checks as a gate.
create table personalization.registry (
  feature_key text primary key check (feature_key ~ '^[a-z][a-z0-9_]{1,59}$'),
  display text not null,
  component text not null,                                 -- the UI component that renders it
  route text,                                              -- where a tap goes, when it navigates
  surfaces text[] not null default '{home}',
  required_permission text not null default 'member'
    check (required_permission in ('member', 'organizer', 'scorekeeper', 'admin', 'platform_owner')),
  club_feature text,                                       -- clubs.settings.features key that must be on, if any
  eligible_contexts text[] not null default '{}',          -- empty = any context
  default_priority int not null default 50 check (default_priority between 0 and 100),
  mandatory boolean not null default false,                -- an obligation (e.g. a card to sign): always shown first
  pinnable boolean not null default true,
  dismissible boolean not null default false,
  reorderable boolean not null default true,
  wagering boolean not null default false,                 -- bets/exchange: never ranked by behavior, discovery or AI
  measure_events text[] not null default '{}',             -- outcome events that mean the feature was used
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (not (mandatory and dismissible))
);

-- ------------------------------------------------------------------ decision configuration (versioned)
-- Weights, thresholds and context rules. One draft and one published at a time, like club settings.
create table personalization.config_versions (
  version int primary key,
  status public.config_status not null default 'draft',
  config jsonb not null,
  note text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  published_at timestamptz
);
create unique index config_one_published on personalization.config_versions (status) where status = 'published';
create unique index config_one_draft on personalization.config_versions (status) where status = 'draft';

-- ------------------------------------------------------------------ a golfer's own choices (per club)
create table personalization.user_preferences (
  club_id uuid not null references public.clubs (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  enabled boolean not null default true,                   -- the golfer's own on/off; off = the standard homepage
  pinned text[] not null default '{}',
  manual_order text[] not null default '{}',
  dismissed jsonb not null default '{}',                   -- {feature_key: "until" timestamp}
  updated_at timestamptz not null default now(),
  primary key (club_id, user_id)
);

-- Rollout: the platform owner switches personalization on for named golfers before a whole club.
create table personalization.user_rollout (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  enabled boolean not null default true,
  reason text,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

-- ------------------------------------------------------------------ behavioral profile (Phase 2 fills these)
-- facts = observed; inferred = {key: {value, confidence, source, calculated_at}}; classifications likewise.
-- Never used for permissions: those come from club roles and game records only.
create table personalization.profiles (
  club_id uuid not null references public.clubs (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  facts jsonb not null default '{}',
  inferred jsonb not null default '{}',
  classifications jsonb not null default '{}',
  confidence numeric(4,3) not null default 0 check (confidence between 0 and 1),
  calc_version text not null,
  calculated_at timestamptz not null default now(),
  events_through timestamptz,                              -- watermark: the next update reads only newer events
  primary key (club_id, user_id)
);

create table personalization.feature_affinity (
  club_id uuid not null references public.clubs (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  feature_key text not null,
  time_window text not null check (time_window in ('7d', '30d', '90d', 'last10', 'lifetime')),
  uses int not null default 0,
  organic_uses int not null default 0,                     -- not reached from a personalized slot
  score numeric(6,3) not null default 0,
  confidence numeric(4,3) not null default 0 check (confidence between 0 and 1),
  calculated_at timestamptz not null default now(),
  primary key (club_id, user_id, feature_key, time_window)
);

create table personalization.profile_history (
  club_id uuid not null references public.clubs (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  week date not null,
  profile jsonb not null,
  primary key (club_id, user_id, week)
);

-- ------------------------------------------------------------------ AI suggestions (Phase 3), stored after validation
create table personalization.ai_recommendations (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  schema_version text not null,
  model text not null,
  prompt_version text not null,
  output jsonb not null,
  status text not null check (status in ('valid', 'rejected', 'expired')),
  cost_cents numeric(10,4) not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index ai_recs_user on personalization.ai_recommendations (club_id, user_id, created_at desc);

-- ------------------------------------------------------------------ decision log (for the Explorer and correlation)
create table personalization.decisions (
  decision_id uuid primary key,
  club_id uuid not null references public.clubs (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  surface text not null default 'home',
  context jsonb not null default '{}',
  selected jsonb not null default '[]',                    -- [{feature_key, position, score, reasons[], confidence}]
  config_version int,
  experiment jsonb,
  simulated boolean not null default false,                -- Decision Simulator previews are never production decisions
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index decisions_club_time on personalization.decisions (club_id, created_at desc);
create index decisions_user_time on personalization.decisions (user_id, created_at desc);

-- ------------------------------------------------------------------ a golfer's rows only in clubs they belong to
create or replace function personalization.require_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.club_members where club_id = new.club_id and user_id = new.user_id) then
    raise exception 'Personalization rows are only kept for members of that club';
  end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['user_preferences', 'profiles', 'feature_affinity', 'profile_history', 'ai_recommendations', 'decisions'] loop
    execute format('create trigger aa_member before insert or update of club_id, user_id on personalization.%I
                    for each row execute function personalization.require_member()', t);
  end loop;
end $$;

-- ------------------------------------------------------------------ row-level security (second line of defense)
do $$ declare t text; begin
  foreach t in array array['settings', 'registry', 'config_versions', 'user_rollout'] loop
    execute format('alter table personalization.%I enable row level security', t);
    execute format('alter table personalization.%I force row level security', t);
  end loop;
  foreach t in array array['user_preferences', 'profiles', 'feature_affinity', 'profile_history', 'ai_recommendations', 'decisions'] loop
    execute format('alter table personalization.%I enable row level security', t);
    execute format('alter table personalization.%I force row level security', t);
    execute format('create policy own_rows on personalization.%I for select to authenticated
                    using (user_id = (select auth.uid()) and private.is_member(club_id))', t);
  end loop;
end $$;
-- the table owner (migrations, security-definer functions) still needs to work through FORCE
do $$ declare t text; begin
  foreach t in array array['settings', 'registry', 'config_versions', 'user_rollout', 'user_preferences', 'profiles',
                           'feature_affinity', 'profile_history', 'ai_recommendations', 'decisions'] loop
    execute format('create policy owner_all on personalization.%I for all to %I using (true) with check (true)', t, current_user);
  end loop;
end $$;

revoke all on all tables in schema personalization from public, anon, authenticated;
revoke all on all functions in schema personalization from public, anon, authenticated;

-- ------------------------------------------------------------------ forget a golfer's derived data
-- Deletes everything personalization learned or logged about a golfer. Their explicit choices go too.
-- Account deletion already cascades (every table references profiles on delete cascade).
create or replace function public.personalization_forget_user(p_user uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare n int := 0; c int;
begin
  -- the SQL editor (postgres, no signed-in golfer) may also run it; a signed-in golfer never gets that bypass
  if not (private.is_platform_owner() or p_user = (select auth.uid())
          or ((select auth.uid()) is null and session_user = 'postgres')) then
    raise exception 'Only the platform owner, or the golfer themselves, can do this';
  end if;
  delete from personalization.decisions where user_id = p_user; get diagnostics c = row_count; n := n + c;
  delete from personalization.ai_recommendations where user_id = p_user; get diagnostics c = row_count; n := n + c;
  delete from personalization.profile_history where user_id = p_user; get diagnostics c = row_count; n := n + c;
  delete from personalization.feature_affinity where user_id = p_user; get diagnostics c = row_count; n := n + c;
  delete from personalization.profiles where user_id = p_user; get diagnostics c = row_count; n := n + c;
  delete from personalization.user_preferences where user_id = p_user; get diagnostics c = row_count; n := n + c;
  delete from personalization.user_rollout where user_id = p_user; get diagnostics c = row_count; n := n + c;
  insert into public.audit_log (table_name, row_pk, action, new_row, reason, actor)
  values ('personalization', p_user::text, 'forget', jsonb_build_object('rows', n), 'Personalization data deleted', (select auth.uid()));
  return n;
end $$;
revoke all on function public.personalization_forget_user(uuid) from public, anon;
grant execute on function public.personalization_forget_user(uuid) to authenticated;
