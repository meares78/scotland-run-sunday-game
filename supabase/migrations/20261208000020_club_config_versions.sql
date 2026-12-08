-- Club settings with drafts, publishing, history and restore (ARCHITECTURE.md step 2).
-- clubs.settings / time_zone / name always hold the PUBLISHED version; edits happen in a draft
-- that an admin publishes. Nothing writes clubs.settings directly any more.

create type public.config_status as enum ('draft', 'published', 'archived');

create table public.club_config_versions (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs (id) on delete cascade,
  version int not null check (version > 0),
  status public.config_status not null,
  time_zone text not null check (private.valid_time_zone(time_zone)),
  settings jsonb not null check (jsonb_typeof(settings) = 'object'),
  note text check (note is null or length(note) <= 300),
  based_on int,                                   -- the published version a draft started from
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_by uuid references public.profiles (id),
  published_at timestamptz,
  unique (club_id, version)
);
create unique index club_config_one_draft on public.club_config_versions (club_id) where status = 'draft';
create unique index club_config_one_published on public.club_config_versions (club_id) where status = 'published';
comment on table public.club_config_versions is 'Every version of each club''s settings. One draft and one published per club; older published versions are archived.';

-- today's settings become version 1
insert into public.club_config_versions (club_id, version, status, time_zone, settings, note, published_at)
select id, 1, 'published', time_zone, settings, 'Starting settings', now() from public.clubs;

-- ------------------------------------------------------------------ validation (the database's last word)
-- Mirrors src/lib/clubConfig.ts. Unknown keys are rejected so a typo (or an AI guess) can't slip in.
create or replace function private.check_club_settings(p_club uuid, p_time_zone text, s jsonb)
returns void language plpgsql stable security definer set search_path = '' as $$
declare k text; v jsonb;
begin
  if s is null or jsonb_typeof(s) <> 'object' then raise exception 'Settings must be an object'; end if;
  if not private.valid_time_zone(coalesce(p_time_zone, '')) then raise exception 'Unknown time zone: %', p_time_zone; end if;
  for k in select jsonb_object_keys(s) loop
    if k not in ('branding', 'primary_series_id', 'features', 'season') then raise exception 'Unknown setting: %', k; end if;
  end loop;

  v := coalesce(s -> 'branding', '{}');
  if jsonb_typeof(v) <> 'object' then raise exception 'branding must be an object'; end if;
  for k in select jsonb_object_keys(v) loop
    if k not in ('club_name', 'app_name', 'full_name', 'description') then raise exception 'Unknown branding setting: %', k; end if;
    if jsonb_typeof(v -> k) <> 'string' then raise exception 'branding.% must be text', k; end if;
  end loop;
  if coalesce(btrim(v ->> 'club_name'), '') = '' then raise exception 'The club needs a name'; end if;
  if length(v ->> 'club_name') > 60 or length(coalesce(v ->> 'app_name', '')) > 30
     or length(coalesce(v ->> 'full_name', '')) > 80 or length(coalesce(v ->> 'description', '')) > 200 then
    raise exception 'A name or description is too long';
  end if;

  if s ? 'primary_series_id' and not exists (
       select 1 from public.game_series where id::text = s ->> 'primary_series_id' and club_id = p_club) then
    raise exception 'The main game day must be one of this club''s days';
  end if;

  v := coalesce(s -> 'features', '{}');
  if jsonb_typeof(v) <> 'object' then raise exception 'features must be an object'; end if;
  for k in select jsonb_object_keys(v) loop
    if k not in ('bets', 'team_bets', 'vegas', 'season') then raise exception 'Unknown feature: %', k; end if;
    if jsonb_typeof(v -> k) <> 'boolean' then raise exception 'features.% must be on or off', k; end if;
  end loop;

  v := coalesce(s -> 'season', '{}');
  if jsonb_typeof(v) <> 'object' then raise exception 'season must be an object'; end if;
  for k in select jsonb_object_keys(v) loop
    if k <> 'rank_by' then raise exception 'Unknown season setting: %', k; end if;
  end loop;
  if v ? 'rank_by' and v ->> 'rank_by' not in ('winnings', 'net') then raise exception 'Season ranking must be winnings or net'; end if;
end $$;

-- ------------------------------------------------------------------ draft, publish, restore
create or replace function public.save_club_draft(p_club uuid, p_time_zone text, p_settings jsonb, p_note text default null)
returns int language plpgsql security definer set search_path = '' as $$
declare v_version int; v_pub int;
begin
  if not private.is_club_admin(p_club) then raise exception 'Only a club admin can change club settings'; end if;
  perform private.check_club_settings(p_club, p_time_zone, p_settings);
  select version into v_pub from public.club_config_versions where club_id = p_club and status = 'published';
  update public.club_config_versions
     set time_zone = p_time_zone, settings = p_settings, note = nullif(btrim(p_note), ''), updated_at = now(),
         created_by = (select auth.uid())
   where club_id = p_club and status = 'draft'
  returning version into v_version;
  if v_version is null then
    select coalesce(max(version), 0) + 1 into v_version from public.club_config_versions where club_id = p_club;
    insert into public.club_config_versions (club_id, version, status, time_zone, settings, note, based_on, created_by)
    values (p_club, v_version, 'draft', p_time_zone, p_settings, nullif(btrim(p_note), ''), v_pub, (select auth.uid()));
  end if;
  return v_version;
end $$;

create or replace function public.discard_club_draft(p_club uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_club_admin(p_club) then raise exception 'Only a club admin can change club settings'; end if;
  delete from public.club_config_versions where club_id = p_club and status = 'draft';
end $$;

create or replace function public.publish_club_draft(p_club uuid, p_note text default null)
returns int language plpgsql security definer set search_path = '' as $$
declare d public.club_config_versions;
begin
  if not private.is_club_admin(p_club) then raise exception 'Only a club admin can publish club settings'; end if;
  select * into d from public.club_config_versions where club_id = p_club and status = 'draft' for update;
  if not found then raise exception 'There''s no draft to publish'; end if;
  perform private.check_club_settings(p_club, d.time_zone, d.settings);   -- days may have changed since it was saved
  update public.club_config_versions set status = 'archived' where club_id = p_club and status = 'published';
  update public.club_config_versions
     set status = 'published', published_by = (select auth.uid()), published_at = now(),
         note = coalesce(nullif(btrim(p_note), ''), note)
   where id = d.id;
  perform set_config('app.audit_reason', 'Published club settings version ' || d.version, true);
  update public.clubs
     set settings = d.settings, time_zone = d.time_zone, name = btrim(d.settings -> 'branding' ->> 'club_name')
   where id = p_club;
  return d.version;
end $$;

-- put an older version back into the draft (then preview and publish as usual)
create or replace function public.restore_club_version(p_club uuid, p_version int)
returns int language plpgsql security definer set search_path = '' as $$
declare v public.club_config_versions;
begin
  if not private.is_club_admin(p_club) then raise exception 'Only a club admin can change club settings'; end if;
  select * into v from public.club_config_versions where club_id = p_club and version = p_version and status <> 'draft';
  if not found then raise exception 'Version % not found', p_version; end if;
  return public.save_club_draft(p_club, v.time_zone, v.settings, 'Restored from version ' || p_version);
end $$;

-- ------------------------------------------------------------------ access
alter table public.club_config_versions enable row level security;
grant select on public.club_config_versions to authenticated;
create policy "club admins read config versions" on public.club_config_versions for select to authenticated
  using (private.is_club_admin(club_id));
-- clubs change only by publishing
drop policy "club admin edits club" on public.clubs;

-- audit: settings versions and the published club row (club rows carry their own id as the club)
create or replace function private.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_pk text;
begin
  v_pk := coalesce(v_row ->> 'id',
                   (v_row ->> 'scorecard_id') || ':' || (v_row ->> 'hole_number'),
                   '?');
  insert into public.audit_log (table_name, row_pk, action, old_row, new_row, reason, actor, club_id)
  values (tg_table_name, v_pk, tg_op,
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end,
          nullif(current_setting('app.audit_reason', true), ''),
          (select auth.uid()),
          coalesce((v_row ->> 'club_id')::uuid, case when tg_table_name = 'clubs' then (v_row ->> 'id')::uuid end));
  return coalesce(new, old);
end $$;
create trigger audit_club_config after insert or update or delete on public.club_config_versions
  for each row execute function private.audit_row();
create trigger audit_clubs after update on public.clubs for each row execute function private.audit_row();
create trigger club_config_touch before update on public.club_config_versions
  for each row execute function private.touch_updated_at();

revoke all on function private.check_club_settings(uuid, text, jsonb) from public, anon, authenticated;
revoke execute on function public.save_club_draft(uuid, text, jsonb, text), public.discard_club_draft(uuid),
  public.publish_club_draft(uuid, text), public.restore_club_version(uuid, int) from public, anon;
grant execute on function public.save_club_draft(uuid, text, jsonb, text), public.discard_club_draft(uuid),
  public.publish_club_draft(uuid, text), public.restore_club_version(uuid, int) to authenticated;
