-- Pricing page enquiries (membersgame.com/pricing). Additive only: new nullable columns on club_enquiries, a new
-- form function beside send_club_enquiry (which the homepage form keeps using), and an analytics outcome event for
-- every enquiry actually saved. No change to members, games, scores, bets or auth.

alter table public.club_enquiries
  add column first_name text check (first_name is null or length(first_name) <= 40),
  add column last_name text check (last_name is null or length(last_name) <= 40),
  add column role text check (role is null or length(role) <= 60),
  add column games text check (games is null or length(games) <= 20),
  -- plan keys live in src/lib/pricing.ts, so only the shape is checked here
  add column plan text check (plan is null or plan ~ '^[a-z_]{1,30}$'),
  add column founding_interest boolean not null default false,
  add column intent text check (intent is null or intent in ('get_started', 'demo', 'waitlist', 'founding', 'general')),
  add column source text not null default 'welcome' check (source in ('welcome', 'pricing'));
comment on column public.club_enquiries.plan is 'Plan chosen on the pricing form (game, club, club_pro, not_sure).';
comment on column public.club_enquiries.intent is 'Which button brought them to the form (demo, waitlist, founding...).';
comment on column public.club_enquiries.source is 'welcome = homepage form, pricing = pricing page form.';

create or replace function public.send_pricing_enquiry(
  p_first_name text, p_last_name text, p_email text, p_phone text, p_club text, p_location text, p_role text,
  p_players text, p_games text, p_plan text, p_founding boolean, p_intent text, p_message text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  -- same limits as the homepage form, counted together
  if (select count(*) from public.club_enquiries where lower(email) = lower(btrim(p_email)) and created_at > now() - interval '1 day') >= 3
     or (select count(*) from public.club_enquiries where created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Thanks, we already have your message. We''ll be in touch soon.';
  end if;
  insert into public.club_enquiries (name, first_name, last_name, email, phone, club, location, role, players, games, plan,
                                     founding_interest, intent, message, source)
  values (left(btrim(btrim(p_first_name) || ' ' || btrim(p_last_name)), 80), btrim(p_first_name), btrim(p_last_name),
          lower(btrim(p_email)), nullif(btrim(p_phone), ''), btrim(p_club), nullif(btrim(p_location), ''),
          nullif(btrim(p_role), ''), nullif(btrim(p_players), ''), nullif(btrim(p_games), ''), nullif(btrim(p_plan), ''),
          coalesce(p_founding, false), nullif(btrim(p_intent), ''), nullif(btrim(p_message), ''), 'pricing')
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.send_pricing_enquiry(text, text, text, text, text, text, text, text, text, text, boolean, text, text) from public;
grant execute on function public.send_pricing_enquiry(text, text, text, text, text, text, text, text, text, text, boolean, text, text) to anon, authenticated;

-- ------------------------------------------------------------------ analytics: an enquiry saved (the outcome, not the tap)
insert into analytics.event_registry (name, category, source, meaningful, organizer, feature_key, required_props, description) values
('club_enquiry_received', 'platform', 'server', false, false, null, '{source}',
 'An enquiry from membersgame.com was saved (homepage or pricing form). Props: source, plan, intent, founding. No names or contact details.')
on conflict (name) do nothing;

create or replace function analytics.t_club_enquiries() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.emit('club_enquiry_received', 'enquiry:' || new.id, null, null, null,
    jsonb_strip_nulls(jsonb_build_object('source', new.source, 'plan', new.plan, 'intent', new.intent, 'founding', new.founding_interest)),
    new.created_at);
  return null;
end $$;
create trigger zz_analytics after insert on public.club_enquiries for each row execute function analytics.t_club_enquiries();
