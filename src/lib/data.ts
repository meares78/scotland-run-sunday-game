export { gameTitle } from "@/lib/format";
import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { todayEastern } from "@/lib/format";
import { dbFail, isExpiredSession } from "@/lib/dbError";
import { getClub } from "@/lib/club";
import { formatSummary } from "@/lib/gameModel";
import { choiceFor, type HoleOption } from "@/lib/courseEdit";
import type { RuleSet } from "@/engine/competition";

export type GameState =
  | "registration_open" | "registration_closed" | "groups_published" | "ready_to_play"
  | "in_progress" | "scoring_complete" | "pending_finalization" | "finalized" | "cancelled";

export interface Profile {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  ghin_number: string | null;
  venmo_handle: string | null;
  handicap_index: number | null;
  preferred_tee_name: string | null;
  notify_email: boolean;
  notify_push: boolean;
  home_series_id: string | null;
  created_at: string;
}

/** A weekly game: Tuesday, Friday, Saturday or Sunday. */
export interface Series { id: string; name: string; short_name: string; day_of_week: number; default_format: GameFormat; sort_order: number }
/** sunday_game = the full Sunday Game flow; day_format = that day's own game (coming later). */
export type GameFormat = "sunday_game" | "day_format";

export interface PersonLite { id: string; first_name: string; last_name: string; email: string; venmo_handle: string | null; is_guest?: boolean; guest_of?: string | null }

export interface GameSummary {
  id: string;
  game_date: string;
  state: GameState;
  registration_closes_at: string;
  min_players: number;
  registered: (PersonLite & { ownGroup: boolean; groupNote: string | null; registeredAt: string })[];
  organizer: PersonLite | null;
  myStatus: "registered" | "withdrawn" | null;
  myOwnGroup: boolean;
  myGroupNote: string | null;
  registrationOpen: boolean;
  groupsPublished: boolean;
  isDemo: boolean;
  seriesId: string;
  seriesShort: string;
  format: GameFormat;
  /** The club format this game is played as (when scored in the app), e.g. "Saturday Stableford". */
  formatKey: string | null;
  formatName: string | null;
  formatSummary: string;
  /** The organizer picked this week's format (otherwise it follows the day's usual one). */
  formatChosen: boolean;
  dayOfWeek: number;
  /** How each changeable hole is set up this week, e.g. "Hole 2 green: Right green". */
  holeSetup: { option: string; choice: string }[];
  /** Scheduled rounds (a trip, a one-off): what to call it (usually the course) and the tee time, "07:40". */
  label: string | null;
  teeTime: string | null;
}

export const getViewer = cache(async () => {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub as string | undefined;
  if (!userId) redirect("/login");
  const club = await getClub();
  const [{ data: profile, error: pe }, { data: membership }] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", userId).single(),
    supabase.from("club_members").select("role, status").eq("club_id", club.id).eq("user_id", userId).maybeSingle(),
  ]);
  if (!profile) redirect(isExpiredSession(pe) ? "/auth/expired" : "/login");
  return {
    supabase, userId, profile: profile as Profile, club,
    isMember: Boolean(membership) && membership?.status !== "suspended",
    isSuspended: membership?.status === "suspended",
    isAdmin: membership?.role === "admin" && membership?.status !== "suspended",
  };
});

const GAME_SELECT = `
  id, game_date, state, registration_closes_at, is_demo, format, format_chosen, series_id, label, tee_time, game_series ( short_name, day_of_week ),
  hole_choices, course_versions ( hole_options ),
  rule_sets ( min_players, name, format_key, config ),
  registrations!registrations_game_id_fkey ( status, user_id, has_own_group, group_note, registered_at, profiles!registrations_user_id_fkey ( id, first_name, last_name, email, venmo_handle, is_guest, guest_of ) ),
  organizer_assignments ( active, profiles!organizer_assignments_user_id_fkey ( id, first_name, last_name, email, venmo_handle ) ),
  groups ( published )
`;

type RawGame = {
  id: string; game_date: string; state: GameState; registration_closes_at: string; is_demo: boolean;
  format: GameFormat; format_chosen: boolean; series_id: string; label: string | null; tee_time: string | null; game_series: { short_name: string; day_of_week: number } | null;
  rule_sets: { min_players: number; name: string; format_key: string; config: Partial<RuleSet> | null } | null;
  registrations: { status: "registered" | "withdrawn"; user_id: string; has_own_group: boolean; group_note: string | null; registered_at: string; profiles: PersonLite | null }[];
  organizer_assignments: { active: boolean; profiles: PersonLite | null }[];
  groups: { published: boolean }[];
  hole_choices: Record<string, string> | null; course_versions: { hole_options: HoleOption[] } | null;
};

function summarize(g: RawGame, userId: string): GameSummary {
  const registered = g.registrations
    .filter((r) => r.status === "registered" && r.profiles)
    .map((r) => ({ ...r.profiles!, ownGroup: r.has_own_group, groupNote: r.group_note, registeredAt: r.registered_at }))
    .sort((a, b) => (a.last_name || a.email).localeCompare(b.last_name || b.email));
  const mine = g.registrations.find((r) => r.user_id === userId);
  return {
    id: g.id,
    game_date: g.game_date,
    state: g.state,
    registration_closes_at: g.registration_closes_at,
    min_players: g.rule_sets?.min_players ?? 8,
    registered,
    organizer: g.organizer_assignments.find((o) => o.active)?.profiles ?? null,
    myStatus: mine?.status ?? null,
    myOwnGroup: mine?.has_own_group ?? false,
    myGroupNote: mine?.group_note ?? null,
    registrationOpen: g.state === "registration_open" && new Date(g.registration_closes_at) > new Date(),
    groupsPublished: g.groups.some((x) => x.published),
    isDemo: g.is_demo,
    seriesId: g.series_id,
    seriesShort: g.game_series?.short_name ?? "Sunday",
    format: g.format,
    formatKey: g.format === "sunday_game" ? g.rule_sets?.format_key ?? null : null,
    formatName: g.format === "sunday_game" ? g.rule_sets?.name ?? null : null,
    formatSummary: g.format === "sunday_game" ? formatSummary(g.rule_sets?.config ?? {}) : "",
    formatChosen: g.format_chosen,
    dayOfWeek: g.game_series?.day_of_week ?? 0,
    holeSetup: (g.course_versions?.hole_options ?? []).map((o) => ({ option: o.name, choice: choiceFor(o, g.hole_choices ?? {}).name })),
    label: g.label, teeTime: g.tee_time ? g.tee_time.slice(0, 5) : null,
  };
}

/** Close games whose date passed with no scores (once per request; idempotent, never blocks the page). */
export const closeUnplayedGames = cache(async () => {
  const { supabase } = await getViewer();
  const { error } = await supabase.rpc("close_unplayed_games");
  if (error && !isExpiredSession(error)) console.error("close_unplayed_games", error.message);
});

export const getSeries = cache(async (): Promise<Series[]> => {
  const { supabase, club } = await getViewer();
  const { data, error } = await supabase.from("game_series").select("id, name, short_name, day_of_week, default_format, sort_order")
    .eq("club_id", club.id).eq("active", true).order("sort_order");
  if (error) dbFail(error);
  return (data ?? []) as Series[];
});

/** Upcoming games for every day (or one series), soonest first. Keeps 8 weeks of games ahead. */
export async function getUpcomingGames(seriesId?: string): Promise<GameSummary[]> {
  const { supabase, userId, club } = await getViewer();
  await closeUnplayedGames();
  const load = () => {
    let q = supabase.from("games").select(GAME_SELECT).eq("club_id", club.id).eq("is_demo", false).gte("game_date", todayEastern(club.timeZone)).neq("state", "cancelled");
    if (seriesId) q = q.eq("series_id", seriesId);
    return q.order("game_date").order("tee_time", { nullsFirst: true }).limit(seriesId ? 8 : 40);
  };
  let { data, error } = await load();
  if (error) dbFail(error);
  // Top up the calendar when any day is running low (idempotent).
  const perSeries = new Map<string, number>();
  for (const g of (data ?? []) as unknown as RawGame[]) perSeries.set(g.series_id, (perSeries.get(g.series_id) ?? 0) + 1);
  const series = await getSeries();
  const low = (seriesId ? series.filter((s) => s.id === seriesId) : series).some((s) => (perSeries.get(s.id) ?? 0) < 6);
  if (low) {
    await supabase.rpc("top_up_games");
    ({ data, error } = await load());
    if (error) dbFail(error);
  }
  return (data as unknown as RawGame[]).map((g) => summarize(g, userId));
}

export async function getGame(id: string): Promise<GameSummary | null> {
  const { supabase, userId, club } = await getViewer();
  const { data, error } = await supabase.from("games").select(GAME_SELECT).eq("id", id).eq("club_id", club.id).maybeSingle();
  if (error) dbFail(error);
  return data ? summarize(data as unknown as RawGame, userId) : null;
}

export async function getTeeNames(): Promise<string[]> {
  const { supabase, club } = await getViewer();
  // the club's main day's course (clubs.settings main_day / primary_series_id), else its first day
  let q = supabase
    .from("game_series")
    .select("course_versions:default_course_version_id ( tee_sets ( name, gender, sort_order ) )")
    .eq("club_id", club.id).eq("active", true);
  q = club.settings.main_day !== undefined ? q.eq("day_of_week", club.settings.main_day)
    : club.settings.primary_series_id ? q.eq("id", club.settings.primary_series_id) : q.order("sort_order");
  const { data } = await q.limit(1).maybeSingle();
  const tees = ((data as unknown as { course_versions: { tee_sets: { name: string; gender: string; sort_order: number }[] } } | null)
    ?.course_versions?.tee_sets ?? []).sort((a, b) => a.sort_order - b.sort_order);
  return tees.map((t) => (t.gender === "F" ? `${t.name} (W)` : t.name));
}

/** The most recent official results for one day (series), with the low-net winner(s). Null if none yet. */
export async function getLatestResults(seriesId: string): Promise<{ id: string; game_date: string; winners: string[] } | null> {
  const { supabase } = await getViewer();
  const { data: game, error } = await supabase.from("games").select("id, game_date")
    .eq("series_id", seriesId).eq("is_demo", false).eq("state", "finalized")
    .order("game_date", { ascending: false }).limit(1).maybeSingle();
  if (error) dbFail(error);
  if (!game) return null;
  const { data: run } = await supabase.from("result_runs").select("result").eq("game_id", game.id).eq("official", true).is("retired_at", null).maybeSingle();
  const players = ((run?.result as { players?: { name: string; position: number | null; status: string }[] } | null)?.players ?? []);
  const winners = players.filter((p) => p.status === "active" && p.position === 1).map((p) => p.name);
  return { id: game.id, game_date: game.game_date, winners };
}
