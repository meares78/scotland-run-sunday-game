-- Scotland Run course v1, the Sunday Game rule set v1, and the Sunday Game series.
-- Men's ratings confirmed by the organizer on 2026-11-27. Women's ratings from GAP (unverified).
do $$
declare
  v_course uuid;
  v_version uuid;
  v_rules uuid;
  v_series uuid;
  v_tee uuid;
  r record;
begin
  insert into public.courses (name, city, state) values ('Scotland Run Golf Club', 'Williamstown', 'NJ')
  returning id into v_course;

  insert into public.course_versions (course_id, version, status, notes)
  values (v_course, 1, 'partially_verified',
          'Pars and men''s stroke index: GolfPass + GAP. Men''s ratings confirmed by organizer 2026-11-27. Women''s ratings unverified (GAP). Women''s stroke index unknown.')
  returning id into v_version;

  insert into public.holes (course_version_id, hole_number, par, stroke_index_men)
  select v_version, n, par, si from (values
    (1,5,8),(2,4,4),(3,4,12),(4,3,18),(5,4,2),(6,4,14),(7,4,10),(8,4,6),(9,3,16),
    (10,5,11),(11,4,13),(12,4,3),(13,3,9),(14,4,15),(15,3,17),(16,4,7),(17,4,1),(18,5,5)
  ) as t(n, par, si);

  for r in select * from (values
    ('Black','M',72.3,139,6810,true,1, array[520,454,370,165,457,315,372,406,223,545,404,465,217,315,164,402,486,530]),
    ('Black/Blue','M',71.6,138,null,true,2, null::int[]),
    ('Blue','M',71.1,136,6516,true,3, array[510,435,365,153,451,312,357,385,212,510,374,445,200,304,153,375,461,514]),
    ('Blue/White','M',70.3,133,6332,true,4, array[510,418,365,153,431,312,357,353,191,510,374,434,172,304,153,360,421,514]),
    ('White','M',69.5,131,6138,true,5, array[493,418,332,143,431,303,340,353,191,492,338,434,172,275,140,360,421,502]),
    ('White/Green','M',68.1,128,5854,true,6, array[493,392,332,143,394,303,340,304,167,492,338,380,155,275,140,332,372,502]),
    ('Green','M',66.9,123,5554,true,7, array[470,392,271,112,394,265,302,304,167,468,318,380,155,252,135,332,372,465]),
    ('White','F',75.5,140,6138,false,8, array[493,418,332,143,431,303,340,353,191,492,338,434,172,275,140,360,421,502]),
    ('Green','F',72.5,130,5554,false,9, array[470,392,271,112,394,265,302,304,167,468,318,380,155,252,135,332,372,465]),
    ('Green/Red','F',70.7,127,null,false,10, null::int[]),
    ('Red','F',69.4,122,5010,false,11, array[420,371,241,90,367,230,285,281,135,438,302,290,130,238,118,272,363,439])
  ) as t(name, gender, cr, slope, yards, verified, sort, holes) loop
    insert into public.tee_sets (course_version_id, name, gender, course_rating, slope, par, total_yards, verified, sort_order)
    values (v_version, r.name, r.gender::public.tee_gender, r.cr, r.slope, 71, r.yards, r.verified, r.sort)
    returning id into v_tee;
    if r.holes is not null then
      insert into public.tee_hole_yardages (tee_set_id, hole_number, yards)
      select v_tee, i, r.holes[i] from generate_series(1, 18) i;
    end if;
  end loop;

  insert into public.rule_sets (name, version, fee_low_net_cents, fee_skins_cents, fee_twos_cents, min_players, config)
  values ('Sunday Game', 1, 2000, 1000, 1000, 8, jsonb_build_object(
    'feeLowNetCents', 2000, 'feeSkinsCents', 1000, 'feeTwosCents', 1000,
    'minPlayers', 8, 'paidFraction', 0.25, 'payoutLastToFirst', 0.25,
    'skinsBasis', 'gross', 'skinsMaxToPar', null, 'twosParThreesOnly', false,
    'unitCents', 100, 'allowancePct', 100,
    'rollover', 'skins<->twos, both->low net',
    'confirmedOn', '2026-11-27'))
  returning id into v_rules;

  insert into public.game_series (name, course_id, day_of_week, default_rule_set_id, default_course_version_id)
  values ('Sunday Game', v_course, 0, v_rules, v_version)
  returning id into v_series;
end $$;

-- Sanity checks: 18 holes, par 71, stroke indexes 1..18 once each, yardage totals match
do $$
declare v_bad int;
begin
  if (select sum(par) from public.holes) <> 71 then raise exception 'Par total is not 71'; end if;
  if (select count(distinct stroke_index_men) from public.holes) <> 18 then raise exception 'Stroke index not 1..18'; end if;
  select count(*) into v_bad from public.tee_sets t
   where t.total_yards is not null
     and t.total_yards <> (select sum(yards) from public.tee_hole_yardages y where y.tee_set_id = t.id);
  if v_bad > 0 then raise exception '% tee(s) have hole yardages that do not add up', v_bad; end if;
end $$;

select public.ensure_upcoming_games();
