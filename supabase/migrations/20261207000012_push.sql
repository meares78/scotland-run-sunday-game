-- Push notifications (web push).
-- Devices a golfer has turned alerts on for, per-golfer alert settings, and one guarded function that
-- returns the devices to notify for an event the caller just caused. Sending needs the server's private
-- key, so device addresses alone can't be used to send anything.

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
create policy "own push devices" on public.push_subscriptions for select to authenticated using (user_id = (select auth.uid()));
grant select on public.push_subscriptions to authenticated;

-- Alert categories a golfer has switched off, e.g. {"bets": false}. Missing = on.
alter table public.profiles add column notify_prefs jsonb not null default '{}'::jsonb;

create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Not signed in'; end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values ((select auth.uid()), p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent;
end $$;

-- Removes a device: your own, or one the push service reported as gone (the caller must know its exact address).
create or replace function public.delete_push_subscription(p_endpoint text)
returns void language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint;
$$;

-- Devices to notify for an event the caller just caused. Each event checks the caller is allowed to cause it,
-- skips the caller, and honours each golfer's alert settings.
--   bet        p_ref = bet id: the golfers waiting to answer (offers and counters), or the other players (accept/decline)
--   sign       p_ref = group id: golfers in the group whose submitted card still needs their signature
--   entry_paid p_ref = game id, p_user = golfer: when their entry fee is marked paid
--   paid_out   p_ref = game id, p_user = golfer: when they're marked paid out
create or replace function public.push_targets(p_event text, p_ref uuid, p_user uuid default null)
returns table (user_id uuid, endpoint text, p256dh text, auth text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_users uuid[] := '{}';
  v_cat text;
  b public.bets;
  v_game uuid;
begin
  if v_uid is null then return; end if;
  if p_event = 'bet' then
    v_cat := 'bets';
    select * into b from public.bets where id = p_ref;
    if not found or not (v_uid = any (private.bet_players(b))) then return; end if;
    if b.status = 'offered' then
      v_users := case when b.format = 'better_ball' then b.waiting_on else array[b.awaiting_id] end;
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

revoke execute on function public.save_push_subscription(text, text, text, text) from public, anon;
revoke execute on function public.delete_push_subscription(text) from public, anon;
revoke execute on function public.push_targets(text, uuid, uuid) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;
grant execute on function public.delete_push_subscription(text) to authenticated;
grant execute on function public.push_targets(text, uuid, uuid) to authenticated;
