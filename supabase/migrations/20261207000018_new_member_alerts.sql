-- Admin alert when someone joins: once when the account is created, once when they first save their profile.
alter table public.profiles add column profile_completed_at timestamptz;
update public.profiles set profile_completed_at = coalesce(updated_at, now()) where profile_completed_at is null;  -- existing members count as set up

-- First profile save: returns true only the first time, so the "profile set up" alert is sent once.
create or replace function public.mark_profile_complete()
returns boolean language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.profiles set profile_completed_at = now() where id = (select auth.uid()) and profile_completed_at is null;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke execute on function public.mark_profile_complete() from public, anon;
grant execute on function public.mark_profile_complete() to authenticated;

create or replace function public.push_targets(p_event text, p_ref uuid, p_user uuid default null)
returns table (user_id uuid, endpoint text, p256dh text, auth text)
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
    if not found then return; end if;
    -- a party, an admin/organizer, or anyone whose action just changed it (e.g. a refresh that expired it)
    if not (v_uid in (o.creator_id, o.taker_id) or private.is_admin() or private.can_manage_game(o.game_id)
            or exists (select 1 from public.exchange_events ev where ev.offer_id = o.id and ev.at > now() - interval '2 minutes')) then
      return;
    end if;
    v_users := array_remove(array[o.creator_id, o.taker_id], null);
  elsif p_event = 'new_member' then
    -- a golfer telling the admins they just joined / set up their profile: only about yourself, only when new
    v_cat := 'members';
    if p_ref <> v_uid or not exists (select 1 from public.profiles where id = v_uid and created_at > now() - interval '7 days') then return; end if;
    select coalesce(array_agg(a.user_id), '{}') into v_users from public.app_admins a;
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
