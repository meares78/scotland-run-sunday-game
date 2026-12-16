/**
 * Member Game's game context for the adaptive homepage (pure, so every situation can be tested).
 *
 * Everything here comes from authoritative records (registrations, groups, scorekeeper and organizer assignments,
 * cards, game state), never from predictions. Permissions come from club roles and those records, never behavior.
 * Times are the club's own: "today" and "tee time soon" use the club's time zone.
 */
import type { Assessment } from "@/platform/adaptive/types";

export interface HomeFacts {
  timeZone: string;
  isAdmin: boolean;
  profileIncomplete: boolean;
  betOffersWaiting: number;
  cardsToSign: number;
  /** Real (not test) games that are underway for this golfer. */
  activeGames: { id: string; game_date: string }[];
  testGame: { id: string; mine: boolean } | null;
  /** The next game in the selected day, as the homepage shows it. */
  nextGame: { id: string; game_date: string; registrationOpen: boolean; closesAt: string; registered: boolean } | null;
  /** The golfer's published group in a game today or later. */
  myGroup: { gameId: string; game_date: string; name: string; teeTime: string | null; startHole: number } | null;
  /** Groups this golfer is the active scorekeeper for, in games being played. */
  keeping: { gameId: string; groupId: string; name: string; game_date: string; allSubmitted: boolean }[];
  /** Games this golfer organizes that aren't final. */
  organizing: { gameId: string; game_date: string; state: string; groupsPublished: boolean }[];
  /** Most recent finalized game at the club, and the last one this golfer played in. */
  latestResultsDate: string | null;
  myLastPlayedDate: string | null;
  registeredUpcoming: number;
}

export interface HomeContext {
  contexts: Set<string>;
  permissions: Set<string>;
  assessments: Record<string, Assessment>;
  /** What the new cards need to render. */
  keeperGroup: HomeFacts["keeping"][number] | null;
  duty: { gameId: string; game_date: string; job: "publish_groups" | "finalize" } | null;
}

export interface ContextSettings { closing_soon_hours: number; tee_time_soon_minutes: number; recent_result_days: number }
export const DEFAULT_CONTEXT_SETTINGS: ContextSettings = { closing_soon_hours: 24, tee_time_soon_minutes: 120, recent_result_days: 3 };

/** The club's local date (YYYY-MM-DD) and minutes since midnight. */
export function clubClock(now: Date, timeZone: string): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(now).reduce<Record<string, string>>((m, p) => { m[p.type] = p.value; return m; }, {});
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
}
const teeMinutes = (t: string | null) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null);

export function homeContext(f: HomeFacts, now: Date, s: ContextSettings = DEFAULT_CONTEXT_SETTINGS): HomeContext {
  const { date: today, minutes } = clubClock(now, f.timeZone);
  const c = new Set<string>();
  const perms = new Set<string>(["member"]);
  if (f.isAdmin) { perms.add("admin"); perms.add("organizer"); }
  if (f.organizing.length) perms.add("organizer");

  if (f.profileIncomplete) c.add("profile_incomplete");
  if (f.betOffersWaiting > 0) c.add("bet_offer_waiting");
  if (f.cardsToSign > 0) c.add("card_to_sign");

  const keeperGroup = f.keeping.find((k) => !k.allSubmitted && k.game_date <= today) ?? null;
  if (keeperGroup) { c.add("assigned_scorekeeper"); perms.add("scorekeeper"); }

  const finalizing = f.organizing.find((o) => o.state === "scoring_complete" || o.state === "pending_finalization");
  const unpublishedToday = f.organizing.find((o) => o.game_date === today && !o.groupsPublished && o.state !== "registration_open");
  const duty = finalizing ? { gameId: finalizing.gameId, game_date: finalizing.game_date, job: "finalize" as const }
    : unpublishedToday ? { gameId: unpublishedToday.gameId, game_date: unpublishedToday.game_date, job: "publish_groups" as const } : null;
  if (duty) c.add("organizer_responsibility");

  if (f.activeGames.length) c.add("active_round");
  if (f.testGame && (f.testGame.mine || f.isAdmin)) c.add("test_game");
  if (f.myGroup) c.add("groups_published");

  const gameDay = f.activeGames.some((g) => g.game_date === today) || f.nextGame?.game_date === today || f.myGroup?.game_date === today;
  if (gameDay) c.add("game_day");
  if (!f.nextGame) c.add("no_upcoming_game");
  const closingSoon = Boolean(f.nextGame?.registrationOpen && !f.nextGame.registered
    && Date.parse(f.nextGame.closesAt) - now.getTime() <= s.closing_soon_hours * 3600_000);
  if (f.nextGame?.registrationOpen) c.add(closingSoon ? "registration_closing_soon" : "registration_open");
  if (f.nextGame?.registered || f.registeredUpcoming > 0) c.add("registered");
  const tee = teeMinutes(f.myGroup?.teeTime ?? null);
  const teeSoon = f.myGroup?.game_date === today && tee != null && tee - minutes <= s.tee_time_soon_minutes && tee - minutes >= -30;
  if (teeSoon) c.add("tee_time_soon");
  const resultsRecent = f.latestResultsDate != null && daysBetween(f.latestResultsDate, today) <= s.recent_result_days;
  if (resultsRecent) c.add("results_available");
  const playedRecently = f.myLastPlayedDate != null && daysBetween(f.myLastPlayedDate, today) <= s.recent_result_days;
  if (playedRecently) c.add("completed_round");

  const day = gameDay ? 1 : 0;
  const organizesSoon = f.organizing.some((o) => daysBetween(today, o.game_date) <= 2);
  const a: Record<string, Assessment> = {
    game_day_live: { factors: { context: 1, daytime: day }, reasons: ["round_underway"] },
    test_game: { factors: { context: 0.4 }, reasons: ["test_game"] },
    alerts_prompt: { factors: { context: 0.3 }, reasons: ["alerts"] },
    next_game: f.nextGame && !f.nextGame.registered && f.nextGame.registrationOpen
      ? { factors: { context: closingSoon ? 1 : 0.8, daytime: day }, reasons: [closingSoon ? "closing_soon" : "open_for_signup"] }
      : f.nextGame?.registered ? { factors: { context: 0.6, daytime: day }, reasons: ["youre_playing"] }
      : { factors: { context: 0.2 }, reasons: ["next_game"] },
    my_tee_time: { factors: { context: teeSoon ? 1 : gameDay ? 0.9 : 0.7, daytime: day }, reasons: [teeSoon ? "tee_time_soon" : gameDay ? "playing_today" : "groups_out"] },
    manage_game: f.organizing.length
      ? { factors: { role: 1, context: organizesSoon ? 0.8 : 0.4 }, reasons: ["you_organize"] }
      : { factors: { role: 0.5 }, reasons: ["you_admin"] },
    my_upcoming: { factors: { context: f.registeredUpcoming > 0 ? 0.3 : 0.1 }, reasons: [f.registeredUpcoming > 0 ? "signed_up" : "default_order"] },
    bets_tile: { factors: {}, reasons: ["pinned"] },
    season_standings: { factors: { context: resultsRecent ? 0.5 : 0.1 }, reasons: [resultsRecent ? "new_results" : "default_order"] },
    my_stats: { factors: { context: playedRecently ? 0.6 : 0.15 }, reasons: [playedRecently ? "your_round" : "default_order"] },
  };
  return { contexts: c, permissions: perms, assessments: a, keeperGroup, duty };
}

/** Member Game's words for its reasons ("Why is this here?"). */
export const REASON_TEXTS: Record<string, string> = {
  round_underway: "Your game is underway.",
  test_game: "There's a practice game you can try.",
  alerts: "Alerts tell you when groups are out and when it's time to sign.",
  closing_soon: "Sign-ups close soon and you're not in yet.",
  open_for_signup: "Sign-ups are open.",
  youre_playing: "You're signed up for this game.",
  next_game: "Your club's next game.",
  tee_time_soon: "Your tee time is coming up.",
  playing_today: "You're playing today.",
  groups_out: "Groups are out for your next game.",
  you_organize: "You're organizing a game.",
  you_admin: "You're a club admin.",
  signed_up: "Games you're signed up for.",
  new_results: "New results are in.",
  your_round: "You played recently.",
};

/** The task a tap on each card starts (its completion is a database outcome, never the tap). */
export const CARD_TASKS: Record<string, string> = {
  complete_profile: "complete_profile", bet_offer: "answer_bet", sign_card: "sign_card", enter_scores: "enter_scores",
  next_game: "register",
};
