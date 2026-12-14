-- Product Intelligence: weeks, the weekly job, rules, de-duplication, decisions, tasks, release binding, impact checks.
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','owner@x.test','{"first_name":"Olive","last_name":"Owner","club":"scotland-run"}'),
 ('00000000-0000-0000-0000-0000000000a2','admin@x.test','{"first_name":"Ada","last_name":"Admin","club":"scotland-run"}');
insert into public.platform_owners (user_id) values ('00000000-0000-0000-0000-0000000000a1');
update public.club_members set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a2';
create temp table ids (k text primary key, v text);
grant all on ids to authenticated, anon;
create function pg_temp.as_user(u text) returns void language sql as $$ select set_config('request.jwt.claims', case when u is null then '{}' else json_build_object('sub', u)::text end, true); $$;
create function pg_temp.expect_fail(sql text, label text) returns void language plpgsql as $$
begin begin execute sql; exception when others then raise notice 'PASS (blocked): % [%]', label, sqlerrm; return; end; raise exception 'FAIL: % was allowed', label; end $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;

-- ---------- weeks: Monday 00:00 to next Monday 00:00 in New York, through daylight saving
select pg_temp.check(analytics.pi_last_week('2027-03-15 10:30:00+00') = '2027-03-08', 'Monday 6:30 EDT reports the week of Mar 8');
select pg_temp.check(analytics.pi_last_week('2027-03-15 03:30:00+00') = '2027-03-01', 'Sunday 11:30 PM New York is still the week before');
select pg_temp.check(analytics.pi_last_week('2026-11-02 11:30:00+00') = '2026-10-26', 'first Monday after clocks go back');
select pg_temp.check(analytics.pi_holidays('2026-11-23', '2026-11-29') = '{Thanksgiving}', 'holiday weeks are labelled');

-- ---------- the weekly job: key required, one report per week
select pg_temp.expect_fail($q$select public.pi_cron('mgc_wrong')$q$, 'weekly job without the key');
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
insert into ids select 'cron', public.pi_set_cron_key();
reset role;
select pg_temp.check(not exists (select 1 from analytics.settings where pi_cron_key_hash like 'mgc_%'), 'cron key stored only as a hash');
-- make the tracking look broken: three golfers with no account_created event
insert into auth.users (id, email, raw_user_meta_data) select gen_random_uuid(), 'g' || i || '@x.test', '{"first_name":"G","last_name":"G","club":"scotland-run"}' from generate_series(1, 3) i;
delete from analytics.events where event_name = 'account_created' and event_id in (select event_id from analytics.events where event_name = 'account_created' order by received_ts desc limit 3);
insert into ids select 'week', analytics.pi_last_week()::text;
select public.pi_cron((select v from ids where k = 'cron')) as first_run;
select pg_temp.check((select status from analytics.pi_reports where week_start = (select v::date from ids where k = 'week')) = 'ready', 'report built for the last complete week');
select pg_temp.check((public.pi_cron((select v from ids where k = 'cron')) ->> 'status') in ('nothing to do', 'too early'), 'a second run the same week does nothing');
select pg_temp.check((select count(*) from analytics.pi_reports) = 1, 'one report per week');
select pg_temp.check((select quality from analytics.pi_reports) = 'unreliable', 'records-vs-events mismatch makes the week unreliable');
select pg_temp.check((select count(*) from analytics.recommendations where category <> 'data_quality') = 0
   and (select count(*) from analytics.recommendations where category = 'data_quality') = 1, 'unreliable week: only a measurement fix is recommended');
select pg_temp.check((select data -> 'scorecard' -> 'current' ? 'golfers_completing' from analytics.pi_reports), 'scorecard uses the shared KPI definitions');
select public.pi_rebuild((select v::date from ids where k = 'week'));
reset role;

-- ---------- de-duplication and priority
create temp table c as select jsonb_build_object('fingerprint', 'stalled_games', 'title', 'Remind organizers', 'category', 'organizer_efficiency', 'affected_users', 20,
  'severity', 3, 'benefit', 3, 'confidence', 'medium', 'complexity', 'small', 'risk', 'low', 'success_metric', 'completion_rate',
  'acceptance_criteria', '["Prompt shows"]'::jsonb, 'guardrail_metrics', '["error_rate"]'::jsonb) p;
insert into ids select 'r1', analytics.pi_add_recommendation((select p from c), 'rules', null);
select pg_temp.check(analytics.pi_add_recommendation((select p from c), 'rules', null) is null, 'the same open problem is not recommended twice');
select pg_temp.check((select count(*) from analytics.recommendations where fingerprint = 'data_quality' or category = 'data_quality') = 1, 'rebuilding the week did not duplicate its recommendation');
select pg_temp.check((select priority_score between 1 and 100 and priority_reasoning like 'Affects about 20 people%' and code like 'PI-%' from analytics.recommendations where id = (select v::uuid from ids where k = 'r1')), 'priority score with its reasoning and an id');

-- ---------- owner decisions
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
select pg_temp.expect_fail($q$select public.pi_overview()$q$, 'club admin opens Product Intelligence');
select pg_temp.expect_fail($q$select public.pi_decide((select v::uuid from ids where k = 'r1'), 'x', 'approve')$q$, 'club admin approves');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_fail($q$select public.pi_decide((select v::uuid from ids where k = 'r1'), 'stale', 'approve')$q$, 'approval of a version you did not see');
reset role;
insert into ids select 'h1', scope_hash from analytics.recommendations where id = (select v::uuid from ids where k = 'r1');
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.pi_decide((select v::uuid from ids where k = 'r1'), (select v from ids where k = 'h1'), 'ask', 'Would a reminder email work instead?');
reset role;
select pg_temp.check((select status from analytics.recommendations where id = (select v::uuid from ids where k = 'r1')) = 'info_requested', 'question recorded');
-- the analysis agent answers through its own key
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
insert into ids select 'ak', public.analytics_create_token('analysis', '{reports:write}');
insert into ids select 'dk', public.analytics_create_token('developer', '{dev:tasks}');
select pg_temp.expect_fail($q$select public.analytics_create_token('both', '{reports:write,dev:tasks}')$q$, 'one key for analysis and development');
set local role anon;
select pg_temp.as_user(null);
select public.pi_agent((select v from ids where k = 'ak'), 'pi_answer', jsonb_build_object('id', (select v from ids where k = 'r1'), 'answer', 'Email is easy to miss on the course.'));
select pg_temp.expect_fail($q$select public.pi_agent((select v from ids where k = 'dk'), 'pi_answer', '{}')$q$, 'development key answering');
select pg_temp.expect_fail($q$select public.pi_agent((select v from ids where k = 'ak'), 'dev_tasks')$q$, 'analysis key reading development tasks');
select pg_temp.expect_fail($q$select public.pi_decide((select v::uuid from ids where k = 'r1'), (select v from ids where k = 'h1'), 'approve')$q$, 'an agent approving');
reset role;
select pg_temp.check((select status from analytics.recommendations where id = (select v::uuid from ids where k = 'r1')) = 'proposed', 'answered: back for decision');

-- modify keeps the original and makes a new version
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
insert into ids select 'r2', public.pi_decide((select v::uuid from ids where k = 'r1'), (select v from ids where k = 'h1'), 'modify', 'Also offer Cancel this game') ->> 'revision';
reset role;
select pg_temp.check((select status from analytics.recommendations where id = (select v::uuid from ids where k = 'r1')) = 'superseded'
  and (select parent_id::text = (select v from ids where k = 'r1') and version = 2 and status = 'proposed' from analytics.recommendations where id = (select v::uuid from ids where k = 'r2')), 'modify: original kept, version 2 proposed');
insert into ids select 'h2', scope_hash from analytics.recommendations where id = (select v::uuid from ids where k = 'r2');
select pg_temp.check((select v from ids where k = 'h2') <> (select v from ids where k = 'h1'), 'new version has a new scope');
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.pi_decide((select v::uuid from ids where k = 'r2'), (select v from ids where k = 'h2'), 'approve', 'Go');
select pg_temp.expect_fail($q$select public.pi_decide((select v::uuid from ids where k = 'r2'), (select v from ids where k = 'h2'), 'approve')$q$, 'approving twice');
reset role;
select pg_temp.check((select count(*) from analytics.pi_tasks) = 1 and (select scope ->> 'owner_instructions' from analytics.pi_tasks) = 'Also offer Cancel this game', 'one task with the approved scope frozen');

-- ---------- development agent: claim, build, ready; release bound to the commit
set local role anon;
select pg_temp.as_user(null);
insert into ids select 'task', (x ->> 'id') from jsonb_array_elements(public.pi_agent((select v from ids where k = 'dk'), 'dev_tasks')) x;
select pg_temp.check((public.pi_agent((select v from ids where k = 'dk'), 'dev_claim', jsonb_build_object('id', (select v from ids where k = 'task'))) ->> 'branch') like 'pi/pi-%', 'claimed, with a branch named for the recommendation');
select pg_temp.check((public.pi_agent((select v from ids where k = 'dk'), 'dev_claim', jsonb_build_object('id', (select v from ids where k = 'task'))) ->> 'ok') = 'false', 'a second worker can''t claim the same task');
select public.pi_agent((select v from ids where k = 'dk'), 'dev_update', jsonb_build_object('id', (select v from ids where k = 'task'), 'status', 'ready', 'commit_sha', 'abc1234',
  'branch', 'pi/pi-2026-001.v2', 'summary', 'Prompt added', 'test_results', '{"unit":"212 passed"}'::jsonb));
select pg_temp.check(not (public.pi_agent((select v from ids where k = 'dk'), 'dev_release_check', jsonb_build_object('id', (select v from ids where k = 'task'), 'commit_sha', 'abc1234')) ->> 'approved')::boolean, 'not released without the owner');
reset role;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_fail($q$select public.pi_release_decide((select v::uuid from ids where k = 'task'), 'def5678', 'approve')$q$, 'approving a commit you did not review');
select public.pi_release_decide((select v::uuid from ids where k = 'task'), 'abc1234', 'approve');
set local role anon;
select pg_temp.as_user(null);
select pg_temp.check((public.pi_agent((select v from ids where k = 'dk'), 'dev_release_check', jsonb_build_object('id', (select v from ids where k = 'task'), 'commit_sha', 'abc1234')) ->> 'approved')::boolean, 'approved commit may be released');
select pg_temp.check(not (public.pi_agent((select v from ids where k = 'dk'), 'dev_release_check', jsonb_build_object('id', (select v from ids where k = 'task'), 'commit_sha', 'zzz9999')) ->> 'approved')::boolean, 'a later commit needs a new approval');
select pg_temp.expect_fail($q$select public.pi_agent((select v from ids where k = 'dk'), 'dev_released', jsonb_build_object('id', (select v from ids where k = 'task'), 'commit_sha', 'zzz9999'))$q$, 'releasing an unapproved commit');
select public.pi_agent((select v from ids where k = 'dk'), 'dev_released', jsonb_build_object('id', (select v from ids where k = 'task'), 'commit_sha', 'abc1234'));
reset role;
select pg_temp.check((select status from analytics.recommendations where id = (select v::uuid from ids where k = 'r2')) = 'measuring'
  and (select count(*) from analytics.pi_evaluations) = 3 and exists (select 1 from analytics.releases where name like 'PI-%'), 'released: measuring, checks at 7/14/30 days, release annotated');

-- ---------- impact check with too little data extends the window instead of guessing
update analytics.pi_evaluations set due_on = current_date where checkpoint_days = 7;
select analytics.pi_evaluate_due();
select pg_temp.check((select verdict from analytics.pi_evaluations where checkpoint_days = 7) = 'additional_data' and exists (select 1 from analytics.pi_evaluations where checkpoint_days = 21), 'small sample: more data needed, window extended');
select pg_temp.check((select result ->> 'note' like '%Not proof of cause%' from analytics.pi_evaluations where checkpoint_days = 7), 'no causal claim');

-- ---------- rejected ideas don't come back without new evidence
update analytics.recommendations set status = 'rejected', decided_at = now(), affected_users = 20 where fingerprint = 'data_quality' or category = 'data_quality';
select pg_temp.check(analytics.pi_add_recommendation(jsonb_build_object('fingerprint', (select fingerprint from analytics.recommendations where category = 'data_quality'), 'title', 'x', 'affected_users', 22), 'rules', null) is null, 'rejected idea not raised again on similar evidence');
select pg_temp.check(analytics.pi_add_recommendation(jsonb_build_object('fingerprint', (select fingerprint from analytics.recommendations where category = 'data_quality'), 'title', 'x', 'affected_users', 60), 'rules', null) is not null, 'raised again when the evidence is much larger');

-- ---------- agent proposals are capped and de-duplicated
set local role anon;
select pg_temp.as_user(null);
select pg_temp.check((public.pi_agent((select v from ids where k = 'ak'), 'pi_propose', '{"fingerprint":"stalled_games","title":"dup"}') ->> 'ok') = 'false', 'agent can''t re-propose an open problem');
reset role;

-- ---------- feature rules need a fair look; numbers never repeat
select pg_temp.check(not exists (select 1 from analytics.recommendations where rule in ('discoverability', 'tried_not_kept')),
  'no feature recommendations without 4 weeks of app tracking and 3 completed games');
delete from analytics.recommendations where code = (select min(code) from analytics.recommendations where status = 'proposed' and code ~ '^PI-[0-9]+-[0-9]+$'
  and not exists (select 1 from analytics.pi_tasks t where t.recommendation_id = recommendations.id) and not exists (select 1 from analytics.pi_evaluations e where e.recommendation_id = recommendations.id)
  and not exists (select 1 from analytics.recommendations c where c.parent_id = recommendations.id));
insert into ids select 'newrec', analytics.pi_add_recommendation(jsonb_build_object('fingerprint', 'numbering-check', 'title', 'n'), 'rules', null)::text;
select pg_temp.check((select count(*) = 1 from analytics.recommendations where code = (select code from analytics.recommendations where id = (select v from ids where k = 'newrec')::uuid)),
  'a new recommendation never reuses a number');

-- ---------- hours to final (PI-2026-002): start of play to results official, never negative
create temp table htf as select g.id as game, g.game_date, c.time_zone as tz from public.games g join public.clubs c on c.id = g.club_id
  where not g.is_demo and not c.is_demo order by g.game_date limit 1;
select pg_temp.check(analytics.game_play_started_at((select game from htf)) is null, 'no score and no tee time: start of play unknown');
select pg_temp.check(analytics.hours_to_final(null, now()) is null, 'unknown start: hours to final not available (null, not negative)');
insert into public.participants (game_id, user_id) select game, u from htf, unnest(array['00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a2']::uuid[]) u;
insert into public.groups (game_id, name, published, tee_time) select game, 'Group 1', true, '08:00' from htf;
insert into public.groups (game_id, name, published, tee_time) select game, 'Draft group', false, '07:00' from htf;
select pg_temp.check(analytics.game_play_started_at((select game from htf)) = (select (game_date + time '08:00') at time zone tz from htf),
  'no score saved: start = first published tee time, in the club''s time zone (unpublished groups ignored)');
-- finalized the same afternoon: 12:40 PM club time
select pg_temp.check(analytics.hours_to_final(analytics.game_play_started_at((select game from htf)), (select (game_date + time '12:40') at time zone tz from htf)) = 4.67,
  'tee time 8:00, results official 12:40 the same afternoon = 4.67 hours');
select pg_temp.check((select extract(epoch from ((game_date + time '12:40') at time zone tz) - (game_date + 1)::timestamp) / 3600 < 0 from htf),
  '(the old formula, from midnight after the game date, made the same game negative)');
-- the first hole score saved wins over the tee time
insert into public.group_members (group_id, game_id, user_id) select gr.id, gr.game_id, p.user_id from public.groups gr join public.participants p on p.game_id = gr.game_id
  where gr.game_id = (select game from htf) and gr.name = 'Group 1';
insert into public.scorecards (game_id, user_id, group_id) select game_id, user_id, group_id from public.group_members where game_id = (select game from htf);
insert into public.score_mutations (mutation_id, scorecard_id, hole_number, result, created_at)
  select gen_random_uuid(), sc.id, 1, r, (h.game_date + t) at time zone h.tz from htf h join public.scorecards sc on sc.game_id = h.game,
  (values ('conflict', time '08:02'), ('applied', time '08:11'), ('applied', time '09:30')) v(r, t);
select pg_temp.check(analytics.game_play_started_at((select game from htf)) = (select (game_date + time '08:11') at time zone tz from htf),
  'start = first hole score saved (refused saves ignored)');
select pg_temp.check(analytics.hours_to_final((select (game_date + time '13:00') at time zone tz from htf), (select (game_date + time '12:40') at time zone tz from htf)) = 0,
  'a start recorded after the results went official counts as 0, never negative');
select pg_temp.check(exists (select 1 from analytics.metric_definitions where key = 'hours_to_final' and numerator ilike '%first hole score saved%' and numerator ilike '%tee time%'),
  'start of play is written in the metric definitions');

-- ---------- the owner overview
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.check((public.pi_overview() ->> 'next_run_new_york')::timestamp::time = '06:30' and extract(isodow from (public.pi_overview() ->> 'next_run_new_york')::timestamp) = 1, 'next run: Monday 6:30 New York');
reset role;
select 'ALL PRODUCT INTELLIGENCE TESTS PASSED';
rollback;
