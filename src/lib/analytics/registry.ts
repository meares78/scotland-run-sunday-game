/**
 * The app's analytics vocabulary. Every event the app sends is listed here with its properties, and the database
 * keeps the same list (analytics.event_registry) and refuses anything else. Business outcomes (sign-ups, saved
 * scores, signed cards, bets, results) are NOT sent from the app: the database records them when they really happen.
 * Adding an event: add it here, add it to analytics.event_registry in a migration, and update ANALYTICS.md.
 */
export type ClientEvents = {
  session_started: { entry: string };
  screen_viewed: Record<string, never>;
  screen_engagement: { active_ms: number };
  feature_used: { feature: string; action: string };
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
};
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
  [/^\/more$/, "more"],
  [/^\/admin$/, "admin"],
  [/^\/admin\/club$/, "admin_club"],
  [/^\/admin\/members$/, "admin_members"],
  [/^\/admin\/courses$/, "admin_courses"],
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

export function screenNameFor(pathname: string): string {
  const p = pathname.replace(/\/+$/, "") || "/";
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
