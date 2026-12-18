-- Email links (password reset, sign-up confirmation) that work on any phone or browser.
-- Supabase's links only finish in the browser that asked for them (it holds a one-time "code verifier").
-- A golfer who asks from the app on their home screen and taps the link in their mail app is in a different
-- browser, and gets "expired or already used". So the app keeps the verifier here under a random id that
-- goes in the link itself, and hands it back once when the link is opened. Kept 24 hours at most.
create table private.email_link_verifiers (
  id uuid primary key,
  verifier text not null check (length(verifier) between 20 and 400),
  created_at timestamptz not null default now()
);
alter table private.email_link_verifiers enable row level security;

create or replace function public.keep_email_link_verifier(p_id uuid, p_verifier text)
returns void language sql security definer set search_path = '' as $$
  delete from private.email_link_verifiers where created_at < now() - interval '24 hours';
  insert into private.email_link_verifiers (id, verifier) values (p_id, p_verifier) on conflict (id) do nothing;
$$;

create or replace function public.take_email_link_verifier(p_id uuid)
returns text language sql security definer set search_path = '' as $$
  delete from private.email_link_verifiers where id = p_id and created_at > now() - interval '24 hours' returning verifier;
$$;

revoke all on function public.keep_email_link_verifier(uuid, text) from public;
revoke all on function public.take_email_link_verifier(uuid) from public;
grant execute on function public.keep_email_link_verifier(uuid, text) to anon, authenticated;
grant execute on function public.take_email_link_verifier(uuid) to anon, authenticated;
