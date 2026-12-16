-- Local only: a platform owner for scripts that act as one (supabase/demo/demo_setup.sql).
-- Production already has a real platform owner; never run this there.
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-00000000aaaa', 'owner@local.test', '{"first_name":"Local","last_name":"Owner"}')
on conflict (id) do nothing;
insert into public.platform_owners (user_id) values ('00000000-0000-0000-0000-00000000aaaa') on conflict do nothing;
