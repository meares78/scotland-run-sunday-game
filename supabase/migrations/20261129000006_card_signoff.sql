-- Player sign-off on scorecards, and private scores until you've signed.
--
-- * The scorekeeper submits the group's cards; each golfer then signs their own card
--   (or flags a problem, which sends it back to the scorekeeper). The organizer can sign for anyone.
-- * Any score change after signing clears that golfer's signature.
-- * Results can only be made official once every playing golfer's card is signed.
-- * Hole-by-hole scores are visible only to: the organizer/admin, the golfer, their group,
--   golfers who have signed their own card in that game, and everyone once the game is final.

alter table public.scorecards
  add column signed_at timestamptz,
  add column signed_by uuid references public.profiles (id),
  add column dispute_note text,
  add column disputed_at timestamptz;

-- Signatures and disputes only change through the functions below.
revoke insert, update on public.scorecards from authenticated, anon;
grant insert (game_id, user_id, group_id) on public.scorecards to authenticated;
grant update (game_id, user_id, group_id, status, submitted_at, submitted_by) on public.scorecards to authenticated;

-- ---------------------------------------------------------------- who sees scores
create or replace function private.has_signed(p_game uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.scorecards
                 where game_id = p_game and user_id = (select auth.uid()) and signed_at is not null);
$$;

create or replace function private.can_see_card(p_card uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.scorecards c
     where c.id = p_card
       and (c.user_id = (select auth.uid())
            or private.can_manage_game(c.game_id)
            or private.game_is_locked(c.game_id)
            or private.has_signed(c.game_id)
            or exists (select 1 from public.group_members gm
                        where gm.group_id = c.group_id and gm.user_id = (select auth.uid()))));
$$;
revoke all on function private.has_signed(uuid), private.can_see_card(uuid) from public, anon;
grant execute on function private.has_signed(uuid), private.can_see_card(uuid) to authenticated;

drop policy "read hole scores" on public.hole_scores;
create policy "read hole scores" on public.hole_scores for select to authenticated
  using (private.can_see_card(scorecard_id));

-- ---------------------------------------------------------------- signatures clear on change
create or replace function private.clear_signature_on_score() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.gross is distinct from old.gross then
    update public.scorecards set signed_at = null, signed_by = null
     where id = new.scorecard_id and signed_at is not null;
  end if;
  return new;
end $$;
create trigger hole_scores_clear_signature after insert or update on public.hole_scores
  for each row execute function private.clear_signature_on_score();

create or replace function private.clear_signature_on_reopen() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'in_progress' then
    new.signed_at := null;
    new.signed_by := null;
  end if;
  return new;
end $$;
create trigger scorecards_clear_signature before update on public.scorecards
  for each row execute function private.clear_signature_on_reopen();

-- ---------------------------------------------------------------- sign / flag a problem
create or replace function public.sign_scorecard(p_card uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_card public.scorecards;
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  select * into v_card from public.scorecards where id = p_card for update;
  if not found then raise exception 'Scorecard not found'; end if;
  if private.game_is_locked(v_card.game_id) then raise exception 'This game is already final'; end if;
  if not (v_card.user_id = v_uid or private.can_manage_game(v_card.game_id)) then
    raise exception 'Only the golfer or the organizer can sign this card';
  end if;
  if v_card.status <> 'submitted' then raise exception 'The scorekeeper hasn''t submitted this card yet'; end if;
  update public.scorecards set signed_at = now(), signed_by = v_uid, dispute_note = null, disputed_at = null
   where id = p_card;
end $$;

create or replace function public.dispute_scorecard(p_card uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_card public.scorecards;
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'Say what looks wrong'; end if;
  select * into v_card from public.scorecards where id = p_card for update;
  if not found then raise exception 'Scorecard not found'; end if;
  if private.game_is_locked(v_card.game_id) then raise exception 'This game is already final'; end if;
  if v_card.user_id <> v_uid then raise exception 'Only the golfer can flag their own card'; end if;
  if v_card.status <> 'submitted' or v_card.signed_at is not null then
    raise exception 'This card can''t be flagged right now. Ask the organizer.';
  end if;
  update public.scorecards
     set status = 'in_progress', submitted_at = null, submitted_by = null,
         dispute_note = left(btrim(p_note), 500), disputed_at = now()
   where id = p_card;
end $$;

revoke execute on function public.sign_scorecard(uuid), public.dispute_scorecard(uuid, text) from public, anon;
grant execute on function public.sign_scorecard(uuid), public.dispute_scorecard(uuid, text) to authenticated;

-- ---------------------------------------------------------------- finalize needs every signature
create or replace function public.finalize_game(
  p_game uuid, p_result jsonb, p_input_hash text, p_engine_version text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_id uuid;
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  if not private.can_manage_game(p_game) then raise exception 'Only the organizer can finalize this game'; end if;
  if private.game_is_locked(p_game) then raise exception 'This game is already final'; end if;
  if exists (
    select 1 from public.participants p
    left join public.scorecards c on c.game_id = p.game_id and c.user_id = p.user_id
    where p.game_id = p_game and p.status = 'active'
      and (coalesce(c.status::text, '') <> 'submitted' or c.signed_at is null))
  then raise exception 'Every playing golfer''s card must be submitted and signed first'; end if;

  update public.result_runs set retired_at = now()
   where game_id = p_game and official and retired_at is null;
  insert into public.result_runs (game_id, official, engine_version, input_hash, result, created_by)
  values (p_game, true, p_engine_version, p_input_hash, p_result, v_uid)
  returning id into v_id;
  update public.games set state = 'finalized', finalized_at = now() where id = p_game;
  return v_id;
end $$;
