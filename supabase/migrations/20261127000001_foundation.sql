-- =====================================================================
-- Scotland Run Sunday Game — foundation schema
-- Conventions:
--   * Money is integer cents (bigint).
--   * Handicaps are SIGNED strokes received: plus handicaps are NEGATIVE
--     (+2.3 index stored as -2.3). See src/engine/handicap.ts.
--   * Dates are interpreted in America/New_York.
--   * Every permission is enforced here with row-level security (RLS).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- enums ----------
create type public.game_state as enum (
  'registration_open', 'registration_closed', 'groups_published', 'ready_to_play',
  'in_progress', 'scoring_complete', 'pending_finalization', 'finalized', 'cancelled');
create type public.registration_status as enum ('registered', 'withdrawn');
create type public.participant_status as enum ('active', 'withdrawn', 'dnf', 'dq');
create type public.fee_status as enum ('unpaid', 'paid', 'waived');
create type public.scorecard_status as enum ('in_progress', 'submitted');
create type public.course_version_status as enum ('unverified', 'partially_verified', 'approved');
create type public.tee_gender as enum ('M', 'F');
create type public.ledger_kind as enum ('entry_fee_paid', 'winnings_paid', 'refund_paid', 'adjustment');

-- ---------- people ----------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  first_name text not null default '',
  last_name text not null default '',
  email text not null,
  phone text,
  avatar_url text,
  ghin_number text unique,
  handicap_index numeric(3,1) check (handicap_index between -10 and 54),
  preferred_tee_name text,
  notify_email boolean not null default true,
  notify_push boolean not null default true,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on column public.profiles.handicap_index is 'Signed: plus index stored negative (+2.3 -> -2.3).';

create table public.app_admins (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- ---------- course (versioned) ----------
create table public.courses (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  city text,
  state text,
  created_at timestamptz not null default now()
);

create table public.course_versions (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id),
  version int not null,
  status public.course_version_status not null default 'unverified',
  notes text,
  locked boolean not null default false, -- true once any game uses it
  created_at timestamptz not null default now(),
  unique (course_id, version)
);

create table public.holes (
  course_version_id uuid not null references public.course_versions (id) on delete cascade,
  hole_number smallint not null check (hole_number between 1 and 18),
  par smallint not null check (par between 3 and 6),
  stroke_index_men smallint not null check (stroke_index_men between 1 and 18),
  stroke_index_women smallint check (stroke_index_women between 1 and 18),
  primary key (course_version_id, hole_number),
  unique (course_version_id, stroke_index_men)
);

create table public.tee_sets (
  id uuid primary key default gen_random_uuid(),
  course_version_id uuid not null references public.course_versions (id) on delete cascade,
  name text not null,
  gender public.tee_gender not null,
  course_rating numeric(4,1) not null check (course_rating between 50 and 85),
  slope smallint not null check (slope between 55 and 155),
  par smallint not null,
  total_yards int,
  verified boolean not null default false,
  sort_order smallint not null default 0,
  unique (course_version_id, name, gender)
);

create table public.tee_hole_yardages (
  tee_set_id uuid not null references public.tee_sets (id) on delete cascade,
  hole_number smallint not null check (hole_number between 1 and 18),
  yards smallint not null check (yards > 0),
  primary key (tee_set_id, hole_number)
);

-- ---------- rules & games ----------
create table public.rule_sets (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  version int not null,
  fee_low_net_cents bigint not null,
  fee_skins_cents bigint not null,
  fee_twos_cents bigint not null,
  min_players int not null,
  config jsonb not null, -- full RuleSet consumed by the engine
  created_at timestamptz not null default now(),
  unique (name, version)
);

create table public.game_series (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  course_id uuid not null references public.courses (id),
  day_of_week smallint not null default 0 check (day_of_week between 0 and 6),
  default_rule_set_id uuid not null references public.rule_sets (id),
  default_course_version_id uuid not null references public.course_versions (id),
  registration_close_offset interval not null default interval '6 hours', -- Sat 6pm (6h before Sunday 00:00)
  weeks_ahead int not null default 8,
  created_at timestamptz not null default now()
);

create table public.games (
  id uuid primary key default gen_random_uuid(),
  series_id uuid not null references public.game_series (id),
  game_date date not null check (extract(dow from game_date) = 0), -- Sundays only
  state public.game_state not null default 'registration_open',
  course_version_id uuid not null references public.course_versions (id),
  rule_set_id uuid not null references public.rule_sets (id),
  registration_closes_at timestamptz not null,
  is_demo boolean not null default false,
  finalized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (series_id, game_date, is_demo)
);
create index games_date_idx on public.games (game_date);

create table public.organizer_assignments (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  user_id uuid not null references public.profiles (id),
  active boolean not null default true,
  assigned_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  ended_at timestamptz
);
create unique index one_active_organizer on public.organizer_assignments (game_id) where active;

create table public.registrations (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  user_id uuid not null references public.profiles (id),
  status public.registration_status not null default 'registered',
  registered_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  added_by uuid references public.profiles (id),
  unique (game_id, user_id)
);
create index registrations_user_idx on public.registrations (user_id);

-- The confirmed competition field (frozen by the organizer before play).
create table public.participants (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  user_id uuid not null references public.profiles (id),
  status public.participant_status not null default 'active',
  fee_status public.fee_status not null default 'unpaid',
  created_at timestamptz not null default now(),
  unique (game_id, user_id)
);

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  name text not null,
  position int not null default 0,
  tee_time time,
  start_hole smallint not null default 1 check (start_hole between 1 and 18),
  published boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  game_id uuid not null references public.games (id) on delete cascade,
  user_id uuid not null references public.profiles (id),
  position int not null default 0,
  primary key (group_id, user_id),
  unique (game_id, user_id) -- a golfer is in at most one group per game
);

create table public.scorekeeper_assignments (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id),
  active boolean not null default true,
  started_at timestamptz not null default now(),
  ended_at timestamptz
);
create unique index one_active_scorekeeper on public.scorekeeper_assignments (group_id) where active;

-- Frozen per-game handicap snapshot. Future index changes never touch these.
create table public.handicap_snapshots (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  user_id uuid not null references public.profiles (id),
  tee_set_id uuid not null references public.tee_sets (id),
  handicap_index numeric(3,1) not null,
  allowance_pct smallint not null default 100,
  course_handicap int not null,
  playing_handicap int not null,
  strokes smallint[] not null check (array_length(strokes, 1) = 18),
  confirmed_by uuid references public.profiles (id),
  confirmed_at timestamptz not null default now(),
  unique (game_id, user_id)
);

create table public.scorecards (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  user_id uuid not null references public.profiles (id),
  group_id uuid not null references public.groups (id),
  status public.scorecard_status not null default 'in_progress',
  submitted_at timestamptz,
  submitted_by uuid references public.profiles (id),
  unique (game_id, user_id)
);

create table public.hole_scores (
  scorecard_id uuid not null references public.scorecards (id) on delete cascade,
  hole_number smallint not null check (hole_number between 1 and 18),
  gross smallint not null check (gross between 1 and 20), -- actual strokes; never adjusted
  version int not null default 1,
  last_mutation_id uuid not null,
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  primary key (scorecard_id, hole_number)
);

-- Idempotency log: every client write carries a unique id; repeats are ignored.
create table public.score_mutations (
  mutation_id uuid primary key,
  scorecard_id uuid not null references public.scorecards (id) on delete cascade,
  hole_number smallint not null,
  result text not null, -- 'applied' | 'conflict' | 'rejected'
  created_at timestamptz not null default now()
);

-- ---------- results & money ----------
create table public.result_runs (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  official boolean not null default false,
  engine_version text not null,
  input_hash text not null,
  result jsonb not null,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  retired_at timestamptz
);
-- One official result per game, so a game can never count twice in history.
create unique index one_official_result on public.result_runs (game_id) where official and retired_at is null;

create table public.ledger_entries (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  user_id uuid not null references public.profiles (id),
  kind public.ledger_kind not null,
  amount_cents bigint not null check (amount_cents <> 0),
  method text, -- cash, Venmo, etc.
  note text,
  recorded_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now()
);
create index ledger_game_idx on public.ledger_entries (game_id);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  game_id uuid references public.games (id) on delete cascade,
  kind text not null,
  title text not null,
  body text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);

create table public.audit_log (
  id bigint generated always as identity primary key,
  table_name text not null,
  row_pk text not null,
  action text not null,
  old_row jsonb,
  new_row jsonb,
  reason text,
  actor uuid,
  at timestamptz not null default now()
);
create index audit_table_idx on public.audit_log (table_name, at desc);

-- =====================================================================
-- Helper functions (security definer so RLS policies can call them)
-- =====================================================================
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_admins where user_id = (select auth.uid()));
$$;

create or replace function public.is_organizer(p_game uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.organizer_assignments
                 where game_id = p_game and user_id = (select auth.uid()) and active);
$$;

create or replace function public.can_manage_game(p_game uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or public.is_organizer(p_game);
$$;

create or replace function public.is_active_scorekeeper(p_group uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.scorekeeper_assignments
                 where group_id = p_group and user_id = (select auth.uid()) and active);
$$;

create or replace function public.game_is_locked(p_game uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select state in ('finalized', 'cancelled') from public.games where id = p_game;
$$;

-- =====================================================================
-- Triggers: profiles on sign-up, updated_at, audit
-- =====================================================================
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, first_name, last_name)
  values (new.id, coalesce(new.email, ''),
          coalesce(new.raw_user_meta_data ->> 'first_name', ''),
          coalesce(new.raw_user_meta_data ->> 'last_name', ''));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();
create trigger games_touch before update on public.games for each row execute function public.touch_updated_at();

create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_pk text;
begin
  v_pk := coalesce(v_row ->> 'id',
                   (v_row ->> 'scorecard_id') || ':' || (v_row ->> 'hole_number'),
                   '?');
  insert into public.audit_log (table_name, row_pk, action, old_row, new_row, reason, actor)
  values (tg_table_name, v_pk, tg_op,
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end,
          nullif(current_setting('app.audit_reason', true), ''),
          (select auth.uid()));
  return coalesce(new, old);
end $$;

create trigger audit_hole_scores after insert or update or delete on public.hole_scores for each row execute function public.audit_row();
create trigger audit_games after update or delete on public.games for each row execute function public.audit_row();
create trigger audit_participants after insert or update or delete on public.participants for each row execute function public.audit_row();
create trigger audit_handicaps after insert or update or delete on public.handicap_snapshots for each row execute function public.audit_row();
create trigger audit_results after insert or update on public.result_runs for each row execute function public.audit_row();
create trigger audit_ledger after insert or update or delete on public.ledger_entries for each row execute function public.audit_row();
create trigger audit_organizers after insert or update on public.organizer_assignments for each row execute function public.audit_row();
create trigger audit_tees after update or delete on public.tee_sets for each row execute function public.audit_row();

-- Course versions used by a game become read-only.
create or replace function public.lock_course_version() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.course_versions set locked = true where id = new.course_version_id and not locked;
  return new;
end $$;
create trigger games_lock_course after insert on public.games for each row execute function public.lock_course_version();

create or replace function public.prevent_locked_course_edit() returns trigger
language plpgsql set search_path = '' as $$
declare v_locked boolean;
begin
  select locked into v_locked from public.course_versions
   where id = coalesce(new.course_version_id, old.course_version_id);
  if v_locked then
    raise exception 'Course version is in use by a game and cannot be changed. Create a new version.';
  end if;
  return coalesce(new, old);
end $$;
create trigger holes_locked before update or delete on public.holes for each row execute function public.prevent_locked_course_edit();
create trigger tees_locked before update or delete on public.tee_sets for each row execute function public.prevent_locked_course_edit();

-- =====================================================================
-- Score entry: idempotent, conflict-checked, permission-checked.
-- Returns {status: applied|duplicate|conflict, version, gross}
-- =====================================================================
create or replace function public.save_hole_score(
  p_scorecard uuid, p_hole smallint, p_gross smallint, p_base_version int, p_mutation uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_card public.scorecards;
  v_row public.hole_scores;
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  if p_hole not between 1 and 18 or p_gross not between 1 and 20 then raise exception 'Invalid hole or score'; end if;

  -- duplicate submission: report the original outcome, change nothing
  if exists (select 1 from public.score_mutations where mutation_id = p_mutation) then
    select * into v_row from public.hole_scores where scorecard_id = p_scorecard and hole_number = p_hole;
    return jsonb_build_object('status', 'duplicate', 'version', v_row.version, 'gross', v_row.gross);
  end if;

  select * into v_card from public.scorecards where id = p_scorecard for update;
  if not found then raise exception 'Scorecard not found'; end if;
  if public.game_is_locked(v_card.game_id) then raise exception 'This game is finalized'; end if;

  if public.can_manage_game(v_card.game_id) then
    null; -- organizer/admin may correct at any time before finalization
  elsif public.is_active_scorekeeper(v_card.group_id) and v_card.status = 'in_progress' then
    null;
  else
    raise exception 'Only the group''s scorekeeper can enter these scores';
  end if;

  select * into v_row from public.hole_scores where scorecard_id = p_scorecard and hole_number = p_hole for update;
  if found and v_row.version <> coalesce(p_base_version, 0) then
    insert into public.score_mutations values (p_mutation, p_scorecard, p_hole, 'conflict', now());
    return jsonb_build_object('status', 'conflict', 'version', v_row.version, 'gross', v_row.gross);
  end if;

  if found then
    update public.hole_scores set gross = p_gross, version = version + 1, last_mutation_id = p_mutation,
           updated_by = v_uid, updated_at = now()
     where scorecard_id = p_scorecard and hole_number = p_hole returning * into v_row;
  else
    insert into public.hole_scores (scorecard_id, hole_number, gross, version, last_mutation_id, updated_by)
    values (p_scorecard, p_hole, p_gross, 1, p_mutation, v_uid) returning * into v_row;
  end if;
  insert into public.score_mutations values (p_mutation, p_scorecard, p_hole, 'applied', now());
  return jsonb_build_object('status', 'applied', 'version', v_row.version, 'gross', v_row.gross);
end $$;

-- =====================================================================
-- Upcoming Sundays: always keep the next N Sundays open for registration.
-- =====================================================================
create or replace function public.ensure_upcoming_games(p_series uuid default null) returns int
language plpgsql security definer set search_path = '' as $$
declare
  s public.game_series;
  v_today date := (now() at time zone 'America/New_York')::date;
  v_first date;
  v_date date;
  v_created int := 0;
begin
  for s in select * from public.game_series where p_series is null or id = p_series loop
    v_first := v_today + ((7 + s.day_of_week - extract(dow from v_today)::int) % 7);
    for i in 0 .. s.weeks_ahead - 1 loop
      v_date := v_first + i * 7;
      insert into public.games (series_id, game_date, course_version_id, rule_set_id, registration_closes_at)
      values (s.id, v_date, s.default_course_version_id, s.default_rule_set_id,
              (v_date::timestamp at time zone 'America/New_York') - s.registration_close_offset)
      on conflict (series_id, game_date, is_demo) do nothing;
      if found then v_created := v_created + 1; end if;
    end loop;
  end loop;
  return v_created;
end $$;

-- =====================================================================
-- Row-level security
-- =====================================================================
alter table public.profiles enable row level security;
alter table public.app_admins enable row level security;
alter table public.courses enable row level security;
alter table public.course_versions enable row level security;
alter table public.holes enable row level security;
alter table public.tee_sets enable row level security;
alter table public.tee_hole_yardages enable row level security;
alter table public.rule_sets enable row level security;
alter table public.game_series enable row level security;
alter table public.games enable row level security;
alter table public.organizer_assignments enable row level security;
alter table public.registrations enable row level security;
alter table public.participants enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.scorekeeper_assignments enable row level security;
alter table public.handicap_snapshots enable row level security;
alter table public.scorecards enable row level security;
alter table public.hole_scores enable row level security;
alter table public.score_mutations enable row level security;
alter table public.result_runs enable row level security;
alter table public.ledger_entries enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_log enable row level security;

-- Reads available to every signed-in golfer
create policy "read profiles" on public.profiles for select to authenticated using (true);
create policy "read courses" on public.courses for select to authenticated using (true);
create policy "read course versions" on public.course_versions for select to authenticated using (true);
create policy "read holes" on public.holes for select to authenticated using (true);
create policy "read tees" on public.tee_sets for select to authenticated using (true);
create policy "read yardages" on public.tee_hole_yardages for select to authenticated using (true);
create policy "read rules" on public.rule_sets for select to authenticated using (true);
create policy "read series" on public.game_series for select to authenticated using (true);
create policy "read games" on public.games for select to authenticated using (true);
create policy "read organizers" on public.organizer_assignments for select to authenticated using (true);
create policy "read registrations" on public.registrations for select to authenticated using (true);
create policy "read participants" on public.participants for select to authenticated using (true);
create policy "read groups" on public.groups for select to authenticated
  using (published or public.can_manage_game(game_id));
create policy "read group members" on public.group_members for select to authenticated
  using (exists (select 1 from public.groups g where g.id = group_id and (g.published or public.can_manage_game(g.game_id))));
create policy "read scorekeepers" on public.scorekeeper_assignments for select to authenticated using (true);
create policy "read handicaps" on public.handicap_snapshots for select to authenticated using (true);
create policy "read scorecards" on public.scorecards for select to authenticated using (true);
create policy "read hole scores" on public.hole_scores for select to authenticated using (true);
create policy "read results" on public.result_runs for select to authenticated using (true);
create policy "admin reads app_admins" on public.app_admins for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());

-- Profiles: you edit yourself; admin edits anyone
create policy "update own profile" on public.profiles for update to authenticated
  using (id = (select auth.uid()) or public.is_admin())
  with check (id = (select auth.uid()) or public.is_admin());

-- Course, rules, series: admin only
create policy "admin writes courses" on public.courses for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin writes course versions" on public.course_versions for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin writes holes" on public.holes for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin writes tees" on public.tee_sets for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin writes yardages" on public.tee_hole_yardages for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin writes rules" on public.rule_sets for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin writes series" on public.game_series for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Games: admin creates; admin/organizer updates
create policy "admin creates games" on public.games for insert to authenticated with check (public.is_admin());
create policy "manager updates game" on public.games for update to authenticated
  using (public.can_manage_game(id)) with check (public.can_manage_game(id));

-- Organizer: a golfer may volunteer for an open game with no organizer (unique index enforces one);
-- only admin may end or transfer an assignment.
create policy "volunteer to organize" on public.organizer_assignments for insert to authenticated
  with check ((user_id = (select auth.uid()) and active and not public.game_is_locked(game_id)) or public.is_admin());
create policy "admin manages organizers" on public.organizer_assignments for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Registrations: yourself while registration is open; organizer/admin any time before lock
create policy "register self" on public.registrations for insert to authenticated
  with check (
    (user_id = (select auth.uid()) and exists (select 1 from public.games g where g.id = game_id
       and g.state = 'registration_open' and now() < g.registration_closes_at))
    or (public.can_manage_game(game_id) and not public.game_is_locked(game_id)));
create policy "update own registration" on public.registrations for update to authenticated
  using ((user_id = (select auth.uid()) and exists (select 1 from public.games g where g.id = game_id
            and g.state = 'registration_open' and now() < g.registration_closes_at))
         or (public.can_manage_game(game_id) and not public.game_is_locked(game_id)))
  with check (user_id = (select auth.uid()) or public.can_manage_game(game_id));

-- Organizer/admin manage the field, groups and scorekeepers
create policy "manager writes participants" on public.participants for all to authenticated
  using (public.can_manage_game(game_id) and not public.game_is_locked(game_id))
  with check (public.can_manage_game(game_id) and not public.game_is_locked(game_id));
create policy "manager writes groups" on public.groups for all to authenticated
  using (public.can_manage_game(game_id) and not public.game_is_locked(game_id))
  with check (public.can_manage_game(game_id) and not public.game_is_locked(game_id));
create policy "manager writes group members" on public.group_members for all to authenticated
  using (public.can_manage_game(game_id) and not public.game_is_locked(game_id))
  with check (public.can_manage_game(game_id) and not public.game_is_locked(game_id));
create policy "manager writes scorekeepers" on public.scorekeeper_assignments for all to authenticated
  using (exists (select 1 from public.groups g where g.id = group_id and public.can_manage_game(g.game_id)))
  with check (exists (select 1 from public.groups g where g.id = group_id and public.can_manage_game(g.game_id)));

-- Handicap snapshots: organizer/admin, or the active scorekeeper of that golfer's group
create policy "write handicap snapshot" on public.handicap_snapshots for all to authenticated
  using (not public.game_is_locked(game_id) and (public.can_manage_game(game_id) or exists (
    select 1 from public.group_members gm where gm.game_id = handicap_snapshots.game_id
      and gm.user_id = handicap_snapshots.user_id and public.is_active_scorekeeper(gm.group_id))))
  with check (not public.game_is_locked(game_id) and (public.can_manage_game(game_id) or exists (
    select 1 from public.group_members gm where gm.game_id = handicap_snapshots.game_id
      and gm.user_id = handicap_snapshots.user_id and public.is_active_scorekeeper(gm.group_id))));

-- Scorecards: created by organizer; submitted by the group's scorekeeper
create policy "manager writes scorecards" on public.scorecards for all to authenticated
  using (public.can_manage_game(game_id) and not public.game_is_locked(game_id))
  with check (public.can_manage_game(game_id) and not public.game_is_locked(game_id));
create policy "scorekeeper submits card" on public.scorecards for update to authenticated
  using (public.is_active_scorekeeper(group_id) and status = 'in_progress' and not public.game_is_locked(game_id))
  with check (public.is_active_scorekeeper(group_id) and not public.game_is_locked(game_id));
-- hole_scores and score_mutations: no direct write policies. All writes go through save_hole_score().

-- Ledger: you see your own; organizer/admin see and record all
create policy "read ledger" on public.ledger_entries for select to authenticated
  using (user_id = (select auth.uid()) or public.can_manage_game(game_id));
create policy "manager records ledger" on public.ledger_entries for insert to authenticated
  with check (public.can_manage_game(game_id) and recorded_by = (select auth.uid()));

-- Notifications: your own
create policy "read own notifications" on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy "mark own notifications" on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Audit log: admin read only; no one writes directly
create policy "admin reads audit" on public.audit_log for select to authenticated using (public.is_admin());

-- Function execution: signed-in users only
revoke execute on function public.save_hole_score(uuid, smallint, smallint, int, uuid) from public, anon;
grant execute on function public.save_hole_score(uuid, smallint, smallint, int, uuid) to authenticated;
revoke execute on function public.ensure_upcoming_games(uuid) from public, anon, authenticated;
