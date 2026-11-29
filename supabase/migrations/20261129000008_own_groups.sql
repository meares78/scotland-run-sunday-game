-- Golfers say at sign-up whether they need a group or already have their own
-- (playing with friends, some of whom may not be in the game). The organizer links own groups up.
-- Golfers can change this until sign-ups close (existing "update own registration" policy).
alter table public.registrations
  add column has_own_group boolean not null default false,
  add column group_note text check (char_length(group_note) <= 120);
