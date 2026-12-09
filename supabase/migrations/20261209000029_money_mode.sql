-- How a club shows amounts: 'money' (dollars, paid between golfers outside the app) or 'credits' (play credits,
-- nothing to pay). Platform-level: only the platform owner changes it. Scotland Run stays in dollars; new clubs
-- start in credits. The app never holds or moves money in either mode.
alter table public.clubs add column money_mode text not null default 'money' check (money_mode in ('money', 'credits'));
comment on column public.clubs.money_mode is 'money = dollars paid between golfers (outside the app); credits = play credits. Platform owner only.';

create or replace function public.platform_set_money_mode(p_club uuid, p_mode text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_platform_owner() then raise exception 'Only the platform owner can do this'; end if;
  if p_mode not in ('money', 'credits') then raise exception 'Unknown mode %', p_mode; end if;
  perform set_config('app.audit_reason', 'Amounts shown as ' || p_mode, true);
  update public.clubs set money_mode = p_mode where id = p_club;
end $$;

-- new clubs start in credits
do $$
declare src text;
begin
  select pg_get_functiondef('public.create_club(text, text, text, text, boolean)'::regprocedure) into src;
  src := replace(src, $r$insert into public.clubs (slug, name, time_zone, settings) values (p_slug, btrim(p_name), p_time_zone, v_settings)$r$,
                      $r$insert into public.clubs (slug, name, time_zone, settings, money_mode) values (p_slug, btrim(p_name), p_time_zone, v_settings, 'credits')$r$);
  if position('''credits''' in src) = 0 then raise exception 'create_club did not take the change'; end if;
  execute src;
end $$;

drop function public.platform_clubs();
create function public.platform_clubs()
returns table (id uuid, slug text, name text, time_zone text, created_at timestamptz, members bigint, admins text[],
               pending_invites bigint, exchange_on boolean, game_days bigint, has_course boolean, i_am_member boolean, money_mode text)
language sql stable security definer set search_path = '' as $$
  select c.id, c.slug, c.name, c.time_zone, c.created_at,
         (select count(*) from public.club_members m where m.club_id = c.id),
         array(select trim(p.first_name || ' ' || p.last_name) || ' <' || p.email || '>' from public.club_members m join public.profiles p on p.id = m.user_id
                where m.club_id = c.id and m.role = 'admin' order by p.last_name),
         (select count(*) from public.club_invites i where i.club_id = c.id and i.accepted_at is null),
         coalesce((select enabled from public.exchange_settings e where e.club_id = c.id), false),
         (select count(*) from public.game_series s where s.club_id = c.id and s.active),
         exists (select 1 from public.course_versions v where v.club_id = c.id and v.is_current),
         exists (select 1 from public.club_members m where m.club_id = c.id and m.user_id = (select auth.uid())),
         c.money_mode
    from public.clubs c where private.is_platform_owner() order by c.created_at;
$$;

-- entry-fee messages say amounts, not dollars (a club may be in credits)
do $$
declare src text;
begin
  select pg_get_functiondef('private.check_club_rules(jsonb)'::regprocedure) into src;
  src := replace(src, 'Entry fees are whole dollars from $0 to $1,000', 'Entry fees are whole amounts from 0 to 1,000');
  src := replace(src, 'At least one entry fee must be more than $0', 'At least one entry fee must be more than 0');
  if position('whole amounts' in src) = 0 then raise exception 'check_club_rules did not take the change'; end if;
  execute src;
end $$;

revoke execute on function public.platform_set_money_mode(uuid, text), public.platform_clubs() from public, anon;
grant execute on function public.platform_set_money_mode(uuid, text), public.platform_clubs() to authenticated;
