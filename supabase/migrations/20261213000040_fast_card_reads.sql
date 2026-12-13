-- Faster score reads on game day. The hole-score read rule ran a chain of checks for every hole row (about 18 per card),
-- which saturated the database when a full field watched the live leaderboard. Same visibility, worked out once per
-- request: the cards a signed-in golfer may see, then a simple membership test per row.

create or replace function private.my_club_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(club_id), '{}') from public.club_members where user_id = (select auth.uid()) and status = 'active';
$$;

-- same rule as private.can_see_card: in one of my clubs, and mine, or I run the game, or it's over, or I've signed my
-- own card in it, or it's in my group
create or replace function private.my_visible_card_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  with me as (select (select auth.uid()) as uid),
  g as (
    select gm.id,
           gm.state in ('finalized', 'cancelled') as locked,
           exists (select 1 from public.club_members m, me where m.club_id = gm.club_id and m.user_id = me.uid and m.role = 'admin' and m.status = 'active')
             or exists (select 1 from public.organizer_assignments o, me where o.game_id = gm.id and o.user_id = me.uid and o.active) as manage,
           exists (select 1 from public.scorecards s, me where s.game_id = gm.id and s.user_id = me.uid and s.signed_at is not null) as signed
      from public.games gm
     where gm.club_id = any (private.my_club_ids()))
  select coalesce(array_agg(c.id), '{}')
    from public.scorecards c join g on g.id = c.game_id, me
   where c.club_id = any (private.my_club_ids())
     and (c.user_id = me.uid or g.locked or g.manage or g.signed
          or exists (select 1 from public.group_members x where x.group_id = c.group_id and x.user_id = me.uid));
$$;

revoke all on function private.my_club_ids(), private.my_visible_card_ids() from public, anon;
grant execute on function private.my_club_ids(), private.my_visible_card_ids() to authenticated;

alter policy "read hole scores" on public.hole_scores using (scorecard_id = any (coalesce((select private.my_visible_card_ids()), '{}')));
alter policy "read scorecards" on public.scorecards using (club_id = any (coalesce((select private.my_club_ids()), '{}')));
