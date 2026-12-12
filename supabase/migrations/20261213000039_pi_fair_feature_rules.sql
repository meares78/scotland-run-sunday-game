-- Product Intelligence: feature rules only run with a fair look (full 4 weeks of app tracking and at least 3 completed
-- games); recommendation numbers never repeat after one is removed.

create or replace function analytics.pi_add_recommendation(p jsonb, p_source text, p_report uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_prev analytics.recommendations; v_pr record; v_n int; v_code text;
begin
  select * into v_prev from analytics.recommendations where fingerprint = p ->> 'fingerprint' and status <> 'superseded' order by created_at desc limit 1;
  if found then
    if v_prev.status not in ('rejected', 'evaluated', 'release_rejected') then return null; end if;          -- already open
    if v_prev.status = 'rejected' and v_prev.decided_at > now() - interval '120 days'
       and coalesce((p ->> 'affected_users')::int, 0) < coalesce(v_prev.affected_users, 0) * 1.5 then return null; end if;   -- nothing materially new
    if v_prev.status = 'evaluated' and coalesce(v_prev.evaluation ->> 'verdict', '') in ('successful', 'promising') then return null; end if;
  end if;
  select * into v_pr from analytics.pi_priority(coalesce((p ->> 'affected_users')::int, 0), coalesce((p ->> 'severity')::int, 2), coalesce((p ->> 'benefit')::int, 2),
                                                coalesce(p ->> 'confidence', 'low'), coalesce(p ->> 'complexity', 'medium'), coalesce(p ->> 'risk', 'medium'));
  select coalesce(max(nullif(substring(code from '^PI-[0-9]+-([0-9]+)'), '')::int), 0) + 1 into v_n from analytics.recommendations where code like 'PI-' || extract(year from now()) || '-%';
  v_code := 'PI-' || extract(year from now()) || '-' || lpad(v_n::text, 3, '0');
  insert into analytics.recommendations (code, source, title, problem, evidence, hypothesis, proposed_change, success_metric, guardrail_metrics, target,
    area, category, fingerprint, metrics, observation_period, affected_users, sample_size, expected_benefit, complexity, risk, confidence,
    priority_score, priority_reasoning, baseline, measurement_period, acceptance_criteria, unintended, link, sensitive_areas, report_id, rule)
  values (v_code, p_source, left(p ->> 'title', 140), p ->> 'problem', coalesce(p -> 'evidence', '{}'), p ->> 'hypothesis', p ->> 'proposed_change',
    (select key from analytics.metric_definitions where key = p ->> 'success_metric'),
    coalesce(array(select jsonb_array_elements_text(p -> 'guardrail_metrics')), '{}'), p ->> 'target',
    p ->> 'area', p ->> 'category', p ->> 'fingerprint', coalesce(p -> 'metrics', '{}'), p ->> 'observation_period',
    (p ->> 'affected_users')::int, (p ->> 'sample_size')::int, p ->> 'expected_benefit', coalesce(p ->> 'complexity', 'medium'), coalesce(p ->> 'risk', 'medium'),
    coalesce(p ->> 'confidence', 'low'), v_pr.score,
    v_pr.reasoning || case when v_prev.id is not null then ' Raised before (' || v_prev.code || ', ' || v_prev.status || '); shown again because the evidence is materially larger.' else '' end,
    p -> 'baseline', p ->> 'measurement_period', coalesce(array(select jsonb_array_elements_text(p -> 'acceptance_criteria')), '{}'), p ->> 'unintended',
    p ->> 'link', coalesce(array(select jsonb_array_elements_text(p -> 'sensitive_areas')), '{}'), p_report, p ->> 'rule')
  returning id into v_id;
  update analytics.recommendations r set scope_hash = analytics.pi_scope_hash(r) where id = v_id;
  insert into analytics.recommendation_history (recommendation_id, actor, status, note) values (v_id, p_source, 'proposed', p ->> 'rule');
  return v_id;
end $$;

create or replace function analytics.pi_build_report(p_week date, p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  w0 date := p_week; w1 date := p_week + 6; f4 date := p_week - 28; s jsonb := (select pi from analytics.settings);
  v_min int := coalesce((s ->> 'min_sample')::int, 10);
  v_rep analytics.pi_reports; v_run bigint; d jsonb; cur jsonb; prev jsonb; k4 jsonb; k8 jsonb; ky jsonb; feats jsonb; feats_prev jsonb; feats4 jsonb;
  hc jsonb; hp jsonb; h4 jsonb; fun4 jsonb; life jsonb; q jsonb; v_quality text; v_reasons text[] := '{}'; recs jsonb := '[]'; x jsonb; v_id uuid;
  v_track timestamptz := (select tracking_started_at from analytics.settings); v_games jsonb; v_games4 int; v_regs int; v_mism int;
begin
  if p_week <> date_trunc('week', p_week)::date then raise exception 'A report week starts on a Monday'; end if;
  insert into analytics.pi_reports (week_start) values (p_week) on conflict (week_start) do nothing;
  select * into v_rep from analytics.pi_reports where week_start = p_week for update;
  if v_rep.status = 'ready' and not p_force then return jsonb_build_object('week', p_week, 'status', 'already built'); end if;
  insert into analytics.pi_runs (kind, week_start) values ('report', p_week) returning id into v_run;
  update analytics.pi_reports set status = 'building', attempts = attempts + 1, error = null where id = v_rep.id;
  perform set_config('analytics.internal', 'on', true);
  perform analytics.refresh(true);

  -- comparisons: previous week; average of the 4 and 8 weeks before; same week last year (when there's data)
  cur := analytics.kpis(w0, w1, null);
  prev := analytics.kpis(w0 - 7, w1 - 7, null);
  select jsonb_object_agg(key, a) into k4 from (select key, round(avg(val), 1) a from (select e.key, (e.value #>> '{}')::numeric val
      from generate_series(1, 4) i, jsonb_each(analytics.kpis(w0 - 7 * i, w1 - 7 * i, null)) e where jsonb_typeof(e.value) = 'number') z group by key) y;
  if exists (select 1 from analytics.events where event_ts < (w0 - 7 * 8)::timestamp) then
    select jsonb_object_agg(key, a) into k8 from (select key, round(avg(val), 1) a from (select e.key, (e.value #>> '{}')::numeric val
      from generate_series(1, 8) i, jsonb_each(analytics.kpis(w0 - 7 * i, w1 - 7 * i, null)) e where jsonb_typeof(e.value) = 'number') z group by key) y;
  end if;
  if exists (select 1 from analytics.events where event_ts < (w0 - 364)::timestamp) then ky := analytics.kpis(w0 - 364, w1 - 364, null); end if;

  feats := public.analytics_features(w0, w1, null);
  feats_prev := public.analytics_features(w0 - 7, w1 - 7, null);
  feats4 := public.analytics_features(f4, w1, null);
  hc := analytics.health_summary(w0, w1, null); hp := analytics.health_summary(w0 - 7, w1 - 7, null); h4 := analytics.health_summary(f4, w1, null);
  fun4 := public.analytics_funnels(f4, w1, null);
  life := (public.analytics_retention('first_activity', 'week', w0 - 56, w1, null)) -> 'lifecycle';
  q := public.analytics_quality(w0, w1);
  select count(*) into v_regs from public.profiles where not is_guest and not is_demo and analytics.local_day(created_at, null) between w0 and w1;
  v_games := (select jsonb_build_object(
      'scheduled', count(*), 'with_signups', count(*) filter (where exists (select 1 from public.registrations r where r.game_id = g.id and r.status = 'registered')),
      'completed', count(*) filter (where state = 'finalized'), 'cancelled', count(*) filter (where state = 'cancelled'),
      'weekend', count(*) filter (where extract(isodow from game_date) >= 6), 'weekday', count(*) filter (where extract(isodow from game_date) < 6),
      'median_hours_to_final', percentile_cont(0.5) within group (order by extract(epoch from finalized_at - (game_date + 1)::timestamp) / 3600) filter (where state = 'finalized'))
    from public.games g join public.clubs c on c.id = g.club_id and not c.is_demo where not g.is_demo and g.game_date between w0 and w1);

  -- can the numbers be trusted this week?
  select count(*) into v_mism from jsonb_array_elements(q -> 'reconciliation') r
   where abs((r ->> 'records')::int - (r ->> 'events')::int) > greatest(2, 0.02 * (r ->> 'records')::int);
  if v_mism > 0 then v_reasons := array_append(v_reasons, v_mism || ' records-vs-events check(s) disagree'); end if;
  if (q -> 'refreshes' -> 0 ->> 'ok') = 'false' then v_reasons := array_append(v_reasons, 'the last summary refresh failed'); end if;
  if v_track < w1::timestamp and coalesce((select sum((x2 ->> 'client')::int) from jsonb_array_elements(q -> 'daily') x2), 0) = 0 then
    v_reasons := array_append(v_reasons, 'no app events arrived during the week'); end if;
  v_quality := case when cardinality(v_reasons) > 0 then 'unreliable'
                    when v_track > w0::timestamp or coalesce((cur ->> 'active_users')::int, 0) < v_min then 'limited' else 'ok' end;
  if v_quality = 'limited' then
    v_reasons := array_append(v_reasons, case when v_track >= w1::timestamp then 'app tracking began after this week ('
                                   || to_char(v_track at time zone 'America/New_York', 'Mon DD') || '): games, scores, bets and accounts come from records; feature use and screens aren''t covered'
                                 when v_track > w0::timestamp then 'app tracking started part-way through this week ('
                                   || to_char(v_track at time zone 'America/New_York', 'Dy Mon DD') || '); behaviour numbers cover only part of it' else 'fewer than '
                                   || v_min || ' active people: weekly changes are noise, 4-week views are used' end);
  end if;

  d := jsonb_build_object(
    'period', jsonb_build_object('from', w0, 'to', w1, 'label', to_char(w0, 'Mon DD') || ' – ' || to_char(w1, 'Mon DD, YYYY'), 'timezone', 'America/New_York',
                                 'holidays', analytics.pi_holidays(w0, w1)),
    'quality', jsonb_build_object('verdict', v_quality, 'reasons', to_jsonb(v_reasons), 'tracking_started_at', v_track, 'checks', q -> 'reconciliation',
                                  'rejected', q -> 'rejected', 'last_event', q -> 'last_event'),
    'scorecard', jsonb_build_object('current', cur, 'previous', prev, 'avg_4w', k4, 'avg_8w', k8, 'prior_year', ky,
        'registrations', v_regs, 'registrations_prev', (select count(*) from public.profiles where not is_guest and not is_demo and analytics.local_day(created_at, null) between w0 - 7 and w1 - 7),
        'weekly_trend', (select jsonb_agg(jsonb_build_object('week', w0 - 7 * i, 'k', analytics.kpis(w0 - 7 * i, w1 - 7 * i, null)) order by i desc) from generate_series(0, 3) i)),
    'games', v_games,
    'features', feats, 'features_prev', feats_prev, 'features_4w', feats4,
    'health', jsonb_build_object('week', hc, 'previous', hp, 'four_weeks', h4),
    'journeys_4w', fun4, 'lifecycle', life,
    'off_season', coalesce((v_games ->> 'scheduled')::int, 0) = 0,
    'min_sample', v_min
  );

  -- ---------------- deterministic recommendation rules (4-week windows; only data fixes when data is unreliable)
  if v_quality = 'unreliable' then
    recs := recs || jsonb_build_object('rule', 'data_quality', 'fingerprint', 'data_quality:' || md5(array_to_string(v_reasons, ',')),
      'title', 'Fix the tracking problem before trusting this week''s numbers', 'area', 'Measurement', 'category', 'data_quality',
      'problem', 'The weekly numbers can''t be trusted: ' || array_to_string(v_reasons, '; ') || '.',
      'evidence', jsonb_build_object('checks', q -> 'reconciliation', 'reasons', to_jsonb(v_reasons)),
      'proposed_change', 'Find why the records and events disagree (or why collection stopped) and correct the instrumentation, then re-run this week''s report.',
      'expected_benefit', 'Recommendations rest on numbers that match what really happened.', 'success_metric', null,
      'acceptance_criteria', jsonb_build_array('Every records-vs-events check matches on Data Quality', 'App events arrive every day'),
      'affected_users', coalesce((cur ->> 'active_users')::int, 0), 'sample_size', coalesce((cur ->> 'active_users')::int, 0),
      'severity', 3, 'benefit', 3, 'confidence', 'high', 'complexity', 'small', 'risk', 'low', 'observation_period', w0 || ' to ' || w1,
      'link', '/analytics/quality', 'measurement_period', 'Next weekly report');
  else
    -- games left without results
    if coalesce((fun4 -> 'game_ops' ->> 'abandoned')::int, 0) >= 1 then
      recs := recs || jsonb_build_object('rule', 'stalled_games', 'fingerprint', 'stalled_games',
        'title', 'Remind organizers when a game passes its date without results', 'area', 'Game day', 'category', 'organizer_efficiency',
        'problem', (fun4 -> 'game_ops' ->> 'abandoned') || ' game(s) in the last 4 weeks passed their date without official results, so golfers saw no results or payouts.',
        'evidence', fun4 -> 'game_ops', 'success_metric', 'completion_rate', 'guardrail_metrics', jsonb_build_array('error_rate'),
        'baseline', analytics.pi_metric('completion_rate', f4, w1), 'target', 'Proposed target: no game left without results for more than a day',
        'proposed_change', 'On the organizer''s home screen and Organize page, show a clear "Finish the game" prompt the day after a game that has scores but no official results.',
        'expected_benefit', 'Golfers get results and payouts the same weekend; organizers don''t have to remember.',
        'acceptance_criteria', jsonb_build_array('Prompt shows for organizers of a game dated yesterday or earlier with scores and no results', 'Prompt links straight to the finalize step', 'Prompt disappears once results are official or the game is cancelled'),
        'unintended', 'Could nag on rain-outs; the prompt should offer "Cancel this game" too.',
        'affected_users', (fun4 -> 'participation' -> 'steps' -> 0 ->> 'n')::int, 'sample_size', (fun4 -> 'game_ops' -> 'steps' -> 0 ->> 'n')::int,
        'severity', 3, 'benefit', 3, 'confidence', case when (fun4 -> 'game_ops' -> 'steps' -> 0 ->> 'n')::int >= 4 then 'medium' else 'low' end,
        'complexity', 'small', 'risk', 'low', 'observation_period', f4 || ' to ' || w1, 'link', '/analytics/journeys', 'measurement_period', '30 days after release');
    end if;
    -- refused score saves
    if coalesce((h4 ->> 'score_saves')::int, 0) >= 100 and (h4 ->> 'score_failures')::numeric / (h4 ->> 'score_saves')::numeric >= 0.02 then
      recs := recs || jsonb_build_object('rule', 'score_refusals', 'fingerprint', 'score_refusals',
        'title', 'Stop two scorekeepers from overwriting each other''s scores', 'area', 'Scoring', 'category', 'reliability',
        'problem', round(100.0 * (h4 ->> 'score_failures')::numeric / (h4 ->> 'score_saves')::numeric, 1) || '% of hole saves were refused in the last 4 weeks because someone else had changed the score first.',
        'evidence', jsonb_build_object('saves', h4 ->> 'score_saves', 'refused', h4 ->> 'score_failures'), 'success_metric', 'score_failure_rate',
        'guardrail_metrics', jsonb_build_array('error_rate'), 'baseline', analytics.pi_metric('score_failure_rate', f4, w1),
        'target', 'Proposed target: under 1% refused', 'proposed_change', 'When a save is refused, show both scores side by side and let the scorekeeper pick, instead of an error; warn when two people are keeping the same group.',
        'expected_benefit', 'Fewer re-entered holes and fewer wrong scores on the card.',
        'acceptance_criteria', jsonb_build_array('A refused save shows the other person''s score and who entered it', 'No score is ever saved without the scorekeeper confirming', 'Existing conflict protection is unchanged'),
        'unintended', 'Touches score saving: needs careful testing.', 'sensitive_areas', jsonb_build_array('scoring'),
        'affected_users', (h4 ->> 'error_users')::int, 'sample_size', (h4 ->> 'score_saves')::int, 'severity', 3, 'benefit', 2, 'confidence', 'high',
        'complexity', 'medium', 'risk', 'high', 'observation_period', f4 || ' to ' || w1, 'link', '/analytics/health', 'measurement_period', '4 game weeks after release');
    end if;
    -- app errors
    if coalesce((h4 ->> 'sessions')::int, 0) >= 30 and (h4 ->> 'sessions_with_error')::numeric / (h4 ->> 'sessions')::numeric >= 0.05 then
      x := (public.analytics_health(f4, w1, null)) -> 'errors' -> 0;
      recs := recs || jsonb_build_object('rule', 'top_error', 'fingerprint', 'top_error:' || md5(coalesce(x ->> 'message', '')),
        'title', 'Fix the most common app error' || coalesce(' on ' || (x ->> 'screen'), ''), 'area', 'Reliability', 'category', 'reliability',
        'problem', round(100.0 * (h4 ->> 'sessions_with_error')::numeric / (h4 ->> 'sessions')::numeric, 1) || '% of sessions hit an app error in the last 4 weeks. The most common one affected ' || coalesce(x ->> 'users', '?') || ' people.',
        'evidence', jsonb_build_object('error_group', x -> 'kind', 'occurrences', x -> 'n', 'people', x -> 'users', 'versions', x -> 'versions', 'browsers', x -> 'browsers'),
        'success_metric', 'error_rate', 'baseline', analytics.pi_metric('error_rate', f4, w1), 'target', 'Proposed target: under 2% of sessions',
        'proposed_change', 'Reproduce and fix the top grouped error (see Product health → Errors).', 'expected_benefit', 'Fewer interrupted tasks.',
        'acceptance_criteria', jsonb_build_array('The error no longer occurs in the affected screen and browser', 'A test covers the case'),
        'affected_users', (x ->> 'users')::int, 'sample_size', (h4 ->> 'sessions')::int, 'severity', 2, 'benefit', 2, 'confidence', 'medium',
        'complexity', 'medium', 'risk', 'low', 'observation_period', f4 || ' to ' || w1, 'link', '/analytics/health', 'measurement_period', '14 days after release');
    end if;
    -- slow hole saves
    if coalesce((h4 ->> 'score_saves')::int, 0) >= 50 and coalesce((h4 ->> 'save_p95')::numeric, 0) > 3000 then
      recs := recs || jsonb_build_object('rule', 'slow_saves', 'fingerprint', 'slow_saves', 'title', 'Make hole saves faster on the course', 'area', 'Scoring', 'category', 'performance',
        'problem', 'The slowest 5% of hole saves took over ' || round((h4 ->> 'save_p95')::numeric / 1000, 1) || ' seconds in the last 4 weeks.',
        'evidence', jsonb_build_object('save_p50', h4 -> 'save_p50', 'save_p95', h4 -> 'save_p95'), 'success_metric', null, 'guardrail_metrics', jsonb_build_array('score_failure_rate'),
        'baseline', analytics.pi_metric('save_p95', f4, w1), 'target', 'Proposed target: p95 under 2 seconds',
        'proposed_change', 'Show the save as done immediately and confirm in the background, with a clear retry if it fails.',
        'acceptance_criteria', jsonb_build_array('The next hole opens without waiting', 'A failed save is shown and retried, never lost silently'),
        'unintended', 'Touches score saving.', 'sensitive_areas', jsonb_build_array('scoring'), 'affected_users', (h4 ->> 'error_users')::int,
        'sample_size', (h4 ->> 'score_saves')::int, 'severity', 2, 'benefit', 2, 'confidence', 'medium', 'complexity', 'medium', 'risk', 'high',
        'observation_period', f4 || ' to ' || w1, 'link', '/analytics/health', 'measurement_period', '4 game weeks after release');
    end if;
    -- features: hard to find, or tried and not kept
    -- Feature rules need a fair look: app tracking for the whole 4 weeks (some features are only seen in the app) and
    -- at least 3 completed games, since most member features are used once per game.
    select count(*) into v_games4 from public.games g join public.clubs c on c.id = g.club_id and not c.is_demo
     where not g.is_demo and g.state = 'finalized' and g.game_date between f4 and w1;
    if v_track <= f4::timestamp and v_games4 >= 3 then
    for x in select * from jsonb_array_elements(feats4) loop
      if (x ->> 'eligible')::int >= v_min and (x ->> 'measured_by') = 'actions' and (x ->> 'eligibility') in ('member', 'bets', 'season', 'team_bets', 'exchange')
         and (x ->> 'users')::int * 10 < (x ->> 'eligible')::int and (x ->> 'released_on' is null or (x ->> 'released_on')::date < w0 - 28) then
        recs := recs || jsonb_build_object('rule', 'discoverability', 'fingerprint', 'discoverability:' || (x ->> 'key'),
          'title', 'Help golfers find ' || (x ->> 'name'), 'area', x ->> 'category', 'category', 'feature_discoverability',
          'problem', 'Only ' || (x ->> 'users') || ' of ' || (x ->> 'eligible') || ' eligible active golfers used ' || (x ->> 'name') || ' in the last 4 weeks.',
          'evidence', jsonb_build_object('users', x -> 'users', 'eligible', x -> 'eligible', 'viewers', x -> 'viewers'),
          'hypothesis', case when (x ->> 'viewers')::int > (x ->> 'users')::int * 2 then 'People open it but don''t complete it: it may be hard to use rather than hard to find.' else 'People may not know it exists.' end,
          'success_metric', 'feature_adoption', 'guardrail_metrics', jsonb_build_array('error_rate'), 'baseline', analytics.pi_metric('feature:' || (x ->> 'key'), f4, w1),
          'target', 'Proposed target: decide after a 4-week trial; adoption alone is not the goal',
          'proposed_change', 'Show ' || (x ->> 'name') || ' where golfers already are (e.g. on game day) with one line on what it does; check with a few golfers whether they want it.',
          'expected_benefit', 'Golfers who would value it can find it. If they don''t want it, that''s a reason to simplify the app.',
          'acceptance_criteria', jsonb_build_array('An entry point appears in the main flow for eligible golfers only', 'No extra steps for golfers who ignore it'),
          'unintended', case when (x ->> 'category') = 'Bets' then 'Must not push golfers toward betting: describe it plainly, no nudges or streaks.' else 'More clutter on busy screens.' end,
          'affected_users', (x ->> 'eligible')::int, 'sample_size', (x ->> 'eligible')::int, 'severity', 1, 'benefit', 2,
          'confidence', case when (x ->> 'eligible')::int >= 3 * v_min then 'medium' else 'low' end, 'complexity', 'small', 'risk', 'low',
          'observation_period', f4 || ' to ' || w1, 'link', '/analytics/features/' || (x ->> 'key'), 'measurement_period', '4 weeks after release');
      elsif (x ->> 'users')::int >= v_min and (x ->> 'eligible')::int > 0 and (x ->> 'users')::numeric / (x ->> 'eligible')::numeric >= 0.4
            and (x ->> 'repeat_users')::numeric / (x ->> 'users')::numeric < 0.25 and (x ->> 'key') not in ('profile', 'alerts') then
        recs := recs || jsonb_build_object('rule', 'tried_not_kept', 'fingerprint', 'tried_not_kept:' || (x ->> 'key'),
          'title', 'Find out why golfers try ' || (x ->> 'name') || ' once and stop', 'area', x ->> 'category', 'category', 'workflow_simplification',
          'problem', (x ->> 'users') || ' golfers used ' || (x ->> 'name') || ' in the last 4 weeks but only ' || (x ->> 'repeat_users') || ' used it again on another day.',
          'evidence', jsonb_build_object('users', x -> 'users', 'repeat', x -> 'repeat_users', 'eligible', x -> 'eligible'), 'success_metric', 'repeat_usage',
          'guardrail_metrics', jsonb_build_array('error_rate'), 'baseline', jsonb_build_object('value', round(100.0 * (x ->> 'repeat_users')::numeric / (x ->> 'users')::numeric, 1), 'unit', '%'),
          'proposed_change', 'Review the screen with two or three golfers, remove steps that aren''t needed, and fix anything confusing.',
          'acceptance_criteria', jsonb_build_array('Fewer taps to complete the main task', 'Nothing a golfer relies on is removed'),
          'affected_users', (x ->> 'users')::int, 'sample_size', (x ->> 'users')::int, 'severity', 2, 'benefit', 2, 'confidence', 'medium',
          'complexity', 'medium', 'risk', 'low', 'observation_period', f4 || ' to ' || w1, 'link', '/analytics/features/' || (x ->> 'key'), 'measurement_period', '4 weeks after release');
      end if;
    end loop;
    end if;
    -- bet offers nobody answers: a clarity problem, never a push for more betting
    if coalesce((fun4 -> 'bets' -> 'steps' -> 0 ->> 'n')::int, 0) >= v_min and (fun4 -> 'bets' ->> 'expired')::numeric / (fun4 -> 'bets' -> 'steps' -> 0 ->> 'n')::numeric >= 0.2 then
      recs := recs || jsonb_build_object('rule', 'unanswered_bets', 'fingerprint', 'unanswered_bets', 'title', 'Make pending bet offers clear to the golfer they''re for',
        'area', 'Bets', 'category', 'user_experience',
        'problem', (fun4 -> 'bets' ->> 'expired') || ' of ' || (fun4 -> 'bets' -> 'steps' -> 0 ->> 'n') || ' bet offers in the last 4 weeks were never answered before the game ended.',
        'evidence', fun4 -> 'bets', 'success_metric', null, 'guardrail_metrics', jsonb_build_array('error_rate'),
        'proposed_change', 'Show an offer waiting for you clearly on game day, with Accept and Decline equally easy, and let offers lapse cleanly when the game starts.',
        'expected_benefit', 'Golfers knowingly accept or decline, instead of offers silently lapsing.',
        'acceptance_criteria', jsonb_build_array('Pending offers are visible to the recipient', 'Decline is as easy as accept', 'No reminders that pressure golfers to bet'),
        'unintended', 'Must not increase pressure to bet; success is fewer unanswered offers, not more bets.',
        'sensitive_areas', jsonb_build_array('money'), 'affected_users', (fun4 -> 'bets' -> 'steps' -> 0 ->> 'n')::int, 'sample_size', (fun4 -> 'bets' -> 'steps' -> 0 ->> 'n')::int,
        'severity', 1, 'benefit', 2, 'confidence', 'medium', 'complexity', 'small', 'risk', 'medium', 'observation_period', f4 || ' to ' || w1,
        'link', '/analytics/journeys', 'measurement_period', '4 game weeks after release');
    end if;
    -- new golfers who never play
    if coalesce((fun4 -> 'activation' -> 'steps' -> 0 ->> 'n')::int, 0) >= v_min
       and (fun4 -> 'activation' -> 'steps' -> 2 ->> 'n')::numeric / (fun4 -> 'activation' -> 'steps' -> 0 ->> 'n')::numeric < 0.5 then
      recs := recs || jsonb_build_object('rule', 'activation', 'fingerprint', 'activation', 'title', 'Help new golfers get to their first game', 'area', 'Onboarding', 'category', 'user_onboarding',
        'problem', 'Of ' || (fun4 -> 'activation' -> 'steps' -> 0 ->> 'n') || ' accounts created in the last 4 weeks, ' || (fun4 -> 'activation' -> 'steps' -> 2 ->> 'n') || ' have completed a game.',
        'evidence', fun4 -> 'activation', 'success_metric', 'first_game_activation', 'guardrail_metrics', jsonb_build_array('error_rate'),
        'proposed_change', 'After sign-up, show the next game with one "I''m in" button and what to expect on game day.',
        'acceptance_criteria', jsonb_build_array('A new golfer sees the next game on their first screen', 'Signing up takes one tap'),
        'unintended', 'Some new accounts join only to look; activation is judged over 28 days and off-season weeks are excluded.',
        'affected_users', (fun4 -> 'activation' -> 'steps' -> 0 ->> 'n')::int, 'sample_size', (fun4 -> 'activation' -> 'steps' -> 0 ->> 'n')::int,
        'severity', 2, 'benefit', 3, 'confidence', 'medium', 'complexity', 'small', 'risk', 'low', 'observation_period', f4 || ' to ' || w1,
        'link', '/analytics/journeys', 'measurement_period', '28 days after release');
    end if;
  end if;

  d := d || jsonb_build_object('candidates', (select coalesce(jsonb_agg(c ->> 'fingerprint'), '[]') from jsonb_array_elements(recs) c));
  update analytics.pi_reports set status = 'ready', quality = v_quality, data = d, generated_at = now(),
    ai_status = case when coalesce((s ->> 'ai_enabled')::boolean, true) then 'pending' else 'skipped' end where id = v_rep.id;
  for x in select * from jsonb_array_elements(recs) loop
    v_id := analytics.pi_add_recommendation(x, 'rules', v_rep.id);
  end loop;
  perform analytics.pi_evaluate_due();
  update analytics.pi_runs set finished_at = clock_timestamp(), ok = true, detail = v_quality || ', ' || jsonb_array_length(recs) || ' candidate(s)' where id = v_run;
  perform set_config('analytics.internal', 'off', true);
  return jsonb_build_object('week', p_week, 'status', 'ready', 'quality', v_quality);
exception when others then
  perform set_config('analytics.internal', 'off', true);
  update analytics.pi_reports set status = 'failed', error = left(sqlerrm, 300) where week_start = p_week;
  update analytics.pi_runs set finished_at = clock_timestamp(), ok = false, detail = left(sqlerrm, 300) where id = v_run;
  return jsonb_build_object('week', p_week, 'status', 'failed', 'error', sqlerrm);
end $$;
