-- Hole options: a hole that can be set up more than one way (two greens, a temporary green), each way with its own
-- stroke indexes and yardage. Part of the course version; the organizer picks one for each game, else the default.
--
-- course_versions.hole_options = [{ key, name, default, choices: [{ key, name, si: {"2": 6, "8": 4}, yards: {"2": -30} }] }]
--   si: men's stroke index for the holes this choice changes (the rest come from the holes table)
--   yards: change in yards for every set of tees (hole -> +/- yards)
-- games.hole_choices = { option_key: choice_key }; a missing or unknown key means the option's default.

alter table public.course_versions add column hole_options jsonb not null default '[]';
alter table public.games add column hole_choices jsonb not null default '{}';
comment on column public.course_versions.hole_options is 'Holes that can be set up more than one way. See migration 27.';
comment on column public.games.hole_choices is 'The organizer''s pick for each of the course''s hole options. Missing = the option''s default.';

-- stroke indexes after one choice (or none) per option is applied
create or replace function private.apply_hole_choices(p_version uuid, p_choices jsonb)
returns table (hole_number smallint, par smallint, stroke_index smallint, yards_change int)
language sql stable security definer set search_path = '' as $$
  with picks as (
    select c as choice
      from public.course_versions v, jsonb_array_elements(v.hole_options) o, jsonb_array_elements(o -> 'choices') c
     where v.id = p_version
       and c ->> 'key' = coalesce(
             case when exists (select 1 from jsonb_array_elements(o -> 'choices') x where x ->> 'key' = p_choices ->> (o ->> 'key'))
                  then p_choices ->> (o ->> 'key') end,
             o ->> 'default')
  )
  select h.hole_number, h.par,
         coalesce((select (p.choice -> 'si' ->> h.hole_number::text)::smallint from picks p where p.choice -> 'si' ? h.hole_number::text limit 1), h.stroke_index_men),
         coalesce((select sum((p.choice -> 'yards' ->> h.hole_number::text)::int) from picks p where p.choice -> 'yards' ? h.hole_number::text), 0)::int
    from public.holes h where h.course_version_id = p_version order by h.hole_number;
$$;

-- the holes for each game, as that game is set up. Members of the game's club only.
create or replace function public.game_holes(p_games uuid[])
returns table (game_id uuid, hole_number smallint, par smallint, stroke_index smallint)
language sql stable security definer set search_path = '' as $$
  select g.id, h.hole_number, h.par, h.stroke_index
    from public.games g cross join lateral private.apply_hole_choices(g.course_version_id, g.hole_choices) h
   where g.id = any (p_games) and private.is_member(g.club_id)
   order by g.id, h.hole_number;
$$;

-- every option's choices must leave stroke index 1-18 used once each
create or replace function private.check_hole_options(p_version uuid, p jsonb)
returns void language plpgsql stable set search_path = '' as $$
declare
  o jsonb; c jsonb; k text; v int;
  okeys text[] := '{}'; ckeys text[]; holes_seen int[] := '{}'; holes_here int[];
  si int[];
begin
  if jsonb_typeof(p) <> 'array' then raise exception 'Hole options must be a list'; end if;
  if jsonb_array_length(p) > 6 then raise exception 'At most 6 hole options'; end if;
  for o in select * from jsonb_array_elements(p) loop
    if coalesce(o ->> 'key', '') !~ '^[a-z0-9_-]{1,40}$' then raise exception 'Each hole option needs a key'; end if;
    if o ->> 'key' = any (okeys) then raise exception 'Two hole options share a key'; end if;
    okeys := okeys || (o ->> 'key');
    if coalesce(btrim(o ->> 'name'), '') = '' or length(o ->> 'name') > 40 then raise exception 'Each hole option needs a name (40 characters at most)'; end if;
    if jsonb_typeof(o -> 'choices') <> 'array' or jsonb_array_length(o -> 'choices') not between 2 and 4 then
      raise exception '%: give it 2 to 4 ways it can be set up', o ->> 'name';
    end if;
    ckeys := '{}'; holes_here := '{}';
    for c in select * from jsonb_array_elements(o -> 'choices') loop
      if coalesce(c ->> 'key', '') !~ '^[a-z0-9_-]{1,40}$' or c ->> 'key' = any (ckeys) then raise exception '%: each choice needs its own key', o ->> 'name'; end if;
      ckeys := ckeys || (c ->> 'key');
      if coalesce(btrim(c ->> 'name'), '') = '' or length(c ->> 'name') > 40 then raise exception '%: each choice needs a name (40 characters at most)', o ->> 'name'; end if;
      for k, v in select key, value::int from jsonb_each_text(coalesce(c -> 'si', '{}')) loop
        if k !~ '^\d+$' or k::int not between 1 and 18 then raise exception '%: hole numbers are 1 to 18', c ->> 'name'; end if;
        if v not between 1 and 18 then raise exception '%: stroke index must be 1 to 18', c ->> 'name'; end if;
        if not k::int = any (holes_here) then holes_here := holes_here || k::int; end if;
      end loop;
      for k, v in select key, value::int from jsonb_each_text(coalesce(c -> 'yards', '{}')) loop
        if k !~ '^\d+$' or k::int not between 1 and 18 then raise exception '%: hole numbers are 1 to 18', c ->> 'name'; end if;
        if v not between -200 and 200 then raise exception '%: a yardage change must be within 200 yards', c ->> 'name'; end if;
      end loop;
      -- this choice alone must leave a proper set of stroke indexes
      select array_agg(coalesce((c -> 'si' ->> h.hole_number::text)::int, h.stroke_index_men) order by h.hole_number) into si
        from public.holes h where h.course_version_id = p_version;
      if si is not null and (select count(distinct x) from unnest(si) x) <> cardinality(si) then
        raise exception '%: stroke indexes must still be used once each (swap two holes'' numbers)', c ->> 'name';
      end if;
    end loop;
    if not (o ->> 'default') = any (ckeys) then raise exception '%: pick which way is the default', o ->> 'name'; end if;
    if holes_here && holes_seen then raise exception 'Two hole options change the same hole''s stroke index'; end if;
    holes_seen := holes_seen || holes_here;
  end loop;
end $$;

-- strokes a golfer gets on each hole (same rule as the app's engine)
create or replace function private.stroke_allocation(p_ph int, p_si smallint[])
returns smallint[] language sql immutable set search_path = '' as $$
  select array_agg((case
      when p_ph >= 0 then floor(p_ph::numeric / n) + case when si <= p_ph % n then 1 else 0 end
      else -(floor(-p_ph::numeric / n) + case when si > n - ((-p_ph) % n) then 1 else 0 end) end)::smallint order by i)
    from unnest(p_si) with ordinality u(si, i), (select cardinality(p_si) as n) z;
$$;

-- organizer: how a hole option is set up for this game. Strokes already worked out move with it.
create or replace function public.set_game_hole_choice(p_game uuid, p_option text, p_choice text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  o jsonb;
  si smallint[];
begin
  select * into g from public.games where id = p_game for update;
  if not found or not private.can_manage_game(p_game) then raise exception 'Only this game''s organizer can change how the course is set up'; end if;
  if g.state in ('finalized', 'cancelled') or g.finalized_at is not null then raise exception 'This game is over: the course setup is locked'; end if;
  select x into o from public.course_versions v, jsonb_array_elements(v.hole_options) x where v.id = g.course_version_id and x ->> 'key' = p_option;
  if o is null then raise exception 'This course has no such hole option'; end if;
  if not exists (select 1 from jsonb_array_elements(o -> 'choices') c where c ->> 'key' = p_choice) then raise exception 'Unknown choice for %', o ->> 'name'; end if;
  perform set_config('app.audit_reason', 'Hole setup: ' || (o ->> 'name'), true);
  update public.games set hole_choices = hole_choices || jsonb_build_object(p_option, p_choice) where id = p_game;
  select array_agg(stroke_index order by hole_number) into si from private.apply_hole_choices(g.course_version_id, g.hole_choices || jsonb_build_object(p_option, p_choice));
  update public.handicap_snapshots set strokes = private.stroke_allocation(playing_handicap, si) where game_id = p_game;
end $$;

-- ------------------------------------------------------------------ course editor carries the options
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
  insert into public.course_versions (course_id, version, status, notes, hole_options)
  values (p_course, coalesce((select max(version) from public.course_versions where course_id = p_course), 0) + 1,
          coalesce(src.status, 'unverified'), 'Draft from version ' || coalesce(src.version::text, '—'), coalesce(src.hole_options, '[]'))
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

-- save_course_draft: same as before, plus p.hole_options (checked against the holes just saved)
do $$
declare src text;
begin
  select pg_get_functiondef('public.save_course_draft(uuid, jsonb)'::regprocedure) into src;
  src := replace(src, $r$    select v_tee, i::int, y::int from jsonb_array_elements(coalesce(t -> 'yards', '[]')) with ordinality x(y, i);
  end loop;$r$, $r$    select v_tee, i::int, y::int from jsonb_array_elements(coalesce(t -> 'yards', '[]')) with ordinality x(y, i);
  end loop;
  if p ? 'hole_options' then
    perform private.check_hole_options(p_version, p -> 'hole_options');
    update public.course_versions set hole_options = p -> 'hole_options' where id = p_version;
  end if;$r$);
  if position('hole_options' in src) = 0 then raise exception 'save_course_draft did not take the hole options change'; end if;
  execute src;
end $$;

-- a published course must still pass (stroke indexes may have changed after the options were saved)
do $$
declare src text;
begin
  select pg_get_functiondef('public.publish_course_draft(uuid)'::regprocedure) into src;
  src := replace(src, $r$  v_today := $r$, $r$  perform private.check_hole_options(p_version, v.hole_options);
  v_today := $r$);
  if position('check_hole_options' in src) = 0 then raise exception 'publish_course_draft did not take the check'; end if;
  execute src;
end $$;

revoke all on function private.apply_hole_choices(uuid, jsonb), private.check_hole_options(uuid, jsonb), private.stroke_allocation(int, smallint[]) from public, anon;
revoke execute on function public.game_holes(uuid[]), public.set_game_hole_choice(uuid, text, text) from public, anon;
grant execute on function public.game_holes(uuid[]), public.set_game_hole_choice(uuid, text, text) to authenticated;
