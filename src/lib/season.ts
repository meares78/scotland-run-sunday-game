import "server-only";
import { getViewer } from "@/lib/data";
import { dbFail } from "@/lib/dbError";
import { buildSeason } from "@/engine/season";
import { SEASON_CONFIG } from "@/lib/seasonConfig";
import type { CompetitionResult } from "@/engine/competition";

/** Official, non-test results for a calendar year, rolled up into the season leaderboard. */
export async function getSeason(year: number) {
  const { supabase } = await getViewer();
  const { data, error } = await supabase
    .from("result_runs")
    .select("result, games!inner ( id, game_date, is_demo )")
    .eq("official", true)
    .is("retired_at", null)
    .eq("games.is_demo", false)
    .gte("games.game_date", `${year}-01-01`)
    .lte("games.game_date", `${year}-12-31`);
  if (error) dbFail(error);
  const games = (data ?? []).map((r) => ({
    result: r.result as CompetitionResult,
    game: r.games as unknown as { id: string; game_date: string },
  })).sort((a, b) => a.game.game_date.localeCompare(b.game.game_date));
  const rows = buildSeason(games, SEASON_CONFIG.rankBy);
  const paidOut = rows.reduce((s, r) => s + r.winningsCents, 0);
  return { rows, games: games.map((g) => g.game), paidOut };
}

/** Years that have official results (plus the current year). */
export async function getSeasonYears() {
  const { supabase } = await getViewer();
  const { data } = await supabase.from("games").select("game_date").eq("state", "finalized").eq("is_demo", false);
  const now = Number(new Date().toLocaleString("en-US", { timeZone: SEASON_CONFIG.timeZone, year: "numeric" }));
  return [...new Set([now, ...(data ?? []).map((g) => Number(g.game_date.slice(0, 4)))])].sort((a, b) => b - a);
}
