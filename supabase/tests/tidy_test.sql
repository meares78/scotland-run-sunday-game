-- Profile tidying matches src/lib/normalize.ts (local only).
\set ON_ERROR_STOP 1
begin;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
select pg_temp.check(private.tidy_name(a) = b, a || ' -> ' || b) from (values
  ('RYAN', 'Ryan'), ('DIMPERIO', 'Dimperio'), ('richard', 'Richard'), ('wisdo jr', 'Wisdo Jr.'), ('SMITH III', 'Smith III'),
  ('o''brien', 'O''Brien'), ('O’NEILL', 'O''Neill'), ('smith-jones', 'Smith-Jones'), ('MCNULTY', 'McNulty'), ('mary ann', 'Mary Ann'),
  ('  tom   ', 'Tom'), ('mack', 'Mack'), ('d''angelo', 'D''Angelo'), ('van der berg', 'Van Der Berg'),
  ('McNulty', 'McNulty'), ('DiLullo', 'DiLullo'), ('DeAngelis', 'DeAngelis'), ('MacDonald', 'MacDonald'), ('van Dyke', 'van Dyke'), ('J', 'J')) v(a, b);
select pg_temp.check(private.tidy_phone(a) is not distinct from b, coalesce(a, 'null') || ' -> ' || coalesce(b, 'null')) from (values
  ('6095551234', '(609) 555-1234'), ('1-609-555-1234', '(609) 555-1234'), ('609.555.1234', '(609) 555-1234'), ('18564432681', '(856) 443-2681'),
  ('85636658', '85636658'), ('+44 20 7946 0958', '+44 20 7946 0958'), ('  ', null), ('(864) 590-4590', '(864) 590-4590')) v(a, b);
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000e1', 'caps@x.test', '{"first_name":"RYAN","last_name":"DIMPERIO"}');
select pg_temp.check((select first_name || ' ' || last_name from public.profiles where id = '00000000-0000-0000-0000-0000000000e1') = 'Ryan Dimperio', 'sign-up in caps is tidied');
update public.profiles set phone = '856 555 0100', venmo_handle = ' @Ryan-D ', ghin_number = '12 345 67', last_name = 'wisdo jr' where id = '00000000-0000-0000-0000-0000000000e1';
select pg_temp.check((select phone = '(856) 555-0100' and venmo_handle = 'Ryan-D' and ghin_number = '1234567' and last_name = 'Wisdo Jr.' from public.profiles where id = '00000000-0000-0000-0000-0000000000e1'), 'profile save is tidied');
select 'ALL TIDY TESTS PASSED';
rollback;
