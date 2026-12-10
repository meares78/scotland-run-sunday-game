-- Members-only sign-up.
--   clubs.join_mode: 'open' (anyone signing up at the club's address joins, as before) or 'list' (only people on
--   the club's member list join; everyone else sends a join request an admin approves or declines).
--   club_roster: the club's member list, imported from its roster export (name, email, phone). Re-importing replaces
--   it; nobody is removed from the club automatically (the admin sees who isn't on the list). Admins only.
--   join_requests: sign-ups (or signed-in golfers) not on the list, waiting for an admin.
-- Email invites (club_invites) still let someone straight in, whatever the mode.

alter table public.clubs add column join_mode text not null default 'open' check (join_mode in ('open', 'list'));
comment on column public.clubs.join_mode is 'open = anyone signing up joins; list = only the member list (others request to join).';

create table public.club_roster (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs (id) on delete cascade,
  first_name text not null default '',
  last_name text not null default '',
  email text check (email is null or email = lower(btrim(email))),
  phone text check (phone is null or phone ~ '^\d{10}$'),
  imported_at timestamptz not null default now()
);
create index club_roster_email on public.club_roster (club_id, email) where email is not null;
create index club_roster_phone on public.club_roster (club_id, phone) where phone is not null;
comment on table public.club_roster is 'The club''s member list (from its roster export). Admins only.';
alter table public.club_roster enable row level security;
grant select on public.club_roster to authenticated;
create policy "club admins read the member list" on public.club_roster for select to authenticated using (private.is_club_admin(club_id));

create type public.join_request_status as enum ('pending', 'approved', 'declined');
create table public.join_requests (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  status public.join_request_status not null default 'pending',
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.profiles (id),
  unique (club_id, user_id)
);
comment on table public.join_requests is 'People not on a members-only club''s list, waiting for an admin.';
alter table public.join_requests enable row level security;
grant select on public.join_requests to authenticated;
create policy "own request, or club admins" on public.join_requests for select to authenticated
  using (user_id = (select auth.uid()) or private.is_club_admin(club_id));

-- admins can see who is asking (they share no club yet)
create or replace function private.visible_profile(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = p_user and p.is_guest and private.is_member(p.guest_club_id))
      or exists (select 1 from public.club_former_members f where f.user_id = p_user and private.is_member(f.club_id))
      or exists (select 1 from public.join_requests r where r.user_id = p_user and private.is_club_admin(r.club_id));
$$;

create or replace function private.on_member_list(p_club uuid, p_email text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.club_roster where club_id = p_club and email = lower(btrim(p_email)));
$$;

-- join a club, or ask to: the one place that decides (sign-up and "request to join" both use it)
create or replace function private.join_or_request(p_club uuid, p_user uuid, p_email text) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.club_members where club_id = p_club and user_id = p_user) then return 'member'; end if;
  if (select join_mode from public.clubs where id = p_club) = 'open' or private.on_member_list(p_club, p_email) then
    insert into public.club_members (club_id, user_id) values (p_club, p_user) on conflict do nothing;
    update public.join_requests set status = 'approved', decided_at = now() where club_id = p_club and user_id = p_user and status = 'pending';
    return 'member';
  end if;
  insert into public.join_requests (club_id, user_id) values (p_club, p_user)
  on conflict (club_id, user_id) do update set status = 'pending', created_at = now(), decided_at = null, decided_by = null
    where join_requests.status <> 'pending';
  return 'requested';
end $$;

-- sign-up: invites first (as before), then the club's own rule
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
    perform private.join_or_request(v_club, new.id, coalesce(new.email, ''));
  end if;
  return new;
end $$;

-- a signed-in golfer who isn't in the club (e.g. signed up elsewhere, or was declined): ask again
create or replace function public.request_to_join(p_club uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_user uuid := (select auth.uid());
begin
  if v_user is null then raise exception 'Please sign in'; end if;
  if exists (select 1 from public.club_former_members where club_id = p_club and user_id = v_user)
     and not private.on_member_list(p_club, (select email from public.profiles where id = v_user)) then
    -- removed by an admin: they can ask, but it always goes to an admin
    insert into public.join_requests (club_id, user_id) values (p_club, v_user)
    on conflict (club_id, user_id) do update set status = 'pending', created_at = now(), decided_at = null, decided_by = null;
    return 'requested';
  end if;
  return private.join_or_request(p_club, v_user, (select email from public.profiles where id = v_user));
end $$;

create or replace function public.decide_join_request(p_request uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.join_requests;
begin
  select * into r from public.join_requests where id = p_request for update;
  if not found or not private.is_club_admin(r.club_id) then raise exception 'Only a club admin can do this'; end if;
  if r.status <> 'pending' then raise exception 'Already decided'; end if;
  perform set_config('app.audit_reason', case when p_approve then 'Join request approved' else 'Join request declined' end, true);
  update public.join_requests set status = case when p_approve then 'approved'::public.join_request_status else 'declined'::public.join_request_status end,
         decided_at = now(), decided_by = (select auth.uid()) where id = p_request;
  if p_approve then
    insert into public.club_members (club_id, user_id) values (r.club_id, r.user_id) on conflict do nothing;
  end if;
end $$;

create or replace function public.set_join_mode(p_club uuid, p_mode text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (private.is_club_admin(p_club) or private.is_platform_owner()) then raise exception 'Only a club admin can do this'; end if;
  if p_mode not in ('open', 'list') then raise exception 'Unknown mode %', p_mode; end if;
  if p_mode = 'list' and not exists (select 1 from public.club_roster where club_id = p_club) then
    raise exception 'Import your member list first';
  end if;
  perform set_config('app.audit_reason', 'Sign-up: ' || case when p_mode = 'list' then 'members only' else 'anyone' end, true);
  update public.clubs set join_mode = p_mode where id = p_club;
end $$;

-- replace the member list with a new import. p_rows = [{first, last, email, phone}]. Nobody is removed from the
-- club: golfers whose email isn't on the new list are counted (and listed for the admin on the Member list page).
create or replace function public.import_member_list(p_club uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_before int;
  v_now int;
  v_dropped int;
begin
  if not private.is_club_admin(p_club) then raise exception 'Only a club admin can import the member list'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'The list is empty'; end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'At most 5,000 people'; end if;
  select count(*) into v_before from public.club_roster where club_id = p_club;
  perform set_config('app.audit_reason', 'Member list imported', true);
  -- the list is a snapshot of the club's export: replace it
  delete from public.club_roster where club_id = p_club;
  insert into public.club_roster (club_id, first_name, last_name, email, phone)
  select p_club, first_name, last_name,
         case when email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then email end,
         case when phone ~ '^\d{10}$' then phone end
    from (select coalesce(btrim(x ->> 'first'), '') as first_name, coalesce(btrim(x ->> 'last'), '') as last_name,
                 nullif(lower(btrim(x ->> 'email')), '') as email,
                 nullif(right(regexp_replace(coalesce(x ->> 'phone', ''), '\D', '', 'g'), 10), '') as phone
            from jsonb_array_elements(p_rows) x) i
   where not (first_name = '' and last_name = '' and email is null);
  select count(*) into v_now from public.club_roster where club_id = p_club;
  -- golfers in the club who aren't on the new list (by email)
  select count(*) into v_dropped from public.club_members m join public.profiles p on p.id = m.user_id
   where m.club_id = p_club and not exists (select 1 from public.club_roster r where r.club_id = p_club and r.email = lower(p.email));
  -- anyone waiting whose email is now on the list gets in
  insert into public.club_members (club_id, user_id)
  select q.club_id, q.user_id from public.join_requests q join public.profiles p on p.id = q.user_id
   where q.club_id = p_club and q.status = 'pending' and private.on_member_list(p_club, p.email)
  on conflict do nothing;
  update public.join_requests q set status = 'approved', decided_at = now(), decided_by = (select auth.uid())
    from public.profiles p where p.id = q.user_id and q.club_id = p_club and q.status = 'pending' and private.on_member_list(p_club, p.email);
  return jsonb_build_object('before', v_before, 'now', v_now, 'golfers_not_on_list', v_dropped);
end $$;

revoke all on function private.on_member_list(uuid, text), private.join_or_request(uuid, uuid, text) from public, anon;
revoke execute on function public.request_to_join(uuid), public.decide_join_request(uuid, boolean), public.set_join_mode(uuid, text),
  public.import_member_list(uuid, jsonb) from public, anon;
grant execute on function public.request_to_join(uuid), public.decide_join_request(uuid, boolean), public.set_join_mode(uuid, text),
  public.import_member_list(uuid, jsonb) to authenticated;
