import type { CompetitionResult } from "./competition";

/**
 * Season leaderboard from official game results. Universal: any club's official results can be rolled up this way.
 * What it ranks by and what a season is are club settings (clubs.settings.season, read in src/lib/club.ts).
 */
export type RankBy = "winnings" | "net";

export interface SeasonRow {
  id: string;
  name: string;
  rounds: number;          // official rounds finished (active, complete card)
  winningsCents: number;   // low net + skins + twos
  entryCents: number;
  netCents: number;        // winnings - entry fees
  wins: number;            // low-net wins (including ties for first)
  top3: number;
  skins: number;
  twos: number;
  avgNetToPar: number | null; // over finished rounds
  bestNetToPar: number | null;
  rank: number;
  tied: boolean;
}

/** `leaveOut`: golfers who aren't in the standings (guests); they're dropped before ranking so places don't skip. */
export function buildSeason(games: { result: CompetitionResult }[], rankBy: RankBy = "winnings", leaveOut: ReadonlySet<string> = new Set()): SeasonRow[] {
  const by = new Map<string, SeasonRow & { netSum: number }>();
  for (const { result } of games) {
    for (const p of result.players) {
      const r = by.get(p.id) ?? { id: p.id, name: p.name, rounds: 0, winningsCents: 0, entryCents: 0, netCents: 0, wins: 0, top3: 0, skins: 0, twos: 0,
        avgNetToPar: null, bestNetToPar: null, rank: 0, tied: false, netSum: 0 };
      r.name = p.name;
      r.winningsCents += p.totalWinningsCents;
      r.entryCents += p.entryFeeCents;
      r.netCents += p.netResultCents;
      r.skins += p.skinHoles.length;
      r.twos += p.twoHoles.length;
      // a round with an X (picked up) has no 18-hole score: it doesn't count toward rounds or average net
      if (p.status === "active" && p.complete && !p.pickedUp?.length) {
        r.rounds += 1;
        r.netSum += p.netToPar;
        r.bestNetToPar = r.bestNetToPar == null ? p.netToPar : Math.min(r.bestNetToPar, p.netToPar);
        if (p.position === 1) r.wins += 1;
        if (p.position != null && p.position <= 3) r.top3 += 1;
      }
      by.set(p.id, r);
    }
  }
  const rows = [...by.values()].filter((r) => !leaveOut.has(r.id)).map(({ netSum, ...r }) => ({ ...r, avgNetToPar: r.rounds ? Math.round((netSum / r.rounds) * 10) / 10 : null }));
  const key = (r: SeasonRow) => (rankBy === "net" ? r.netCents : r.winningsCents);
  rows.sort((a, b) => key(b) - key(a) || b.netCents - a.netCents || b.rounds - a.rounds || a.name.localeCompare(b.name));
  // ranks: equal ranking values share a rank
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    r.rank = prev && key(prev) === key(r) ? prev.rank : i + 1;
  });
  rows.forEach((r) => { r.tied = rows.filter((x) => x.rank === r.rank).length > 1; });
  return rows;
}
