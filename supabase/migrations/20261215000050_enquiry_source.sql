-- Where membersgame.com visitors come from. Additive: source columns on club_enquiries; both enquiry functions take
-- an optional p_attribution (old callers keep working); the enquiry event carries the source; a new app event,
-- visit_attributed, for visits from another site or a tagged link. Only hosts and link tags: no full URLs, no
-- personal details. No change to members, games, scores, bets or auth.

alter table public.club_enquiries
  add column referrer_host text check (referrer_host is null or referrer_host ~ '^[a-z0-9.-]{1,100}$'),
  add column utm_source text check (utm_source is null or utm_source ~ '^[a-z0-9._-]{1,60}$'),
  add column utm_medium text check (utm_medium is null or utm_medium ~ '^[a-z0-9._-]{1,60}$'),
  add column utm_campaign text check (utm_campaign is null or utm_campaign ~ '^[a-z0-9._-]{1,60}$');
comment on column public.club_enquiries.referrer_host is 'Site that linked the visitor here (host only), within 30 days of the enquiry.';

-- the same checks as the columns; anything that doesn't fit is dropped rather than refusing the enquiry
create or replace function private.enquiry_source(p jsonb, k text, pat text) returns text
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p -> k) = 'string' and (p ->> k) ~ pat then p ->> k end
$$;

drop function public.send_club_enquiry(text, text, text, text, text, text, text);
create function public.send_club_enquiry(p_name text, p_email text, p_phone text, p_club text, p_location text, p_players text,
                                         p_message text, p_attribution jsonb default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if (select count(*) from public.club_enquiries where lower(email) = lower(btrim(p_email)) and created_at > now() - interval '1 day') >= 3
     or (select count(*) from public.club_enquiries where created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Thanks, we already have your message. We''ll be in touch soon.';
  end if;
  insert into public.club_enquiries (name, email, phone, club, location, players, message, referrer_host, utm_source, utm_medium, utm_campaign)
  values (btrim(p_name), lower(btrim(p_email)), nullif(btrim(p_phone), ''), btrim(p_club), nullif(btrim(p_location), ''),
          nullif(btrim(p_players), ''), nullif(btrim(p_message), ''),
          private.enquiry_source(p_attribution, 'referrer_host', '^[a-z0-9.-]{1,100}$'),
          private.enquiry_source(p_attribution, 'utm_source', '^[a-z0-9._-]{1,60}$'),
          private.enquiry_source(p_attribution, 'utm_medium', '^[a-z0-9._-]{1,60}$'),
          private.enquiry_source(p_attribution, 'utm_campaign', '^[a-z0-9._-]{1,60}$'))
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.send_club_enquiry(text, text, text, text, text, text, text, jsonb) from public;
grant execute on function public.send_club_enquiry(text, text, text, text, text, text, text, jsonb) to anon, authenticated;

drop function public.send_pricing_enquiry(text, text, text, text, text, text, text, text, text, text, boolean, text, text);
create function public.send_pricing_enquiry(
  p_first_name text, p_last_name text, p_email text, p_phone text, p_club text, p_location text, p_role text,
  p_players text, p_games text, p_plan text, p_founding boolean, p_intent text, p_message text, p_attribution jsonb default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if (select count(*) from public.club_enquiries where lower(email) = lower(btrim(p_email)) and created_at > now() - interval '1 day') >= 3
     or (select count(*) from public.club_enquiries where created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Thanks, we already have your message. We''ll be in touch soon.';
  end if;
  insert into public.club_enquiries (name, first_name, last_name, email, phone, club, location, role, players, games, plan,
                                     founding_interest, intent, message, source, referrer_host, utm_source, utm_medium, utm_campaign)
  values (left(btrim(btrim(p_first_name) || ' ' || btrim(p_last_name)), 80), btrim(p_first_name), btrim(p_last_name),
          lower(btrim(p_email)), nullif(btrim(p_phone), ''), btrim(p_club), nullif(btrim(p_location), ''),
          nullif(btrim(p_role), ''), nullif(btrim(p_players), ''), nullif(btrim(p_games), ''), nullif(btrim(p_plan), ''),
          coalesce(p_founding, false), nullif(btrim(p_intent), ''), nullif(btrim(p_message), ''), 'pricing',
          private.enquiry_source(p_attribution, 'referrer_host', '^[a-z0-9.-]{1,100}$'),
          private.enquiry_source(p_attribution, 'utm_source', '^[a-z0-9._-]{1,60}$'),
          private.enquiry_source(p_attribution, 'utm_medium', '^[a-z0-9._-]{1,60}$'),
          private.enquiry_source(p_attribution, 'utm_campaign', '^[a-z0-9._-]{1,60}$'))
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.send_pricing_enquiry(text, text, text, text, text, text, text, text, text, text, boolean, text, text, jsonb) from public;
grant execute on function public.send_pricing_enquiry(text, text, text, text, text, text, text, text, text, text, boolean, text, text, jsonb) to anon, authenticated;

-- ------------------------------------------------------------------ analytics
create or replace function analytics.t_club_enquiries() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform analytics.emit('club_enquiry_received', 'enquiry:' || new.id, null, null, null,
    jsonb_strip_nulls(jsonb_build_object('source', new.source, 'plan', new.plan, 'intent', new.intent, 'founding', new.founding_interest,
      'referrer_host', new.referrer_host, 'utm_source', new.utm_source, 'utm_medium', new.utm_medium, 'utm_campaign', new.utm_campaign)),
    new.created_at);
  return null;
end $$;

update analytics.event_registry
   set description = 'An enquiry from membersgame.com was saved (homepage or pricing form). Props: source, plan, intent, founding, and where the visitor came from (referrer_host, utm_source/medium/campaign). No names or contact details.'
 where name = 'club_enquiry_received';

insert into analytics.event_registry (name, category, source, meaningful, organizer, feature_key, required_props, description) values
('visit_attributed', 'navigation', 'client', false, false, null, '{landing}',
 'A page load that came from another site or a tagged link. Props: landing (screen), referrer_host (host only), utm_source/medium/campaign. Counted once per source per 30 minutes.')
on conflict (name) do nothing;
