import { hostOf, isApex } from "@/lib/hosts";
import type { Entry } from "./entry";
import type { FallbackReason, Task } from "./personalization";
/**
 * The app's analytics vocabulary. Every event the app sends is listed here with its properties, and the database
 * keeps the same list (analytics.event_registry) and refuses anything else. Business outcomes (sign-ups, saved
 * scores, signed cards, bets, results) are NOT sent from the app: the database records them when they really happen.
 * Adding an event: add it here, add it to analytics.event_registry in a migration, and update ANALYTICS.md.
 */
export type ClientEvents = {
  session_started: { entry: string };
  /** `entry`: how the golfer reached the screen (see entry.ts). */
  screen_viewed: { entry?: Entry };
  screen_engagement: { active_ms: number };
  /** `entry`: how the golfer reached the screen the feature was used on. */
  feature_used: { feature: string; action: string; entry?: Entry };
  login_succeeded: Record<string, never>;
  login_failed: { reason: "invalid_credentials" | "unconfirmed" | "other" };
  application_loaded: { load_ms: number; ttfb_ms?: number };
  slow_screen_load: { load_ms: number };
  application_error: { kind: "error" | "promise" | "render"; message: string };
  api_request_failed: { action: string };
  offline_mode_entered: Record<string, never>;
  offline_mode_exited: { offline_ms: number };
  offline_sync_completed: { queued: number };
  repeated_interaction_detected: { target: string };
  score_save_timed: { latency_ms: number; holes: number };
  /** A visit that arrived from another site or a tagged link (see attribution.ts). No full URLs, only hosts and tags. */
  visit_attributed: { landing: string; referrer_host?: string; utm_source?: string; utm_medium?: string; utm_campaign?: string };
  // Personalization (see lib/analytics/personalization.ts). decision_id joins decision, exposure and outcome.
  personalization_decision_applied: { decision_id: string; surface: string; config_version?: string };
  personalization_fallback_used: { reason: FallbackReason; surface: string };
  personalization_component_impression: { decision_id: string; component: string; position: number; reason?: string; score?: number };
  personalization_component_clicked: { decision_id: string; component: string; position: number };
  personalization_recommendation_accepted: { decision_id: string; component: string; position?: number };
  personalization_task_started: { task: Task; decision_id?: string; component?: string };
  personalization_experiment_exposure: { surface: string; decision_id?: string };
};

/** Every client event, at runtime. The check below fails to compile if one is missing; a unit test compares it with the database's list. */
export const CLIENT_EVENT_NAMES = [
  "session_started", "screen_viewed", "screen_engagement", "feature_used", "login_succeeded", "login_failed",
  "application_loaded", "slow_screen_load", "application_error", "api_request_failed", "offline_mode_entered",
  "offline_mode_exited", "offline_sync_completed", "repeated_interaction_detected", "score_save_timed", "visit_attributed",
  "personalization_decision_applied", "personalization_fallback_used", "personalization_component_impression",
  "personalization_component_clicked", "personalization_recommendation_accepted", "personalization_task_started",
  "personalization_experiment_exposure",
] as const satisfies readonly (keyof ClientEvents)[];
type MissingClientEvent = Exclude<keyof ClientEvents, (typeof CLIENT_EVENT_NAMES)[number]>;
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const allClientEventsListed: [MissingClientEvent] extends [never] ? true : MissingClientEvent = true;
export type ClientEventName = keyof ClientEvents;

/** Screens, by route. Ids in the path are dropped: /games/abc/score/xyz is "score_entry". */
const SCREENS: [RegExp, string][] = [
  [/^\/$/, "home"],
  [/^\/my-game$/, "my_game"],
  [/^\/live$/, "live"],
  [/^\/season$/, "season"],
  [/^\/games$/, "games"],
  [/^\/games\/[^/]+$/, "game"],
  [/^\/games\/[^/]+\/card$/, "game_card"],
  [/^\/games\/[^/]+\/results$/, "game_results"],
  [/^\/games\/[^/]+\/manage$/, "game_manage"],
  [/^\/games\/[^/]+\/score\/[^/]+$/, "score_entry"],
  [/^\/bets$/, "bets"],
  [/^\/bets\/new$/, "bet_new"],
  [/^\/bets\/new-team$/, "bet_new_team"],
  [/^\/bets\/golfer\/[^/]+$/, "bets_golfer"],
  [/^\/bets\/[^/]+$/, "bet"],
  [/^\/exchange$/, "exchange"],
  [/^\/exchange\/new$/, "exchange_new"],
  [/^\/exchange\/offer\/[^/]+$/, "exchange_offer"],
  [/^\/exchange\/match\/[^/]+$/, "exchange_match"],
  [/^\/organize$/, "organize"],
  [/^\/notifications$/, "notifications"],
  [/^\/profile$/, "profile"],
  [/^\/customize$/, "home_customize"],
  [/^\/more$/, "more"],
  [/^\/admin$/, "admin"],
  [/^\/admin\/club$/, "admin_club"],
  [/^\/admin\/members$/, "admin_members"],
  [/^\/admin\/courses$/, "admin_courses"],
  [/^\/admin\/schedule$/, "admin_schedule"],
  [/^\/admin\/courses\/[^/]+$/, "admin_course"],
  [/^\/admin\/golfers\/[^/]+$/, "admin_golfer"],
  [/^\/admin\/exchange$/, "admin_exchange"],
  [/^\/platform$/, "platform"],
  [/^\/analytics(\/.*)?$/, "analytics"],
  [/^\/login$/, "login"],
  [/^\/forgot-password$/, "forgot_password"],
  [/^\/auth\/update-password$/, "update_password"],
  [/^\/welcome$/, "welcome"],
  [/^\/pricing$/, "pricing"],
];

/**
 * The screen a path shows. Pass the hostname where it matters: on membersgame.com "/" is the product homepage
 * ("welcome", served from /welcome), not a member's home screen.
 */
export function screenNameFor(pathname: string, host?: string): string {
  const p = pathname.replace(/\/+$/, "") || "/";
  if (p === "/" && host && isApex(hostOf(host))) return "welcome";
  for (const [re, name] of SCREENS) if (re.test(p)) return name;
  return "other";
}

/** Group an error message so the same bug counts once: digits, ids and quoted text become placeholders. */
export function groupMessage(message: string): string {
  return message
    .replace(/https?:\/\/\S+/g, "<url>")
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, "<id>")
    .replace(/"[^"]*"|'[^']*'/g, "<text>")
    .replace(/\d+/g, "<n>")
    .replace(/\S+@\S+/g, "<email>")
    .slice(0, 160);
}

/** Category of a sign-in failure, never the message itself. */
export function loginFailureReason(message: string): ClientEvents["login_failed"]["reason"] {
  if (/invalid|credentials|password/i.test(message)) return "invalid_credentials";
  if (/confirm/i.test(message)) return "unconfirmed";
  return "other";
}
