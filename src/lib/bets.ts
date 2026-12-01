import "server-only";
import { getViewer, type GameState, type PersonLite } from "@/lib/data";
import { fullName } from "@/lib/format";
import { settleNassau, type NassauHole, type NassauResult } from "@/engine/nassau";

export type BetStatus = "offered" | "accepted" | "declined" | "cancelled";

export interface BetView {
  id: string;
  gameId: string;
  gameDate: string;
  gameState: GameState;
  isDemo: boolean;
  kind: "gross" | "net";
  frontCents: number;
  backCents: number;
  overallCents: number;
  birdieCents: number;
  status: BetStatus;
  awaitingId: string | null;
  offeredById: string | null;
  counters: number;
  note: string | null;
  proposer: PersonLite;
  opponent: PersonLite;
  /** Settled once the game's results are official; from the proposer's point of view. */
  result: NassauResult | null;
  /** Bet is accepted, game final, and the result counts. */
  settled: boolean;
}

const SELECT = `
  id, game_id, kind, front_cents, back_cents, overall_cents, birdie_cents, status, awaiting_id, offered_by, counters, note,
  games ( game_date, state, is_demo, course_version_id ),
  proposer:profiles!bets_proposer_id_fkey ( id, first_name, last_name, email, venmo_handle ),
  opponent:profiles!bets_opponent_id_fkey ( id, first_name, last_name, email, venmo_handle )
`;

type Raw = {
  id: string; game_id: string; kind: "gross" | "net"; front_cents: number; back_cents: number; overall_cents: number; birdie_cents: number;
  status: BetStatus; awaiting_id: string | null; offered_by: string | null; counters: number; note: string | null;
  games: { game_date: string; state: GameState; is_demo: boolean; course_version_id: string };
  proposer: PersonLite; opponent: PersonLite;
};

export const betTerms = (b: Pick<BetView, "kind" | "frontCents" | "backCents" | "overallCents" | "birdieCents">) => {
  const d = (c: number) => `$${(c / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  const nassau = `${d(b.frontCents)}/${d(b.backCents)}/${d(b.overallCents)}`;
  return `${b.kind === "net" ? "Net" : "Gross"} ${nassau}${b.birdieCents ? ` · birdies ${d(b.birdieCents)}` : ""}`;
};

/** Load bets matching a filter and settle the ones whose games are final. */
async function load(filter: (q: ReturnType<typeof base>) => ReturnType<typeof base>): Promise<BetView[]> {
  const { supabase } = await getViewer();
  const { data, error } = await filter(base(supabase)).order("created_at", { ascending: false }).limit(300);
  if (error) throw error;
  const rows = (data ?? []) as unknown as Raw[];

  // Everything needed to settle final games in a few queries.
  const finals = rows.filter((r) => r.status === "accepted" && r.games.state === "finalized");
  const gameIds = [...new Set(finals.map((r) => r.game_id))];
  const userIds = [...new Set(finals.flatMap((r) => [r.proposer.id, r.opponent.id]))];
  const versions = [...new Set(finals.map((r) => r.games.course_version_id))];
  const holesBy = new Map<string, NassauHole[]>();
  const snaps = new Map<string, number>();
  const gross = new Map<string, (number | null)[]>();
  if (finals.length) {
    const [h, s, c] = await Promise.all([
      supabase.from("holes").select("course_version_id, hole_number, par, stroke_index_men").in("course_version_id", versions).order("hole_number"),
      supabase.from("handicap_snapshots").select("game_id, user_id, playing_handicap").in("game_id", gameIds).in("user_id", userIds),
      supabase.from("scorecards").select("game_id, user_id, hole_scores ( hole_number, gross )").in("game_id", gameIds).in("user_id", userIds),
    ]);
    for (const r of [h, s, c]) if (r.error) throw r.error;
    for (const x of h.data ?? []) {
      const list = holesBy.get(x.course_version_id) ?? [];
      list.push({ number: x.hole_number, par: x.par, strokeIndex: x.stroke_index_men });
      holesBy.set(x.course_version_id, list);
    }
    for (const x of s.data ?? []) snaps.set(`${x.game_id}:${x.user_id}`, x.playing_handicap);
    for (const x of c.data ?? []) {
      const arr: (number | null)[] = Array(18).fill(null);
      for (const hs of x.hole_scores ?? []) arr[hs.hole_number - 1] = hs.gross;
      gross.set(`${x.game_id}:${x.user_id}`, arr);
    }
  }

  return rows.map((r) => {
    let result: NassauResult | null = null;
    if (r.status === "accepted" && r.games.state === "finalized") {
      const holes = holesBy.get(r.games.course_version_id) ?? [];
      const side = (u: string) => ({
        gross: gross.get(`${r.game_id}:${u}`) ?? Array(18).fill(null),
        playingHandicap: snaps.get(`${r.game_id}:${u}`) ?? 0,
      });
      if (holes.length) {
        result = settleNassau(holes, { kind: r.kind, frontCents: r.front_cents, backCents: r.back_cents, overallCents: r.overall_cents, birdieCents: r.birdie_cents },
          side(r.proposer.id), side(r.opponent.id));
      }
    }
    return {
      id: r.id, gameId: r.game_id, gameDate: r.games.game_date, gameState: r.games.state, isDemo: r.games.is_demo,
      kind: r.kind, frontCents: r.front_cents, backCents: r.back_cents, overallCents: r.overall_cents, birdieCents: r.birdie_cents,
      status: r.status, awaitingId: r.awaiting_id, offeredById: r.offered_by, counters: r.counters, note: r.note,
      proposer: r.proposer, opponent: r.opponent, result, settled: Boolean(result),
    };
  });
}

function base(supabase: Awaited<ReturnType<typeof getViewer>>["supabase"]) {
  return supabase.from("bets").select(SELECT);
}

/** Net for one golfer: + they won, - they lost. */
export const netFor = (b: BetView, golferId: string) =>
  b.result ? (b.proposer.id === golferId ? b.result.totalCents : -b.result.totalCents) : 0;

export const otherSide = (b: BetView, golferId: string) => (b.proposer.id === golferId ? b.opponent : b.proposer);

export async function getBet(id: string) {
  return (await load((q) => q.eq("id", id)))[0] ?? null;
}

export async function getBetsWaitingOnMe() {
  const { userId } = await getViewer();
  const bets = await load((q) => q.eq("status", "offered").eq("awaiting_id", userId));
  return bets.map((b) => ({ id: b.id, gameDate: b.gameDate, fromName: fullName(otherSide(b, userId)), summary: betTerms(b) }));
}

/** Bets the whole group can see: this week's accepted bets and recent results. */
export async function getAllBets() {
  return load((q) => q.in("status", ["accepted"]));
}

/** Every bet involving one golfer (offers only for the golfer themselves). */
export async function getGolferBets(golferId: string) {
  const { userId } = await getViewer();
  const statuses = golferId === userId ? ["offered", "accepted"] : ["accepted"];
  return load((q) => q.or(`proposer_id.eq.${golferId},opponent_id.eq.${golferId}`).in("status", statuses));
}

/** Running total of settled bets (test games excluded). */
export async function getMyBetTotal() {
  const { userId } = await getViewer();
  const bets = (await getGolferBets(userId)).filter((b) => b.settled && !b.isDemo);
  return { cents: bets.reduce((s, b) => s + netFor(b, userId), 0), count: bets.length };
}
