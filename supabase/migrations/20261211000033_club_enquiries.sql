-- "Bring Members Game to your club" enquiries from membersgame.com. Anyone can send one (no sign-in);
-- only the platform owner reads them. Kept even when the email to the owner is sent, so none are lost.
create table public.club_enquiries (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null check (length(name) between 1 and 80),
  email text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 120),
  phone text check (phone is null or length(phone) <= 30),
  club text not null check (length(club) between 1 and 100),
  location text check (location is null or length(location) <= 80),
  players text check (players is null or length(players) <= 30),
  message text check (message is null or length(message) <= 2000),
  emailed boolean not null default false,
  handled boolean not null default false
);
comment on table public.club_enquiries is 'Enquiries from the membersgame.com form. Platform owner only.';
alter table public.club_enquiries enable row level security;
grant select, update (handled) on public.club_enquiries to authenticated;
create policy "platform owner reads enquiries" on public.club_enquiries for select to authenticated using (private.is_platform_owner());
create policy "platform owner marks enquiries handled" on public.club_enquiries for update to authenticated using (private.is_platform_owner());

-- the form: anyone, a few a day per email address at most
create or replace function public.send_club_enquiry(p_name text, p_email text, p_phone text, p_club text, p_location text, p_players text, p_message text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if (select count(*) from public.club_enquiries where lower(email) = lower(btrim(p_email)) and created_at > now() - interval '1 day') >= 3
     or (select count(*) from public.club_enquiries where created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Thanks, we already have your message. We''ll be in touch soon.';
  end if;
  insert into public.club_enquiries (name, email, phone, club, location, players, message)
  values (btrim(p_name), lower(btrim(p_email)), nullif(btrim(p_phone), ''), btrim(p_club), nullif(btrim(p_location), ''),
          nullif(btrim(p_players), ''), nullif(btrim(p_message), ''))
  returning id into v_id;
  return v_id;
end $$;

-- the app marks an enquiry emailed once the email went out (only that flag)
create or replace function public.mark_enquiry_emailed(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.club_enquiries set emailed = true where id = p_id and created_at > now() - interval '5 minutes';
$$;

revoke execute on function public.send_club_enquiry(text, text, text, text, text, text, text), public.mark_enquiry_emailed(uuid) from public;
grant execute on function public.send_club_enquiry(text, text, text, text, text, text, text), public.mark_enquiry_emailed(uuid) to anon, authenticated;
