-- Venmo username on the golfer profile, for settling entry fees and winnings outside the app.
alter table public.profiles
  add column venmo_handle text
  check (venmo_handle ~ '^[A-Za-z0-9_-]{5,30}$');
comment on column public.profiles.venmo_handle is 'Venmo username without the @. Shown to signed-in golfers only.';
