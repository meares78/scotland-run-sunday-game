-- Pine Hollow Golf Club: the public demo at demo.membersgame.com (made-up club, course and golfers).
-- Needs migration 35. Runs as the platform owner, then as the demo account (the club's admin).
begin;
do $$
declare
  v_owner uuid := (select user_id from public.platform_owners order by user_id limit 1);
  v_club uuid;
  v_demo uuid := gen_random_uuid();
  v_v uuid;
  v_pw text := 'pine-hollow-demo';             -- not a secret: the "Try the demo" button signs anyone in
  g record;
  v_id uuid;
begin
  if exists (select 1 from public.clubs where slug = 'demo') then raise exception 'The demo club is already set up'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  v_club := public.create_club('Pine Hollow Golf Club', 'demo', 'America/New_York', null, true);
  update public.clubs set is_demo = true where id = v_club;
  perform public.platform_set_money_mode(v_club, 'money');

  -- the shared demo account (joins the club on sign-up; made its admin below)
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', v_demo, 'authenticated', 'authenticated', 'demo@membersgame.com',
          extensions.crypt(v_pw, extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}',
          jsonb_build_object('first_name', 'Demo', 'last_name', 'Golfer', 'club_id', v_club), now(), now(), '', '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (v_demo::text, v_demo, jsonb_build_object('sub', v_demo::text, 'email', 'demo@membersgame.com', 'email_verified', true), 'email', now(), now(), now());
  insert into private.demo_meta (club_id, user_id, email, password_hash, base_date)
  select v_club, v_demo, 'demo@membersgame.com', encrypted_password, current_date from auth.users where id = v_demo;
  update public.club_members set role = 'admin' where club_id = v_club and user_id = v_demo;
  update public.profiles set handicap_index = 11.4, preferred_tee_name = 'White' where id = v_demo;

  -- made-up members (no sign-in)
  for g in select * from (values
    ('Mark', 'Delaney', 4.2, 'Blue'), ('Tony', 'Russo', 8.7, 'White'), ('Brian', 'Walsh', 12.4, 'White'), ('Kevin', 'Ng', 15.9, 'White'),
    ('Steve', 'Marino', 2.1, 'Blue'), ('Paul', 'Fitzgerald', 18.3, 'Gold'), ('Greg', 'Hanson', 10.6, 'White'), ('Ray', 'Costa', 21.4, 'Gold'),
    ('Jim', 'Okafor', 6.8, 'Blue'), ('Dave', 'Kowalski', 13.7, 'White'), ('Rob', 'Bennett', 9.9, 'White'), ('Matt', 'Sullivan', 16.5, 'Gold'),
    ('Linda', 'Park', 14.2, 'Red (W)'), ('Susan', 'Clarke', 19.8, 'Red (W)'), ('Eddie', 'Vargas', 7.3, 'White'), ('Frank', 'DiNapoli', 24.6, 'Gold')
  ) x(f, l, idx, tee) loop
    v_id := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', lower(g.f || '.' || g.l) || '@pinehollow.example', now(),
            '{"provider":"email","providers":["email"]}', jsonb_build_object('first_name', g.f, 'last_name', g.l, 'club_id', v_club), now(), now(), '', '', '', '');
    update public.profiles set handicap_index = g.idx, preferred_tee_name = g.tee where id = v_id;
  end loop;

  -- from here on, the demo account does the rest, as the club's admin
  delete from public.club_members where club_id = v_club and user_id = v_owner;
  perform set_config('request.jwt.claims', json_build_object('sub', v_demo, 'role', 'authenticated')::text, true);

  v_v := public.create_course(v_club, 'Pine Hollow Golf Club', 'Pine Hollow', 'NJ');
  perform public.save_course_draft(v_v, jsonb_build_object(
    'course', jsonb_build_object('name', 'Pine Hollow Golf Club', 'city', 'Pine Hollow', 'state', 'NJ'),
    'status', 'approved',
    'holes', (select jsonb_agg(jsonb_build_object('hole', i, 'par', par[i], 'si_men', si[i]) order by i)
                from (select '{4,5,3,4,4,4,3,5,4,4,4,3,5,4,4,3,4,5}'::int[] par, '{7,3,15,1,11,9,17,5,13,8,2,16,6,12,4,18,10,14}'::int[] si) a, generate_series(1, 18) i),
    'tees', jsonb_build_array(
      jsonb_build_object('name', 'Blue', 'gender', 'M', 'rating', 72.1, 'slope', 132, 'verified', true,
        'yards', '[402,538,186,441,377,395,168,551,412,389,446,201,527,364,421,157,398,566]'::jsonb),
      jsonb_build_object('name', 'White', 'gender', 'M', 'rating', 70.2, 'slope', 127, 'verified', true,
        'yards', '[381,512,164,418,356,372,149,528,391,368,421,178,503,341,398,138,377,541]'::jsonb),
      jsonb_build_object('name', 'Gold', 'gender', 'M', 'rating', 67.6, 'slope', 118, 'verified', true,
        'yards', '[352,481,138,389,327,344,126,497,362,338,392,151,472,312,367,117,349,508]'::jsonb),
      jsonb_build_object('name', 'Red', 'gender', 'F', 'rating', 70.6, 'slope', 123, 'verified', true,
        'yards', '[318,442,112,351,296,311,104,458,329,305,355,128,431,281,334,98,316,467]'::jsonb,
        'si', '[5,1,17,3,11,9,15,7,13,6,2,18,4,12,8,16,10,14]'::jsonb))));
  perform public.publish_course_draft(v_v);

  perform public.save_club_draft(v_club, 'America/New_York', jsonb_build_object(
    'branding', jsonb_build_object('club_name', 'Pine Hollow', 'app_name', 'Member''s Game', 'full_name', 'Pine Hollow Member''s Game',
                                   'description', 'Pine Hollow Member''s Game: sign-ups, groups, live scoring and payouts.'),
    'features', jsonb_build_object('bets', true, 'vegas', true, 'season', true, 'team_bets', true),
    'season', jsonb_build_object('rank_by', 'winnings'),
    'main_day', 0,
    'game_days', jsonb_build_array(jsonb_build_object('day', 0, 'name', 'Sunday Game', 'format', 'sunday-game')),
    'formats', jsonb_build_array(jsonb_build_object('key', 'sunday-game', 'name', 'Sunday Game', 'rules', jsonb_build_object(
      'format', jsonb_build_object('kind', 'stroke'), 'minPlayers', 8, 'skinsBasis', 'gross', 'allowancePct', 100,
      'feeTwosCents', 1000, 'paidFraction', 0.25, 'feeSkinsCents', 1000, 'skinsMaxToPar', null, 'feeLowNetCents', 2000,
      'feeLowGrossCents', 0, 'payoutLastToFirst', 0.2, 'twosParThreesOnly', false, 'minGolfersPerGroup', 2)))), 'Demo club');
  perform public.publish_club_draft(v_club);
end $$;

select c.name, c.slug, c.is_demo, c.money_mode,
       (select count(*) from public.club_members m where m.club_id = c.id) as members,
       (select string_agg(p.first_name || ' ' || p.last_name, ', ') from public.club_members m join public.profiles p on p.id = m.user_id where m.club_id = c.id and m.role = 'admin') as admins,
       (select count(*) from public.games g where g.club_id = c.id) as games
  from public.clubs c where c.slug = 'demo';
commit;
