-- Suspend / remove members, and guests.
--
-- Members: club_members.status active | suspended. A suspended member can't see the club or sign up (reversible).
-- Removing deletes the membership but keeps history: past results, cards and bets still show their name
-- (club_former_members keeps their profile visible to the club). Their open sign-ups are withdrawn and bets on
-- unplayed games cancelled; phone, Venmo and GHIN are wiped if they're in no other club.
--
-- Guests: a profile with no sign-in (profiles.is_guest), brought by a member (guest_of) to one club
-- (guest_club_id). A guest plays the main game only: never in bets (so never on the exchange), never an organizer or
-- scorekeeper, and left out of the season standings (in the app). Guests pay and are paid directly.

-- ------------------------------------------------------------------ members: status
create type public.member_status as enum ('active', 'suspended');
alter table public.club_members add column status public.member_status not null default 'active';
alter table public.club_members add column status_note text check (status_note is null or length(status_note) <= 300);
alter table public.club_members add column status_changed_at timestamptz;
alter table public.club_members add column status_changed_by uuid references public.profiles (id);

create table public.club_former_members (
  club_id uuid not null references public.clubs (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  removed_at timestamptz not null default now(),
  removed_by uuid references public.profiles (id),
  reason text check (reason is null or length(reason) <= 300),
  primary key (club_id, user_id)
);
comment on table public.club_former_members is 'People removed from a club. Their name stays on the club''s history.';
alter table public.club_former_members enable row level security;
grant select on public.club_former_members to authenticated;
create policy "club admins see former members" on public.club_former_members for select to authenticated using (private.is_club_admin(club_id));

-- active members only: a suspended member reads and does nothing in the club
create or replace function private.is_member(p_club uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.club_members where club_id = p_club and user_id = (select auth.uid()) and status = 'active');
$$;
create or replace function private.is_club_admin(p_club uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.club_members where club_id = p_club and user_id = (select auth.uid()) and role = 'admin' and status = 'active');
$$;
create or replace function private.user_in_club(p_club uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.club_members where club_id = p_club and user_id = p_user and status = 'active');
$$;

-- ------------------------------------------------------------------ guests
-- guests have no sign-in, so a profile no longer has to be a login. Real accounts still come from sign-up.
alter table public.profiles drop constraint profiles_id_fkey;
alter table public.profiles add column is_guest boolean not null default false;
alter table public.profiles add column guest_of uuid references public.profiles (id) on delete set null;
alter table public.profiles add column guest_club_id uuid references public.clubs (id) on delete cascade;
alter table public.profiles add constraint guest_shape check (is_guest = (guest_club_id is not null));
alter table public.profiles alter column id set default gen_random_uuid();
create index profiles_guests on public.profiles (guest_club_id, guest_of) where is_guest;
comment on column public.profiles.is_guest is 'A guest: no sign-in, plays the main game only (no bets, no exchange, no season).';

-- every non-guest profile is a real login (what the dropped foreign key used to guarantee)
create or replace function private.profile_is_login() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not new.is_guest and not exists (select 1 from auth.users where id = new.id) then
    raise exception 'A golfer profile needs an account (guests excepted)';
  end if;
  return new;
end $$;
create trigger ab_login before insert on public.profiles for each row execute function private.profile_is_login();
-- deleting an account still removes its profile
create or replace function private.drop_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.profiles where id = old.id and not is_guest;
  return old;
end $$;
create trigger on_auth_user_deleted after delete on auth.users for each row execute function private.drop_profile();

-- club members (and admins of the guest's club) can see guests' names; anyone sees former members of their club
create or replace function private.visible_profile(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = p_user and p.is_guest and private.is_member(p.guest_club_id))
      or exists (select 1 from public.club_former_members f where f.user_id = p_user and private.is_member(f.club_id));
$$;
alter policy "read profiles" on public.profiles using (id = (select auth.uid()) or private.shares_club(id) or private.visible_profile(id));

-- a guest may be in their own club's games (sign-ups and the field), nothing else
create or replace function private.require_club_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if private.user_in_club(new.club_id, new.user_id) then return new; end if;
  if tg_table_name in ('registrations', 'participants')
     and exists (select 1 from public.profiles where id = new.user_id and is_guest and guest_club_id = new.club_id) then
    return new;
  end if;
  raise exception 'That golfer isn''t a member of this club';
end $$;

-- guests are never in a bet (and so never on the exchange)
create or replace function private.no_guest_bets() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.profiles where is_guest and id in (new.proposer_id, new.opponent_id, new.proposer_partner_id, new.opponent_partner_id)) then
    raise exception 'Guests can''t be in bets';
  end if;
  return new;
end $$;
create trigger ab_no_guests before insert or update of proposer_id, opponent_id, proposer_partner_id, opponent_partner_id on public.bets
  for each row execute function private.no_guest_bets();

-- a member brings a guest to a game (while sign-ups are open); the organizer or an admin can add one any time before
-- the game is over. Same sponsor + same name reuses the guest (their handicap is updated).
create or replace function public.add_guest(p_game uuid, p_first text, p_last text, p_index numeric, p_tee text default null, p_for uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  v_me uuid := (select auth.uid());
  v_sponsor uuid := coalesce(p_for, (select auth.uid()));
  v_manage boolean;
  v_guest uuid;
begin
  select * into g from public.games where id = p_game for update;
  if not found or not private.is_member(g.club_id) then raise exception 'Game not found'; end if;
  v_manage := private.can_manage_game(p_game);
  if v_sponsor <> v_me and not v_manage then raise exception 'Only the organizer can add a guest for someone else'; end if;
  if not private.user_in_club(g.club_id, v_sponsor) then raise exception 'A guest has to come with a member'; end if;
  if g.state in ('finalized', 'cancelled') or g.finalized_at is not null then raise exception 'This game is over'; end if;
  if not v_manage and (g.state <> 'registration_open' or g.registration_closes_at <= now()) then
    raise exception 'Sign-ups are closed. Ask the organizer to add your guest.';
  end if;
  if not v_manage and not exists (select 1 from public.registrations where game_id = p_game and user_id = v_me and status = 'registered') then
    raise exception 'Sign up yourself first, then bring your guest';
  end if;
  if coalesce(btrim(p_first), '') = '' or coalesce(btrim(p_last), '') = '' then raise exception 'Enter the guest''s first and last name'; end if;
  if length(p_first) > 40 or length(p_last) > 40 then raise exception 'That name is too long'; end if;
  if p_index is null or p_index < -10 or p_index > 54 then raise exception 'Enter the guest''s Handicap Index (+10 to 54)'; end if;
  if (select count(*) from public.registrations r join public.profiles p on p.id = r.user_id
       where r.game_id = p_game and r.status = 'registered' and p.is_guest and p.guest_of = v_sponsor) >= 3 then
    raise exception 'That''s 3 guests already';
  end if;

  perform set_config('app.audit_reason', 'Guest added', true);
  select id into v_guest from public.profiles
   where is_guest and guest_club_id = g.club_id and guest_of = v_sponsor
     and lower(first_name) = lower(btrim(p_first)) and lower(last_name) = lower(btrim(p_last));
  if v_guest is null then
    insert into public.profiles (first_name, last_name, email, handicap_index, preferred_tee_name, is_guest, guest_of, guest_club_id)
    values (btrim(p_first), btrim(p_last), '', round(p_index, 1), nullif(btrim(p_tee), ''), true, v_sponsor, g.club_id)
    returning id into v_guest;
  else
    update public.profiles set handicap_index = round(p_index, 1), preferred_tee_name = coalesce(nullif(btrim(p_tee), ''), preferred_tee_name) where id = v_guest;
  end if;

  insert into public.registrations (game_id, user_id, added_by, group_note)
  values (p_game, v_guest, v_me, 'Guest of ' || (select trim(first_name || ' ' || last_name) from public.profiles where id = v_sponsor))
  on conflict (game_id, user_id) do update set status = 'registered', withdrawn_at = null;
  -- the field is already locked: put them straight in it
  if g.state <> 'registration_open' then
    insert into public.participants (game_id, user_id) values (p_game, v_guest)
    on conflict (game_id, user_id) do update set status = 'active';
  end if;
  return v_guest;
end $$;

-- take a guest out: their member (while sign-ups are open) or the organizer
create or replace function public.remove_guest(p_game uuid, p_guest uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare g public.games; p public.profiles;
begin
  select * into g from public.games where id = p_game;
  select * into p from public.profiles where id = p_guest;
  if g.id is null or p.id is null or not p.is_guest or p.guest_club_id <> g.club_id then raise exception 'Guest not found'; end if;
  if not (private.can_manage_game(p_game) or (p.guest_of = (select auth.uid()) and g.state = 'registration_open' and private.is_member(g.club_id))) then
    raise exception 'Only the member who brought them or the organizer can take a guest out';
  end if;
  if g.finalized_at is not null then raise exception 'This game is over'; end if;
  perform set_config('app.audit_reason', 'Guest removed', true);
  update public.registrations set status = 'withdrawn', withdrawn_at = now() where game_id = p_game and user_id = p_guest;
  update public.participants set status = 'withdrawn' where game_id = p_game and user_id = p_guest;
  delete from public.group_members where game_id = p_game and user_id = p_guest;
end $$;

-- ------------------------------------------------------------------ admin: suspend / reinstate / remove
create or replace function public.set_member_status(p_club uuid, p_user uuid, p_suspend boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.club_members;
begin
  if not private.is_club_admin(p_club) then raise exception 'Only a club admin can do this'; end if;
  if p_user = (select auth.uid()) then raise exception 'You can''t suspend yourself'; end if;
  select * into m from public.club_members where club_id = p_club and user_id = p_user for update;
  if not found then raise exception 'They''re not a member of this club'; end if;
  if p_suspend and m.role = 'admin' and (select count(*) from public.club_members where club_id = p_club and role = 'admin' and status = 'active') <= 1 then
    raise exception 'They''re the only admin';
  end if;
  perform set_config('app.audit_reason', case when p_suspend then 'Suspended' else 'Reinstated' end || coalesce(': ' || nullif(btrim(p_note), ''), ''), true);
  update public.club_members
     set status = case when p_suspend then 'suspended'::public.member_status else 'active'::public.member_status end,
         status_note = nullif(btrim(p_note), ''), status_changed_at = now(), status_changed_by = (select auth.uid())
   where club_id = p_club and user_id = p_user;
  if p_suspend then perform private.leave_open_games(p_club, p_user); end if;
end $$;

-- withdraw from games still open for sign-up, and call off bets on games not played yet
create or replace function private.leave_open_games(p_club uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.registrations r set status = 'withdrawn', withdrawn_at = now()
    from public.games g
   where g.id = r.game_id and g.club_id = p_club and r.user_id = p_user and r.status = 'registered'
     and g.state = 'registration_open' and g.finalized_at is null;
  update public.organizer_assignments o set active = false
    from public.games g
   where g.id = o.game_id and g.club_id = p_club and o.user_id = p_user and o.active and g.state = 'registration_open';
  update public.bets b set status = 'cancelled'
    from public.games g
   where g.id = b.game_id and g.club_id = p_club and g.finalized_at is null and b.status in ('offered', 'accepted')
     and p_user in (b.proposer_id, b.opponent_id, b.proposer_partner_id, b.opponent_partner_id);
end $$;

create or replace function public.remove_member(p_club uuid, p_user uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.club_members;
begin
  if not private.is_club_admin(p_club) then raise exception 'Only a club admin can do this'; end if;
  if p_user = (select auth.uid()) then raise exception 'You can''t remove yourself'; end if;
  select * into m from public.club_members where club_id = p_club and user_id = p_user for update;
  if not found then raise exception 'They''re not a member of this club'; end if;
  if m.role = 'admin' and (select count(*) from public.club_members where club_id = p_club and role = 'admin' and status = 'active') <= 1 then
    raise exception 'They''re the only admin';
  end if;
  perform set_config('app.audit_reason', 'Removed from club' || coalesce(': ' || nullif(btrim(p_reason), ''), ''), true);
  perform private.leave_open_games(p_club, p_user);
  insert into public.club_former_members (club_id, user_id, removed_by, reason)
  values (p_club, p_user, (select auth.uid()), nullif(btrim(p_reason), ''))
  on conflict (club_id, user_id) do update set removed_at = now(), removed_by = excluded.removed_by, reason = excluded.reason;
  delete from public.club_members where club_id = p_club and user_id = p_user;
  delete from public.club_invites where club_id = p_club and accepted_by = p_user;
  delete from public.push_subscriptions where user_id = p_user and not exists (select 1 from public.club_members where user_id = p_user);
  -- in no other club: wipe contact details (the name stays on history)
  if not exists (select 1 from public.club_members where user_id = p_user) then
    update public.profiles set phone = null, venmo_handle = null, ghin_number = null, avatar_url = null where id = p_user;
  end if;
end $$;

-- re-inviting a removed golfer brings them back
create or replace function private.forget_former() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.club_former_members where club_id = new.club_id and user_id = new.user_id;
  return new;
end $$;
create trigger forget_former after insert on public.club_members for each row execute function private.forget_former();

revoke all on function private.visible_profile(uuid), private.leave_open_games(uuid, uuid), private.no_guest_bets(),
  private.profile_is_login(), private.drop_profile(), private.forget_former() from public, anon;
grant execute on function private.visible_profile(uuid) to authenticated;
revoke execute on function public.add_guest(uuid, text, text, numeric, text, uuid), public.remove_guest(uuid, uuid),
  public.set_member_status(uuid, uuid, boolean, text), public.remove_member(uuid, uuid, text) from public, anon;
grant execute on function public.add_guest(uuid, text, text, numeric, text, uuid), public.remove_guest(uuid, uuid),
  public.set_member_status(uuid, uuid, boolean, text), public.remove_member(uuid, uuid, text) to authenticated;
