-- Club web addresses. Each club has <short name without dashes>.membersgame.com (scotland-run -> scotlandrun),
-- worked out by the app from its slug; clubs.domains holds any other addresses. membersgame.com itself is the
-- product's own site, not a club.
-- Scotland Run keeps the address everyone installed: pin it so it never depends on which club comes first.
update public.clubs set domains = array(select distinct d from unnest(coalesce(domains, '{}') || array['scotland-run-sunday-game.vercel.app']) d)
 where id = '5c07a1d0-5c07-4a1d-8000-000000000001';

-- two clubs can't share an address: "pine-valley" and "pinevalley" would both be pinevalley.membersgame.com
create unique index clubs_address_name on public.clubs (replace(slug, '-', ''));

do $$
declare src text;
begin
  select pg_get_functiondef('public.create_club(text, text, text, text, boolean)'::regprocedure) into src;
  src := replace(src, $r$  if exists (select 1 from public.clubs where slug = p_slug) then raise exception 'There''s already a club called %', p_slug; end if;$r$,
                      $r$  if exists (select 1 from public.clubs where slug = p_slug or replace(slug, '-', '') = replace(p_slug, '-', '')) then
    raise exception 'There''s already a club at %.membersgame.com', replace(p_slug, '-', '');
  end if;$r$);
  if position('membersgame.com' in src) = 0 then raise exception 'create_club did not take the change'; end if;
  execute src;
end $$;
