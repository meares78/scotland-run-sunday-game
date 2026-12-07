import type { RankBy } from "@/engine/season";

/**
 * Season leaderboard settings for this club. Kept in one place so they can move into the club's published
 * configuration later (see ARCHITECTURE.md) without touching the leaderboard itself.
 */
export const SEASON_CONFIG: { rankBy: RankBy; season: "calendar"; timeZone: string } = {
  rankBy: "winnings",       // Scotland Run: total winnings
  season: "calendar",       // Jan 1 - Dec 31
  timeZone: "America/New_York",
};
