-- Platform owner + "Create a club" + email invites.
--   platform_owners: people who run the whole app (not tied to a club). They create clubs and can switch any
--   club's Betting Exchange on or off; they see a club's data only if they are also its member/admin.
--   create_club(): a blank club (name, time zone), a published settings version 1, its exchange row (off),
--   and its first admin by email (joins now if they have an account, else on sign-up).
--   club_invites: emails a club admin approved. Signing up with one joins those clubs (and not the app's
--   default club); an existing account joins at once.
-- A blank club adds a course (Admin → Courses) and formats, then picks game days: the first day is built
-- from the club's course and the day's format (no other day to copy).

-- day names were unique across the whole app (one club); now per club
alter table public.game_series drop constraint game_series_name_key;
alter table public.game_series add constraint game_series_club_name_key unique (club_id, name);

create table public.platform_owners (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);
comment on table public.platform_owners is 'People who run the whole app: create clubs, control each club''s exchange. Not a club role.';
alter table public.platform_owners enable row level security;
grant select on public.platform_owners to authenticated;
create policy "owners see themselves" on public.platform_owners for select to authenticated using (user_id = (select auth.uid()));
insert into public.platform_owners (user_id) select id from public.profiles where lower(email) = 'cmeares78@gmail.com';

create or replace function private.is_platform_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_owners where user_id = (select auth.uid()));
$$;

-- ------------------------------------------------------------------ invites
create table public.club_invites (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs (id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role public.club_role not null default 'member',
  invited_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  accepted_by uuid references public.profiles (id) on delete set null,
  unique (club_id, email)
);
comment on table public.club_invites is 'Emails a club approved. Signing up with one joins the club; an existing account joins when invited.';
alter table public.club_invites enable row level security;
grant select on public.club_invites to authenticated;
create policy "club admins see invites" on public.club_invites for select to authenticated
  using (private.is_club_admin(club_id) or private.is_platform_owner());

-- invite emails to a club. Returns how many joined now (they already had an account) and how many wait for sign-up.
create or replace function public.invite_to_club(p_club uuid, p_emails text[], p_role public.club_role default 'member')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e text;
  v_user uuid;
  v_joined int := 0;
  v_waiting int := 0;
  v_bad text[] := '{}';
begin
  if not (private.is_club_admin(p_club) or private.is_platform_owner()) then raise exception 'Only a club admin can invite golfers'; end if;
  if p_role = 'admin' and not (private.is_club_admin(p_club) or private.is_platform_owner()) then raise exception 'Only an admin can add admins'; end if;
  if cardinality(p_emails) > 200 then raise exception 'At most 200 emails at a time'; end if;
  perform set_config('app.audit_reason', 'Invited golfers', true);
  foreach e in array p_emails loop
    e := lower(btrim(e));
    continue when e = '';
    if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_bad := v_bad || e; continue; end if;
    select id into v_user from public.profiles where lower(email) = e;
    insert into public.club_invites (club_id, email, role, invited_by, accepted_at, accepted_by)
    values (p_club, e, p_role, (select auth.uid()), case when v_user is not null then now() end, v_user)
    on conflict (club_id, email) do update set role = case when excluded.role = 'admin' then 'admin'::public.club_role else club_invites.role end;
    if v_user is not null then
      insert into public.club_members (club_id, user_id, role) values (p_club, v_user, p_role)
      on conflict (club_id, user_id) do update set role = case when excluded.role = 'admin' then 'admin'::public.club_role else club_members.role end;
      v_joined := v_joined + 1;
    else
      v_waiting := v_waiting + 1;
    end if;
  end loop;
  return jsonb_build_object('joined', v_joined, 'waiting', v_waiting, 'bad', to_jsonb(v_bad));
end $$;

create or replace function public.cancel_club_invite(p_invite uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare i public.club_invites;
begin
  select * into i from public.club_invites where id = p_invite;
  if not found or not (private.is_club_admin(i.club_id) or private.is_platform_owner()) then raise exception 'Only a club admin can cancel invites'; end if;
  if i.accepted_at is not null then raise exception 'They''ve already joined; remove them from the golfer list instead'; end if;
  delete from public.club_invites where id = p_invite;
end $$;

-- sign-up: invited clubs if there are any, else the club the app passed (or the only club)
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_club uuid;
begin
  insert into public.profiles (id, email, first_name, last_name)
  values (new.id, coalesce(new.email, ''),
          coalesce(new.raw_user_meta_data ->> 'first_name', ''),
          coalesce(new.raw_user_meta_data ->> 'last_name', ''));
  if exists (select 1 from public.club_invites where email = lower(coalesce(new.email, '')) and accepted_at is null) then
    insert into public.club_members (club_id, user_id, role)
    select club_id, new.id, role from public.club_invites where email = lower(new.email) and accepted_at is null
    on conflict do nothing;
    update public.club_invites set accepted_at = now(), accepted_by = new.id where email = lower(new.email) and accepted_at is null;
    return new;
  end if;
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

-- ------------------------------------------------------------------ create a club
create or replace function public.create_club(p_name text, p_slug text, p_time_zone text, p_admin_email text, p_add_me boolean default true)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_club uuid;
  v_settings jsonb;
begin
  if not private.is_platform_owner() then raise exception 'Only the platform owner can create clubs'; end if;
  if coalesce(btrim(p_name), '') = '' or length(btrim(p_name)) > 60 then raise exception 'The club needs a name (60 characters at most)'; end if;
  if coalesce(p_slug, '') !~ '^[a-z0-9][a-z0-9-]{1,39}$' then raise exception 'The short name can use lowercase letters, numbers and dashes (2 to 40)'; end if;
  if exists (select 1 from public.clubs where slug = p_slug) then raise exception 'There''s already a club called %', p_slug; end if;
  if not private.valid_time_zone(coalesce(p_time_zone, '')) then raise exception 'Unknown time zone: %', p_time_zone; end if;
  if nullif(btrim(p_admin_email), '') is null and not p_add_me then raise exception 'The club needs an admin'; end if;
  v_settings := jsonb_build_object('branding', jsonb_build_object('club_name', btrim(p_name), 'app_name', 'Golf',
    'full_name', btrim(p_name), 'description', btrim(p_name) || ': sign-ups, groups, live scoring and payouts.'));
  perform set_config('app.audit_reason', 'Created club ' || btrim(p_name), true);
  insert into public.clubs (slug, name, time_zone, settings) values (p_slug, btrim(p_name), p_time_zone, v_settings) returning id into v_club;
  insert into public.club_config_versions (club_id, version, status, time_zone, settings, note, created_by, published_by, published_at)
  values (v_club, 1, 'published', p_time_zone, v_settings, 'New club', (select auth.uid()), (select auth.uid()), now());
  insert into public.exchange_settings (club_id, enabled) values (v_club, false) on conflict (club_id) do nothing;
  if p_add_me then
    insert into public.club_members (club_id, user_id, role) values (v_club, (select auth.uid()), 'admin');
  end if;
  if nullif(btrim(p_admin_email), '') is not null then
    perform public.invite_to_club(v_club, array[p_admin_email], 'admin');
  end if;
  return v_club;
end $$;

-- the platform owner can switch a club's exchange on or off (its admin still can too)
create or replace function public.platform_set_exchange(p_club uuid, p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_platform_owner() then raise exception 'Only the platform owner can do this'; end if;
  perform set_config('app.audit_reason', 'Platform owner turned the exchange ' || case when p_enabled then 'on' else 'off' end, true);
  insert into public.exchange_settings (club_id, enabled) values (p_club, p_enabled)
  on conflict (club_id) do update set enabled = excluded.enabled;
end $$;

-- every club, for the platform owner's list
create or replace function public.platform_clubs()
returns table (id uuid, slug text, name text, time_zone text, created_at timestamptz, members bigint, admins text[],
               pending_invites bigint, exchange_on boolean, game_days bigint, has_course boolean, i_am_member boolean)
language sql stable security definer set search_path = '' as $$
  select c.id, c.slug, c.name, c.time_zone, c.created_at,
         (select count(*) from public.club_members m where m.club_id = c.id),
         array(select trim(p.first_name || ' ' || p.last_name) || ' <' || p.email || '>' from public.club_members m join public.profiles p on p.id = m.user_id
                where m.club_id = c.id and m.role = 'admin' order by p.last_name),
         (select count(*) from public.club_invites i where i.club_id = c.id and i.accepted_at is null),
         coalesce((select enabled from public.exchange_settings e where e.club_id = c.id), false),
         (select count(*) from public.game_series s where s.club_id = c.id and s.active),
         exists (select 1 from public.course_versions v where v.club_id = c.id and v.is_current),
         exists (select 1 from public.club_members m where m.club_id = c.id and m.user_id = (select auth.uid()))
    from public.clubs c where private.is_platform_owner() order by c.created_at;
$$;

-- ------------------------------------------------------------------ a blank club's first game day
-- Formats first (so the day has rules to point at), then days; then formats again to set each day's format.
-- fees default to 0 for a club with nothing to copy.
do $$
declare src text;
begin
  select pg_get_functiondef('private.sync_formats(uuid, jsonb)'::regprocedure) into src;
  src := replace(src, $r$(c ->> 'feeLowNetCents')::bigint, (c ->> 'feeSkinsCents')::bigint, (c ->> 'feeTwosCents')::bigint, (c ->> 'minPlayers')::int,$r$,
                      $r$coalesce((c ->> 'feeLowNetCents')::bigint, 0), coalesce((c ->> 'feeSkinsCents')::bigint, 0), coalesce((c ->> 'feeTwosCents')::bigint, 0), coalesce((c ->> 'minPlayers')::int, 4),$r$);
  if position('coalesce((c ->> ''minPlayers'')::int, 4)' in src) = 0 then raise exception 'sync_formats did not take the change'; end if;
  execute src;

  select pg_get_functiondef('private.sync_game_days(uuid, jsonb)'::regprocedure) into src;
  src := replace(src, $r$  if v_tpl.id is null then raise exception 'Add a course and rules for this club before choosing game days'; end if;$r$,
$r$  if v_tpl.id is null then
    -- a new club: build the first day from its course and the main day's format
    select v.course_id, v.id into v_tpl.course_id, v_tpl.default_course_version_id
      from public.course_versions v where v.club_id = p_club and v.is_current order by v.published_at limit 1;
    if v_tpl.default_course_version_id is null then raise exception 'Add your course first (Admin → Courses), then choose game days'; end if;
    if jsonb_array_length(coalesce(s -> 'formats', '[]')) = 0 then raise exception 'Add at least one format first, then choose game days'; end if;
    perform private.sync_formats(p_club, s - 'game_days');
    select r.id into v_tpl.default_rule_set_id from public.rule_sets r
     where r.club_id = p_club
     order by (r.format_key = (select gd ->> 'format' from jsonb_array_elements(s -> 'game_days') gd where (gd ->> 'day')::int = (s ->> 'main_day')::int)) desc nulls last,
              r.version desc limit 1;
    v_tpl.registration_close_offset := interval '6 hours';
    v_tpl.weeks_ahead := 8;
  end if;$r$);
  if position('a new club: build the first day' in src) = 0 then raise exception 'sync_game_days did not take the change'; end if;
  execute src;
end $$;

revoke all on function private.is_platform_owner() from public, anon;
grant execute on function private.is_platform_owner() to authenticated;
revoke execute on function public.invite_to_club(uuid, text[], public.club_role), public.cancel_club_invite(uuid),
  public.create_club(text, text, text, text, boolean), public.platform_set_exchange(uuid, boolean), public.platform_clubs() from public, anon;
grant execute on function public.invite_to_club(uuid, text[], public.club_role), public.cancel_club_invite(uuid),
  public.create_club(text, text, text, text, boolean), public.platform_set_exchange(uuid, boolean), public.platform_clubs() to authenticated;
