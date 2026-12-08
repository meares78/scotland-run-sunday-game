-- A game whose date has passed with no scores entered wasn't played: close it ('cancelled') so it drops out
-- of every list. Nothing is deleted (sign-ups and setup stay on record). Games with scores are left for the
-- organizer to finish and finalize. The test game is left alone (admins reset it whenever they like).

create or replace function public.close_unplayed_games() returns integer
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform set_config('app.audit_reason', 'Closed: the date passed with no scores entered', true);
  update public.games g set state = 'cancelled'
   where not g.is_demo
     and g.state in ('registration_open', 'registration_closed', 'groups_published', 'ready_to_play')
     and g.game_date < (now() at time zone private.club_tz(g.club_id))::date
     and not exists (select 1 from public.hole_scores h join public.scorecards c on c.id = h.scorecard_id where c.game_id = g.id);
  get diagnostics n = row_count;
  perform set_config('app.audit_reason', '', true);
  return n;
end $$;
revoke execute on function public.close_unplayed_games() from public, anon;
grant execute on function public.close_unplayed_games() to authenticated;

select public.close_unplayed_games();
