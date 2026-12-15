-- Club admins (and the platform owner) can make an existing member an admin, or switch an admin back to a member,
-- from the golfer's admin page. A club always keeps at least one active admin. Universal; per club.
create or replace function public.set_member_role(p_club uuid, p_user uuid, p_role public.club_role) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); cur public.club_role;
begin
  if not (private.is_club_admin(p_club) or private.is_platform_owner()) then raise exception 'Only a club admin can change roles'; end if;
  select role into cur from public.club_members where club_id = p_club and user_id = p_user for update;
  if not found then raise exception 'They aren''t a member of this club'; end if;
  if cur = p_role then return; end if;
  if p_role = 'member' and not exists (select 1 from public.club_members where club_id = p_club and role = 'admin' and status = 'active' and user_id <> p_user) then
    raise exception 'The club needs at least one admin. Make someone else an admin first.';
  end if;
  if exists (select 1 from public.profiles where id = p_user and is_guest) then raise exception 'Guests can''t be admins'; end if;
  perform set_config('app.audit_reason', case when p_role = 'admin' then 'Made an admin' else 'No longer an admin' end, true);
  update public.club_members set role = p_role where club_id = p_club and user_id = p_user;
  perform analytics.emit('member_role_changed', 'role:' || p_club || ':' || p_user || ':' || extract(epoch from now())::bigint, p_club, null, null,
    jsonb_build_object('role', p_role), now(), 'server', v_uid, 'member_list');
end $$;
revoke all on function public.set_member_role(uuid, uuid, public.club_role) from public, anon;
grant execute on function public.set_member_role(uuid, uuid, public.club_role) to authenticated;

insert into analytics.event_registry (name, category, source, meaningful, organizer, feature_key, required_props, description) values
('member_role_changed', 'admin', 'server', true, true, 'member_list', '{}', 'An admin made a member an admin, or an admin a member.')
on conflict (name) do nothing;
update analytics.features set use_events = (select array_agg(distinct e) from unnest(use_events || '{member_role_changed}'::text[]) e) where key = 'member_list';
