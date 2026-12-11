-- The public demo: a made-up club (Pine Hollow Golf Club at demo.membersgame.com) that anyone can try from
-- membersgame.com with one tap. Visitors share one demo account, an admin of the demo club only.
-- The club's rows are kept as a template; demo_restore() puts them back (moved forward by whole weeks, so the
-- finished game is always recent and the open game always ahead) at most every few hours, and always puts the
-- demo account's sign-in back, so no visitor can lock the next one out.
-- The demo account can never join, or ask to join, a real club.

alter table public.clubs add column is_demo boolean not null default false;

create table private.demo_meta (
  only_row boolean primary key default true check (only_row),
  club_id uuid not null references public.clubs (id) on delete cascade,
  user_id uuid not null,                 -- the shared demo account
  email text not null,
  password_hash text not null,           -- put back on every restore
  base_date date not null,               -- the club's date when the template was taken
  last_reset timestamptz
);
create table private.demo_rows (
  tbl text not null,
  ord int not null,
  row jsonb not null
);
create index on private.demo_rows (tbl);

create or replace function private.demo_user() returns uuid
language sql stable security definer set search_path = '' as $$ select user_id from private.demo_meta $$;

-- tables that hold the demo club's rows (every club table but the audit log)
create or replace function private.demo_tables() returns setof text
language sql stable security definer set search_path = '' as $$
  select c.table_name::text from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
   where c.table_schema = 'public' and c.column_name = 'club_id' and c.table_name <> 'audit_log'
   order by 1;
$$;

-- the demo club's golfers: everyone in it but the demo account, who belongs to no other club, plus its guests
create or replace function private.demo_profiles(p_club uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.user_id from public.club_members m
   where m.club_id = p_club and m.user_id is distinct from (select user_id from private.demo_meta)
     and not exists (select 1 from public.club_members o where o.user_id = m.user_id and o.club_id <> p_club)
  union select id from public.profiles where guest_club_id = p_club
  union select user_id from private.demo_meta;
$$;

-- take the template from the demo club as it stands (run by the platform owner or in the SQL editor).
-- p_weeks_ahead = 1 when the demo's "last Sunday" game was played on the coming Sunday's date.
create or replace function public.capture_demo(p_weeks_ahead int default 0) returns int
language plpgsql security definer set search_path = '' as $$
declare m private.demo_meta; t text; n int := 0; k int;
begin
  if not (private.is_platform_owner() or session_user = 'postgres') then raise exception 'Only the platform owner can do this'; end if;
  select * into m from private.demo_meta;
  if not found then raise exception 'No demo club yet'; end if;
  delete from private.demo_rows where true;
  for t in select * from private.demo_tables() loop
    execute format('insert into private.demo_rows (tbl, ord, row) select %L, 0, to_jsonb(x) from public.%I x where club_id = $1', t, t) using m.club_id;
    get diagnostics k = row_count; n := n + k;
  end loop;
  insert into private.demo_rows (tbl, ord, row) select 'profiles', 0, to_jsonb(p) from public.profiles p where p.id in (select private.demo_profiles(m.club_id));
  insert into private.demo_rows (tbl, ord, row) select 'clubs', 0, to_jsonb(c) - 'id' - 'slug' - 'is_demo' - 'created_at' from public.clubs c where c.id = m.club_id;
  update private.demo_meta set base_date = (now() at time zone (select time_zone from public.clubs where id = m.club_id))::date + 7 * coalesce(p_weeks_ahead, 0), last_reset = now() where only_row;
  return n;
end $$;

-- move a row's dates and times forward by p_days
create or replace function private.demo_shift(p_tbl text, p_row jsonb, p_days int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c record; v jsonb := p_row;
begin
  if p_days = 0 then return v; end if;
  for c in select column_name, data_type from information_schema.columns
            where table_schema = 'public' and table_name = p_tbl and data_type in ('date', 'timestamp with time zone', 'timestamp without time zone') loop
    if v ? c.column_name and jsonb_typeof(v -> c.column_name) = 'string' then
      v := jsonb_set(v, array[c.column_name], to_jsonb(case when c.data_type = 'date'
             then ((v ->> c.column_name)::date + p_days)::text
             else ((v ->> c.column_name)::timestamptz + make_interval(days => p_days))::text end));
    end if;
  end loop;
  return v;
end $$;

-- put the demo back. Anyone may call it (the "Try the demo" button does, before signing in): it always puts the
-- demo account's sign-in back, and puts the club's rows back when they're older than 3 hours (or p_force, owner only).
create or replace function public.demo_restore(p_force boolean default false) returns boolean
language plpgsql security definer set search_path = '' as $$
declare m private.demo_meta; t text; v_days int; v_keep uuid[]; r record; v_cols text;
begin
  select * into m from private.demo_meta for update;
  if not found then return false; end if;
  update auth.users set encrypted_password = m.password_hash, email = m.email, email_change = '', email_change_token_new = '',
         email_change_token_current = '', phone_change = '', banned_until = null, deleted_at = null,
         email_confirmed_at = coalesce(email_confirmed_at, now())
   where id = m.user_id;
  if p_force and not (private.is_platform_owner() or session_user = 'postgres') then p_force := false; end if;
  if not p_force and m.last_reset > now() - interval '3 hours' then return false; end if;
  if not exists (select 1 from private.demo_rows) then return false; end if;

  v_days := 7 * floor(((now() at time zone (select time_zone from public.clubs where id = m.club_id))::date - m.base_date) / 7.0)::int;
  set local session_replication_role = replica;   -- put rows back as they were: no triggers, no key checks mid-way
  -- clear what visitors added or changed
  v_keep := array(select (row ->> 'id')::uuid from private.demo_rows where tbl = 'profiles');
  delete from public.push_subscriptions where user_id = m.user_id;
  for t in select * from private.demo_tables() loop
    execute format('delete from public.%I where club_id = $1', t) using m.club_id;
  end loop;
  delete from public.audit_log where club_id = m.club_id;
  delete from public.profiles where (guest_club_id = m.club_id or id = any (v_keep)) and id <> m.user_id;
  delete from public.profiles where id = m.user_id;
  -- and put the template back, a whole number of weeks on
  for r in select tbl, row from private.demo_rows where tbl not in ('clubs') order by tbl, ord loop
    -- only the columns the template has (a column added later keeps its default)
    select string_agg(quote_ident(c.column_name), ', ') into v_cols from information_schema.columns c
     where c.table_schema = 'public' and c.table_name = r.tbl and r.row ? c.column_name and c.is_generated = 'NEVER';
    execute format('insert into public.%I (%s) overriding system value select %s from jsonb_populate_record(null::public.%I, $1)', r.tbl, v_cols, v_cols, r.tbl)
      using private.demo_shift(r.tbl, r.row, v_days);
  end loop;
  update public.clubs c set name = x.name, time_zone = x.time_zone, settings = x.settings, join_mode = x.join_mode, money_mode = x.money_mode,
         domains = x.domains
    from (select * from jsonb_populate_record(null::public.clubs, (select row from private.demo_rows where tbl = 'clubs'))) x
   where c.id = m.club_id;
  set local session_replication_role = origin;
  update private.demo_meta set last_reset = now() where only_row;
  return true;
end $$;

-- the whole demo (club, accounts, template) as one value, for setting it up on another database
create or replace function public.export_demo() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m private.demo_meta;
begin
  if not (private.is_platform_owner() or session_user = 'postgres') then raise exception 'Only the platform owner can do this'; end if;
  select * into m from private.demo_meta;
  return jsonb_build_object(
    'meta', to_jsonb(m) - 'last_reset',
    'club', (select to_jsonb(c) from public.clubs c where c.id = m.club_id),
    'users', (select jsonb_agg(jsonb_build_object('id', u.id, 'email', u.email, 'meta', u.raw_user_meta_data))
                from auth.users u where u.id in (select (row ->> 'id')::uuid from private.demo_rows where tbl = 'profiles')),
    'rows', (select jsonb_agg(jsonb_build_object('tbl', tbl, 'ord', ord, 'row', row)) from private.demo_rows));
end $$;

-- the demo account stays in the demo club
create or replace function private.demo_stays_home() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.user_id = private.demo_user() and new.club_id <> (select club_id from private.demo_meta) then
    raise exception 'The demo account can''t join a club. Create your own account from your club''s link.';
  end if;
  return new;
end $$;
create trigger demo_stays_home before insert or update on public.club_members for each row execute function private.demo_stays_home();
create trigger demo_stays_home before insert or update on public.join_requests for each row execute function private.demo_stays_home();

-- the demo club is never offered as a club to join or switch to from elsewhere, and the platform list says it's the demo
create or replace function public.demo_club() returns table (slug text, name text)
language sql stable security definer set search_path = '' as $$
  select c.slug, c.name from public.clubs c join private.demo_meta m on m.club_id = c.id;
$$;

revoke all on function private.demo_user(), private.demo_tables(), private.demo_profiles(uuid), private.demo_shift(text, jsonb, int),
  private.demo_stays_home() from public, anon, authenticated;
revoke execute on function public.capture_demo(int), public.export_demo() from public, anon;
grant execute on function public.capture_demo(int), public.export_demo() to authenticated;
revoke execute on function public.demo_restore(boolean), public.demo_club() from public;
grant execute on function public.demo_restore(boolean), public.demo_club() to anon, authenticated;
