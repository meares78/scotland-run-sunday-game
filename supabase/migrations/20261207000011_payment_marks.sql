-- Organizer bookkeeping: who has paid their entry fee and who has been paid out.
-- Record-keeping only: the app never moves money. Everyone can read the marks;
-- only the game's organizer (or an admin) can change them, through the functions below.

create table public.payment_marks (
  game_id uuid not null references public.games (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  entry_paid_at timestamptz,
  entry_paid_by uuid references public.profiles (id),
  paid_out_at timestamptz,
  paid_out_by uuid references public.profiles (id),
  primary key (game_id, user_id)
);
alter table public.payment_marks enable row level security;
create policy "read payment marks" on public.payment_marks for select to authenticated using (true);
grant select on public.payment_marks to authenticated;
create trigger audit_payment_marks after insert or update or delete on public.payment_marks for each row execute function private.audit_row();

create or replace function public.set_entry_paid(p_game uuid, p_user uuid, p_paid boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_game(p_game) then raise exception 'Only the organizer can mark entry fees'; end if;
  if not exists (select 1 from public.registrations where game_id = p_game and user_id = p_user)
     and not exists (select 1 from public.participants where game_id = p_game and user_id = p_user) then
    raise exception 'That golfer isn''t in this game';
  end if;
  insert into public.payment_marks (game_id, user_id, entry_paid_at, entry_paid_by)
  values (p_game, p_user, case when p_paid then now() end, case when p_paid then (select auth.uid()) end)
  on conflict (game_id, user_id) do update
    set entry_paid_at = excluded.entry_paid_at, entry_paid_by = excluded.entry_paid_by;
end $$;

create or replace function public.set_paid_out(p_game uuid, p_user uuid, p_paid boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_game(p_game) then raise exception 'Only the organizer can mark payouts'; end if;
  if not exists (select 1 from public.games where id = p_game and state = 'finalized') then
    raise exception 'Payouts can be marked once results are official';
  end if;
  if not exists (select 1 from public.participants where game_id = p_game and user_id = p_user) then
    raise exception 'That golfer isn''t in this game';
  end if;
  insert into public.payment_marks (game_id, user_id, paid_out_at, paid_out_by)
  values (p_game, p_user, case when p_paid then now() end, case when p_paid then (select auth.uid()) end)
  on conflict (game_id, user_id) do update
    set paid_out_at = excluded.paid_out_at, paid_out_by = excluded.paid_out_by;
end $$;

revoke execute on function public.set_entry_paid(uuid, uuid, boolean) from public, anon;
revoke execute on function public.set_paid_out(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_entry_paid(uuid, uuid, boolean) to authenticated;
grant execute on function public.set_paid_out(uuid, uuid, boolean) to authenticated;
