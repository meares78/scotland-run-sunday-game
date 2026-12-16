-- Picking up (X): a golfer can take an X on a hole instead of finishing it. Stored as gross = 0.
-- An X is out of low net and low gross (DNF) but the golfer's other holes still count for skins and twos.
-- Stableford: 0 points. Better ball: partners' balls count. Match-play bets: the X loses the hole (both X = halved).
-- Vegas needs every score, so an X leaves that hole unsettled. Rounds with an X don't count toward exchange odds form.

alter table public.hole_scores drop constraint hole_scores_gross_check;
alter table public.hole_scores add constraint hole_scores_gross_check check (gross between 0 and 20);
comment on column public.hole_scores.gross is 'Actual strokes, never adjusted. 0 = picked up (X): no score on that hole.';

create or replace function public.save_hole_score(
  p_scorecard uuid, p_hole smallint, p_gross smallint, p_base_version int, p_mutation uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_card public.scorecards;
  v_row public.hole_scores;
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then raise exception 'Not signed in'; end if;
  if p_hole not between 1 and 18 or p_gross not between 0 and 20 then raise exception 'Invalid hole or score'; end if;  -- 0 = picked up (X)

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

-- odds form: only finished rounds with a real score on every hole
create or replace function private.ex_form(p_user uuid, p_club uuid, p_before date, p_n int)
returns table (over float8, rounds int) language sql stable security definer set search_path = '' as $$
  with r as (
    select g.game_date, sum(h.gross)::float8 as gross, ts.course_rating::float8 as rating, ts.slope::float8 as slope, hs.handicap_index::float8 as idx
      from public.scorecards c
      join public.games g on g.id = c.game_id and g.state = 'finalized' and not g.is_demo and g.club_id = p_club and g.game_date < p_before
      join public.handicap_snapshots hs on hs.game_id = c.game_id and hs.user_id = c.user_id
      join public.tee_sets ts on ts.id = hs.tee_set_id
      join public.hole_scores h on h.scorecard_id = c.id
     where c.user_id = p_user
     group by g.game_date, c.id, ts.course_rating, ts.slope, hs.handicap_index
    having count(*) = 18 and bool_and(h.gross > 0)
     order by g.game_date desc
     limit greatest(p_n, 1)),
  w as (select (gross - rating) * 113 / slope - idx as over, row_number() over (order by game_date desc) as k from r)
  select sum(over * (p_n - k + 1)) / nullif(sum(p_n - k + 1), 0), count(*)::int from w;
$$;
create or replace function private.ex_baseline(p_club uuid) returns float8
language sql stable security definer set search_path = '' as $$
  with r as (
    select (sum(h.gross)::float8 - ts.course_rating) * 113 / ts.slope - hs.handicap_index as over
      from public.scorecards c
      join public.games g on g.id = c.game_id and g.state = 'finalized' and not g.is_demo and g.club_id = p_club and g.game_date > current_date - 365
      join public.handicap_snapshots hs on hs.game_id = c.game_id and hs.user_id = c.user_id
      join public.tee_sets ts on ts.id = hs.tee_set_id
      join public.hole_scores h on h.scorecard_id = c.id
     group by c.id, ts.course_rating, ts.slope, hs.handicap_index
    having count(*) = 18 and bool_and(h.gross > 0))
  select case when count(*) >= 10 then avg(over) else 3.0 end from r;
$$;

-- measurement: each X taken (hole number only)
create or replace function analytics.t_hole_picked_up() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.gross = 0 and (tg_op = 'INSERT' or old.gross is distinct from 0) then
    perform analytics.emit('score_picked_up', 'x:' || new.scorecard_id || ':' || new.hole_number || ':' || new.version, new.club_id,
      (select user_id from public.scorecards where id = new.scorecard_id), (select game_id from public.scorecards where id = new.scorecard_id),
      jsonb_build_object('hole', new.hole_number), coalesce(new.updated_at, now()), 'server', coalesce((select auth.uid()), new.updated_by), 'pick_up');
  end if;
  return null;
end $$;
create trigger zz_analytics_x after insert or update of gross on public.hole_scores for each row execute function analytics.t_hole_picked_up();

insert into analytics.features (key, name, category, eligibility, released_on, use_events, view_screens, sort, description) values
('pick_up', 'Picking up (X)', 'Scoring', 'member', current_date, '{score_picked_up}', '{}', 98,
 'Scorekeepers enter X for a hole a golfer picked up on, instead of a made-up score. Success: X used in place of fake scores; guardrail: no rise in score corrections.')
on conflict (key) do nothing;
insert into analytics.event_registry (name, category, source, meaningful, organizer, feature_key, required_props, description) values
('score_picked_up', 'scoring', 'server', true, false, 'pick_up', '{hole}', 'A golfer''s hole was entered as X (picked up).')
on conflict (name) do nothing;
