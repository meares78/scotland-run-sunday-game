-- Per-tee hole handicaps. Some scorecards print a separate handicap (stroke index) row for each set of tees
-- (Sakima: Red/White, Green, Yellow). A tee can now carry its own 18-hole row; a golfer's strokes follow the tees
-- they play. Tees without their own row use the course's row (holes.stroke_index_men), as before.
-- Hole options (two greens on a hole) change the course's row; a tee with its own row keeps it as printed.

create table public.tee_hole_stroke_indexes (
  tee_set_id uuid not null references public.tee_sets (id) on delete cascade,
  hole_number smallint not null check (hole_number between 1 and 18),
  stroke_index smallint not null check (stroke_index between 1 and 18),
  club_id uuid references public.clubs (id) on delete cascade,
  primary key (tee_set_id, hole_number),
  unique (tee_set_id, stroke_index)
);
comment on table public.tee_hole_stroke_indexes is 'A tee''s own hole handicaps, when the scorecard prints one per tee. Missing = the course''s row.';
create trigger aa_club before insert or update of club_id, tee_set_id on public.tee_hole_stroke_indexes
  for each row execute function private.inherit_club('tee_sets', 'tee_set_id', '');
alter table public.tee_hole_stroke_indexes enable row level security;
grant select, insert, update, delete on public.tee_hole_stroke_indexes to authenticated;
create policy "read tee handicaps" on public.tee_hole_stroke_indexes for select to authenticated using (private.is_member(club_id));
create policy "admin writes tee handicaps" on public.tee_hole_stroke_indexes for all to authenticated
  using (private.is_club_admin(club_id)) with check (private.is_club_admin(club_id));

-- the stroke indexes a golfer on these tees plays to, in this game
create or replace function private.tee_strokes_order(p_game uuid, p_tee uuid) returns smallint[]
language sql stable security definer set search_path = '' as $$
  select case when (select count(*) from public.tee_hole_stroke_indexes where tee_set_id = p_tee) = 18
              then (select array_agg(stroke_index order by hole_number) from public.tee_hole_stroke_indexes where tee_set_id = p_tee)
              else (select array_agg(h.stroke_index order by h.hole_number)
                      from public.games g cross join lateral private.apply_hole_choices(g.course_version_id, g.hole_choices) h where g.id = p_game)
         end;
$$;

-- every golfer with handicaps set, with the stroke indexes for their tees (for the app's scoring and bets)
create or replace function public.golfer_stroke_indexes(p_games uuid[])
returns table (game_id uuid, user_id uuid, stroke_indexes smallint[])
language sql stable security definer set search_path = '' as $$
  select s.game_id, s.user_id, private.tee_strokes_order(s.game_id, s.tee_set_id)
    from public.handicap_snapshots s join public.games g on g.id = s.game_id
   where s.game_id = any (p_games) and private.is_member(g.club_id);
$$;

-- changing a hole option re-works strokes per golfer, by their tees
do $$
declare src text;
begin
  select pg_get_functiondef('public.set_game_hole_choice(uuid, text, text)'::regprocedure) into src;
  src := replace(src, $r$  update public.handicap_snapshots set strokes = private.stroke_allocation(playing_handicap, si) where game_id = p_game;$r$,
                      $r$  update public.handicap_snapshots set strokes = private.stroke_allocation(playing_handicap, private.tee_strokes_order(p_game, tee_set_id)) where game_id = p_game;$r$);
  if position('tee_strokes_order' in src) = 0 then raise exception 'set_game_hole_choice did not take the change'; end if;
  execute src;

  -- course editor: a draft copies each tee's row
  select pg_get_functiondef('public.start_course_draft(uuid)'::regprocedure) into src;
  src := replace(src, $r$      insert into public.tee_hole_yardages (tee_set_id, hole_number, yards)
      select v_tee, hole_number, yards from public.tee_hole_yardages where tee_set_id = t.id;$r$,
                      $r$      insert into public.tee_hole_yardages (tee_set_id, hole_number, yards)
      select v_tee, hole_number, yards from public.tee_hole_yardages where tee_set_id = t.id;
      insert into public.tee_hole_stroke_indexes (tee_set_id, hole_number, stroke_index)
      select v_tee, hole_number, stroke_index from public.tee_hole_stroke_indexes where tee_set_id = t.id;$r$);
  if position('tee_hole_stroke_indexes' in src) = 0 then raise exception 'start_course_draft did not take the change'; end if;
  execute src;

  -- ... and saves it: t.si = [] or 18 numbers, each 1-18 once
  select pg_get_functiondef('public.save_course_draft(uuid, jsonb)'::regprocedure) into src;
  src := replace(src, $r$    select v_tee, i::int, y::int from jsonb_array_elements(coalesce(t -> 'yards', '[]')) with ordinality x(y, i);
  end loop;$r$, $r$    select v_tee, i::int, y::int from jsonb_array_elements(coalesce(t -> 'yards', '[]')) with ordinality x(y, i);
    if coalesce(jsonb_array_length(t -> 'si'), 0) not in (0, 18) then raise exception '%: enter hole handicaps for all 18 holes, or none', t ->> 'name'; end if;
    if jsonb_array_length(coalesce(t -> 'si', '[]')) = 18 and (
         exists (select 1 from jsonb_array_elements(t -> 'si') s where s::text !~ '^\d+$' or s::int not between 1 and 18)
         or (select count(distinct s::int) from jsonb_array_elements(t -> 'si') s) <> 18) then
      raise exception '%: hole handicaps must be 1 to 18, each once', t ->> 'name';
    end if;
    insert into public.tee_hole_stroke_indexes (tee_set_id, hole_number, stroke_index)
    select v_tee, i::int, s::int from jsonb_array_elements(coalesce(t -> 'si', '[]')) with ordinality x(s, i);
  end loop;$r$);
  if position('tee_hole_stroke_indexes' in src) = 0 then raise exception 'save_course_draft did not take the change'; end if;
  execute src;
end $$;

revoke all on function private.tee_strokes_order(uuid, uuid) from public, anon;
revoke execute on function public.golfer_stroke_indexes(uuid[]) from public, anon;
grant execute on function public.golfer_stroke_indexes(uuid[]) to authenticated;
