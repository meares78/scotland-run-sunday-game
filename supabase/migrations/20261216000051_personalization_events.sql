-- Personalization measurement (Phase 0). Additive: registers the personalization lifecycle events so the existing
-- collector and ingest accept them, and documents the new `entry` property on screen_viewed and feature_used.
-- Nothing emits the new events yet; the adaptive homepage (Phase 1) will. No change to members, games, scores,
-- handicaps, bets, payouts or auth.
--
-- Rules carried over from analytics: no names, emails or amounts in properties; a tap is never a completed task
-- (task completion is a server event, matched to a database outcome); analytics never blocks the app.
-- Every event carries decision_id so decision, exposure and outcome can be joined.
--
-- Rollback: delete from analytics.event_registry where name like 'personalization\_%';
--           (and restore the two descriptions below; nothing else depends on these rows)

update analytics.event_registry
   set description = 'A screen opened by the golfer (not automatic refreshes). Props: entry = how they reached it (home_personalized, home_default, tab_bar, push, direct, in_app).'
 where name = 'screen_viewed';
update analytics.event_registry
   set description = coalesce(description, '') || ' Props: entry = how they reached the screen it was used on.'
 where name = 'feature_used' and description not like '%Props: entry%';

insert into analytics.event_registry (name, category, source, meaningful, organizer, feature_key, required_props, description) values
-- decisions
('personalization_decision_generated', 'personalization', 'server', false, false, null, '{decision_id}',
 'The decision engine chose and ordered components for a golfer. Props: decision_id, surface (e.g. home), context, config_version, components (count), confidence. Also logged in personalization.decisions.'),
('personalization_decision_applied', 'personalization', 'client', false, false, null, '{decision_id}',
 'The screen rendered using a decision. Props: decision_id, surface, config_version.'),
('personalization_fallback_used', 'personalization', 'client', false, false, null, '{reason}',
 'The default order was shown instead of a personalized one. Props: reason (off, club_off, user_off, engine_error, timeout, stale, offline), surface.'),
-- exposure and interaction
('personalization_component_impression', 'personalization', 'client', false, false, null, '{decision_id,component,position}',
 'A component was at least half visible for a second. Once per component per decision. Props: decision_id, component, position, reason, score.'),
('personalization_component_clicked', 'personalization', 'client', false, false, null, '{decision_id,component,position}',
 'A tap on a personalized component. The tap only: the outcome is recorded by the database. Props: decision_id, component, position.'),
('personalization_recommendation_accepted', 'personalization', 'client', false, false, null, '{decision_id,component}',
 'A recommendation or feature-discovery card was acted on. Props: decision_id, component, position.'),
('personalization_recommendation_dismissed', 'personalization', 'server', true, false, null, '{component}',
 'A golfer dismissed a recommendation or discovery card (saved). Props: component, decision_id, until.'),
-- the golfer's own choices (saved by the server)
('personalization_feature_pinned', 'personalization', 'server', true, false, null, '{component,pinned}',
 'A golfer pinned or unpinned a component. Props: component, pinned (true/false), position.'),
('personalization_preference_updated', 'personalization', 'server', true, false, null, '{setting}',
 'A golfer changed a personalization setting or the order of their homepage. Props: setting (order, enabled, ...).'),
('personalization_reset', 'personalization', 'server', true, false, null, '{}',
 'A golfer reset their personalized experience (pins, order, dismissals and learned preferences cleared).'),
('personalization_disabled', 'personalization', 'server', true, false, null, '{}',
 'A golfer turned personalization off. Props: enabled (false when turned off, true when turned back on).'),
-- tasks: a start is a tap; a completion is a matching database outcome, never a tap
('personalization_task_started', 'personalization', 'client', false, false, null, '{task}',
 'A golfer began a tracked task from a personalized surface. Props: task (register, sign_card, enter_scores, ...), decision_id, component. workflow_id identifies the attempt.'),
('personalization_task_completed', 'personalization', 'server', false, false, null, '{task}',
 'A started task finished: the matching database outcome (e.g. game_registration_completed) happened. Props: task, decision_id, seconds, taps. workflow_id matches the start.'),
-- experiments
('personalization_experiment_exposure', 'personalization', 'client', false, false, null, '{}',
 'First time a golfer saw a component under an experiment variant. experiment_id and experiment_variant are set on the event. Props: decision_id, surface.')
on conflict (name) do nothing;
