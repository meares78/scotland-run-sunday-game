-- Move permission helpers and trigger functions out of the public API schema.
-- RLS policies follow the functions by OID, so they keep working after the move.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

alter function public.is_admin() set schema private;
alter function public.is_organizer(uuid) set schema private;
alter function public.can_manage_game(uuid) set schema private;
alter function public.is_active_scorekeeper(uuid) set schema private;
alter function public.game_is_locked(uuid) set schema private;
alter function public.handle_new_user() set schema private;
alter function public.touch_updated_at() set schema private;
alter function public.audit_row() set schema private;
alter function public.lock_course_version() set schema private;
alter function public.prevent_locked_course_edit() set schema private;

-- Bodies that referenced public.* helpers must be rewritten (same OIDs, so policies stay attached).
create or replace function private.can_manage_game(p_game uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_admin() or private.is_organizer(p_game);
$$;

create or replace function public.save_hole_score(
  p_scorecard uuid, p_hole smallint, p_gross smallint, p_base_version int, p_mutation uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_card public.scorecards;
  v_row public.hole_scores;
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  if p_hole not between 1 and 18 or p_gross not between 1 and 20 then raise exception 'Invalid hole or score'; end if;

  if exists (select 1 from public.score_mutations where mutation_id = p_mutation) then
    select * into v_row from public.hole_scores where scorecard_id = p_scorecard and hole_number = p_hole;
    return jsonb_build_object('status', 'duplicate', 'version', v_row.version, 'gross', v_row.gross);
  end if;

  select * into v_card from public.scorecards where id = p_scorecard for update;
  if not found then raise exception 'Scorecard not found'; end if;
  if private.game_is_locked(v_card.game_id) then raise exception 'This game is finalized'; end if;

  if private.can_manage_game(v_card.game_id) then
    null;
  elsif private.is_active_scorekeeper(v_card.group_id) and v_card.status = 'in_progress' then
    null;
  else
    raise exception 'Only the group''s scorekeeper can enter these scores';
  end if;

  select * into v_row from public.hole_scores where scorecard_id = p_scorecard and hole_number = p_hole for update;
  if found and v_row.version <> coalesce(p_base_version, 0) then
    insert into public.score_mutations values (p_mutation, p_scorecard, p_hole, 'conflict', now());
    return jsonb_build_object('status', 'conflict', 'version', v_row.version, 'gross', v_row.gross);
  end if;

  if found then
    update public.hole_scores set gross = p_gross, version = version + 1, last_mutation_id = p_mutation,
           updated_by = v_uid, updated_at = now()
     where scorecard_id = p_scorecard and hole_number = p_hole returning * into v_row;
  else
    insert into public.hole_scores (scorecard_id, hole_number, gross, version, last_mutation_id, updated_by)
    values (p_scorecard, p_hole, p_gross, 1, p_mutation, v_uid) returning * into v_row;
  end if;
  insert into public.score_mutations values (p_mutation, p_scorecard, p_hole, 'applied', now());
  return jsonb_build_object('status', 'applied', 'version', v_row.version, 'gross', v_row.gross);
end $$;

-- Helpers: callable only by signed-in users (needed while RLS policies evaluate). Triggers: nobody.
revoke execute on all functions in schema private from public, anon;
grant execute on function private.is_admin(), private.is_organizer(uuid), private.can_manage_game(uuid),
  private.is_active_scorekeeper(uuid), private.game_is_locked(uuid) to authenticated;
revoke execute on function private.handle_new_user(), private.touch_updated_at(), private.audit_row(),
  private.lock_course_version(), private.prevent_locked_course_edit() from authenticated;

comment on table public.score_mutations is 'Idempotency log. No client access by design: written only by save_hole_score().';
