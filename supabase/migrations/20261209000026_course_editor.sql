-- Course editor. A course has versions; a version used by any game is locked (past rounds never change).
-- Admins edit a DRAFT version (a copy of the current one, or a new course), then publish it: it becomes the
-- course's current version, every day that played the course moves to it, and so do games still open for
-- sign-up (no handicaps locked in yet). Games past sign-up keep the version they were set up on.

alter table public.courses drop constraint courses_name_key;
alter table public.courses add constraint courses_club_name_key unique (club_id, name);

alter table public.course_versions add column is_current boolean not null default false;
alter table public.course_versions add column published_at timestamptz;
-- today's versions in use are current
update public.course_versions v set is_current = true, published_at = v.created_at
 where exists (select 1 from public.game_series s where s.default_course_version_id = v.id)
    or (not exists (select 1 from public.game_series s join public.course_versions x on x.id = s.default_course_version_id where x.course_id = v.course_id)
        and v.version = (select max(version) from public.course_versions y where y.course_id = v.course_id));
create unique index course_versions_one_current on public.course_versions (course_id) where is_current;
create unique index course_versions_one_draft on public.course_versions (course_id) where not is_current and published_at is null;
comment on column public.course_versions.is_current is 'The version days and new games use. Drafts: not current and never published.';

create or replace function private.course_club(p_version uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select club_id from public.course_versions where id = p_version;
$$;

-- ------------------------------------------------------------------ start / create
create or replace function public.create_course(p_club uuid, p_name text, p_city text default null, p_state text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_course uuid; v_version uuid;
begin
  if not private.is_club_admin(p_club) then raise exception 'Only a club admin can add courses'; end if;
  if coalesce(btrim(p_name), '') = '' or length(p_name) > 80 then raise exception 'The course needs a name (80 characters at most)'; end if;
  insert into public.courses (club_id, name, city, state) values (p_club, btrim(p_name), nullif(btrim(p_city), ''), nullif(btrim(p_state), ''))
  returning id into v_course;
  insert into public.course_versions (course_id, version, notes) values (v_course, 1, 'New course') returning id into v_version;
  return v_version;
end $$;

-- the course's draft: the open one, or a fresh copy of the current version
create or replace function public.start_course_draft(p_course uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  c public.courses;
  src public.course_versions;
  v_id uuid;
  t record;
  v_tee uuid;
begin
  select * into c from public.courses where id = p_course;
  if not found or not private.is_club_admin(c.club_id) then raise exception 'Only a club admin can edit courses'; end if;
  select id into v_id from public.course_versions where course_id = p_course and not is_current and published_at is null;
  if v_id is not null then return v_id; end if;
  select * into src from public.course_versions where course_id = p_course order by is_current desc, version desc limit 1;
  insert into public.course_versions (course_id, version, status, notes)
  values (p_course, coalesce((select max(version) from public.course_versions where course_id = p_course), 0) + 1,
          coalesce(src.status, 'unverified'), 'Draft from version ' || coalesce(src.version::text, '—'))
  returning id into v_id;
  if src.id is not null then
    insert into public.holes (course_version_id, hole_number, par, stroke_index_men, stroke_index_women)
    select v_id, hole_number, par, stroke_index_men, stroke_index_women from public.holes where course_version_id = src.id;
    for t in select * from public.tee_sets where course_version_id = src.id loop
      insert into public.tee_sets (course_version_id, name, gender, course_rating, slope, par, total_yards, verified, sort_order)
      values (v_id, t.name, t.gender, t.course_rating, t.slope, t.par, t.total_yards, t.verified, t.sort_order)
      returning id into v_tee;
      insert into public.tee_hole_yardages (tee_set_id, hole_number, yards)
      select v_tee, hole_number, yards from public.tee_hole_yardages where tee_set_id = t.id;
    end loop;
  end if;
  return v_id;
end $$;

-- ------------------------------------------------------------------ save the draft (all of it at once)
-- p = {course: {name, city, state}, status, holes: [{hole, par, si_men, si_women?}],
--      tees: [{name, gender 'M'|'F', rating, slope, verified, yards: [] or 18 numbers}]}
create or replace function public.save_course_draft(p_version uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.course_versions;
  h jsonb;
  t jsonb;
  v_si int[] := '{}';
  v_siw int[] := '{}';
  v_par int := 0;
  v_tee uuid;
  v_names text[] := '{}';
  v_yards int;
  n int := 0;
begin
  select * into v from public.course_versions where id = p_version for update;
  if not found or not private.is_club_admin(v.club_id) then raise exception 'Only a club admin can edit courses'; end if;
  if v.is_current or v.published_at is not null or v.locked then raise exception 'Only a draft can be edited: start a new draft'; end if;

  -- course details
  if p ? 'course' then
    if coalesce(btrim(p -> 'course' ->> 'name'), '') = '' or length(p -> 'course' ->> 'name') > 80 then raise exception 'The course needs a name (80 characters at most)'; end if;
    update public.courses set name = btrim(p -> 'course' ->> 'name'),
           city = nullif(btrim(p -> 'course' ->> 'city'), ''), state = nullif(btrim(p -> 'course' ->> 'state'), '')
     where id = v.course_id;
  end if;
  if p ? 'status' then
    if p ->> 'status' not in ('unverified', 'partially_verified', 'approved') then raise exception 'Unknown verification status'; end if;
    update public.course_versions set status = (p ->> 'status')::public.course_version_status where id = p_version;
  end if;

  -- holes: all 18, men's stroke index 1-18 once each (women's optional, same rule)
  if jsonb_typeof(p -> 'holes') <> 'array' or jsonb_array_length(p -> 'holes') <> 18 then raise exception 'Enter all 18 holes'; end if;
  for h in select * from jsonb_array_elements(p -> 'holes') loop
    n := n + 1;
    if (h ->> 'hole')::int is distinct from n then raise exception 'Holes must be numbered 1 to 18 in order'; end if;
    if (h ->> 'par') is null or (h ->> 'par')::int not between 3 and 6 then raise exception 'Hole %: par must be 3 to 6', n; end if;
    if (h ->> 'si_men') is null or (h ->> 'si_men')::int not between 1 and 18 then raise exception 'Hole %: stroke index must be 1 to 18', n; end if;
    if (h ->> 'si_men')::int = any (v_si) then raise exception 'Stroke index % is used twice', h ->> 'si_men'; end if;
    v_si := v_si || (h ->> 'si_men')::int;
    if nullif(h ->> 'si_women', '') is not null then
      if (h ->> 'si_women')::int not between 1 and 18 then raise exception 'Hole %: women''s stroke index must be 1 to 18', n; end if;
      if (h ->> 'si_women')::int = any (v_siw) then raise exception 'Women''s stroke index % is used twice', h ->> 'si_women'; end if;
      v_siw := v_siw || (h ->> 'si_women')::int;
    end if;
    v_par := v_par + (h ->> 'par')::int;
  end loop;
  if cardinality(v_siw) not in (0, 18) then raise exception 'Fill in women''s stroke index for all 18 holes, or leave it all blank'; end if;
  delete from public.holes where course_version_id = p_version;
  insert into public.holes (course_version_id, hole_number, par, stroke_index_men, stroke_index_women)
  select p_version, (x ->> 'hole')::int, (x ->> 'par')::int, (x ->> 'si_men')::int, nullif(x ->> 'si_women', '')::int
    from jsonb_array_elements(p -> 'holes') x;

  -- tees
  if jsonb_typeof(p -> 'tees') <> 'array' or jsonb_array_length(p -> 'tees') = 0 then raise exception 'Add at least one set of tees'; end if;
  delete from public.tee_sets where course_version_id = p_version;   -- yardages go with them
  n := 0;
  for t in select * from jsonb_array_elements(p -> 'tees') loop
    n := n + 1;
    if coalesce(btrim(t ->> 'name'), '') = '' or length(t ->> 'name') > 30 then raise exception 'Each set of tees needs a name (30 characters at most)'; end if;
    if t ->> 'gender' not in ('M', 'F') then raise exception '%: pick men''s or women''s', t ->> 'name'; end if;
    if lower(btrim(t ->> 'name')) || '/' || (t ->> 'gender') = any (v_names) then raise exception '% (%) is listed twice', t ->> 'name', t ->> 'gender'; end if;
    v_names := v_names || (lower(btrim(t ->> 'name')) || '/' || (t ->> 'gender'));
    if (t ->> 'rating') is null or (t ->> 'rating')::numeric not between 50 and 85 then raise exception '%: course rating must be 50 to 85', t ->> 'name'; end if;
    if (t ->> 'slope') is null or (t ->> 'slope')::numeric not between 55 and 155 or (t ->> 'slope')::numeric % 1 <> 0 then
      raise exception '%: slope must be a whole number from 55 to 155', t ->> 'name';
    end if;
    if coalesce(jsonb_array_length(t -> 'yards'), 0) not in (0, 18) then raise exception '%: enter yardage for all 18 holes, or none', t ->> 'name'; end if;
    if exists (select 1 from jsonb_array_elements(coalesce(t -> 'yards', '[]')) y where y::text !~ '^\d+$' or y::int not between 40 and 800) then
      raise exception '%: each hole''s yardage must be 40 to 800', t ->> 'name';
    end if;
    select sum(y::int) into v_yards from jsonb_array_elements(coalesce(t -> 'yards', '[]')) y;
    insert into public.tee_sets (course_version_id, name, gender, course_rating, slope, par, total_yards, verified, sort_order)
    values (p_version, btrim(t ->> 'name'), (t ->> 'gender')::public.tee_gender, round((t ->> 'rating')::numeric, 1), (t ->> 'slope')::int,
            v_par, v_yards, coalesce((t ->> 'verified')::boolean, false), n)
    returning id into v_tee;
    insert into public.tee_hole_yardages (tee_set_id, hole_number, yards)
    select v_tee, i::int, y::int from jsonb_array_elements(coalesce(t -> 'yards', '[]')) with ordinality x(y, i);
  end loop;
end $$;

-- ------------------------------------------------------------------ publish / discard
create or replace function public.publish_course_draft(p_version uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v public.course_versions;
  v_moved int;
  v_today date;
begin
  select * into v from public.course_versions where id = p_version for update;
  if not found or not private.is_club_admin(v.club_id) then raise exception 'Only a club admin can publish a course'; end if;
  if v.is_current or v.published_at is not null then raise exception 'This version is already published'; end if;
  if (select count(*) from public.holes where course_version_id = p_version) <> 18 then raise exception 'Enter all 18 holes before publishing'; end if;
  if not exists (select 1 from public.tee_sets where course_version_id = p_version) then raise exception 'Add at least one set of tees before publishing'; end if;
  v_today := (now() at time zone private.club_tz(v.club_id))::date;
  perform set_config('app.audit_reason', 'Published course version ' || v.version, true);
  update public.course_versions set is_current = false where course_id = v.course_id and is_current;
  update public.course_versions set is_current = true, published_at = now() where id = p_version;
  -- days that play this course
  update public.game_series s set default_course_version_id = p_version
    from public.course_versions x where x.id = s.default_course_version_id and x.course_id = v.course_id;
  -- games still open for sign-up, before any handicaps are locked in
  update public.games g set course_version_id = p_version
    from public.course_versions x
   where x.id = g.course_version_id and x.course_id = v.course_id and g.course_version_id <> p_version
     and g.state = 'registration_open' and g.finalized_at is null and g.game_date >= v_today
     and not exists (select 1 from public.handicap_snapshots hs where hs.game_id = g.id);
  get diagnostics v_moved = row_count;
  return v_moved;
end $$;

create or replace function public.discard_course_draft(p_version uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.course_versions;
begin
  select * into v from public.course_versions where id = p_version;
  if not found or not private.is_club_admin(v.club_id) then raise exception 'Only a club admin can edit courses'; end if;
  if v.is_current or v.published_at is not null or v.locked then raise exception 'Only a draft can be discarded'; end if;
  delete from public.course_versions where id = p_version;   -- its holes, tees and yardages go with it
  -- a brand-new course with nothing published goes too
  delete from public.courses c where c.id = v.course_id and not exists (select 1 from public.course_versions where course_id = c.id);
end $$;

-- audit course changes
create trigger audit_course_versions after insert or update or delete on public.course_versions for each row execute function private.audit_row();
create trigger audit_courses after insert or update or delete on public.courses for each row execute function private.audit_row();

revoke execute on function public.create_course(uuid, text, text, text), public.start_course_draft(uuid), public.save_course_draft(uuid, jsonb),
  public.publish_course_draft(uuid), public.discard_course_draft(uuid) from public, anon;
grant execute on function public.create_course(uuid, text, text, text), public.start_course_draft(uuid), public.save_course_draft(uuid, jsonb),
  public.publish_course_draft(uuid), public.discard_course_draft(uuid) to authenticated;
revoke all on function private.course_club(uuid) from public, anon;
