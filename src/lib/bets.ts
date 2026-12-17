import "server-only";
import { getViewer, type GameState, type PersonLite } from "@/lib/data";
import { fullName } from "@/lib/format";
import { settleBetterBall, settleNassau, type BetterBallResult, type NassauHole, type NassauResult } from "@/engine/nassau";
import { settleVegas, type VegasResult } from "@/engine/vegas";
import { splitPickUps } from "@/engine/pickup";
import { dbFail } from "@/lib/dbError";
import { unitsFor, type Units } from "@/lib/units";

export type BetStatus = "offered" | "accepted" | "declined" | "cancelled";
/** Bet formats. Which ones a club offers will become club configuration. */
export type BetFormat = "single" | "better_ball" | "vegas";
export const BET_FORMATS: Record<BetFormat, { label: string; short: string }> = {
  single: { label: "1 v 1", short: "1v1" },
  better_ball: { label: "2 v 2 better ball", short: "2v2" },
  vegas: { label: "Vegas (2 v 2)", short: "Vegas" },
};
export type BetResult = NassauResult | BetterBallResult | VegasResult;

export interface BetView {
  id: string;
  gameId: string;
  gameDate: string;
  gameState: GameState;
  isDemo: boolean;
  format: BetFormat;
  kind: "gross" | "net";
  frontCents: number;
  backCents: number;
  overallCents: number;
  birdieCents: number;
  /** Leo only: amount per automatic press (front = back = each nine, no 18). Null = not a Leo. */
  pressCents: number | null;
  /** Vegas only: amount per point, per person. */
  pointCents: number | null;
  status: BetStatus;
  awaitingId: string | null;
  offeredById: string | null;
  counters: number;
  note: string | null;
  /** 1v1 offered or agreed as "every week we both play". */
  recurring: boolean;
  standingBetId: string | null;
  proposer: PersonLite;
  opponent: PersonLite;
  /** 2v2 only: the proposer's partner and the opponent's partner. */
  proposerPartner: PersonLite | null;
  opponentPartner: PersonLite | null;
  /** 2v2 only: who still has to accept the current terms. */
  waitingOn: string[];
  /** Settled once the game's results are official; from the proposer's point of view. */
  result: BetResult | null;
  /** Bet is accepted, game final, and the result counts. */
  settled: boolean;
}

const SELECT = `
  id, game_id, format, waiting_on, kind, front_cents, back_cents, overall_cents, birdie_cents, press_cents, point_cents, status, awaiting_id, offered_by, counters, note, recurring, standing_bet_id,
  games ( game_date, state, is_demo, course_version_id ),
  proposer:profiles!bets_proposer_id_fkey ( id, first_name, last_name, email, venmo_handle ),
  opponent:profiles!bets_opponent_id_fkey ( id, first_name, last_name, email, venmo_handle ),
  proposer_partner:profiles!bets_proposer_partner_id_fkey ( id, first_name, last_name, email, venmo_handle ),
  opponent_partner:profiles!bets_opponent_partner_id_fkey ( id, first_name, last_name, email, venmo_handle )
`;

type Raw = {
  id: string; game_id: string; format: BetFormat; waiting_on: string[] | null; kind: "gross" | "net"; front_cents: number; back_cents: number; overall_cents: number; birdie_cents: number; press_cents: number | null; point_cents: number | null;
  status: BetStatus; awaiting_id: string | null; offered_by: string | null; counters: number; note: string | null; recurring: boolean | null; standing_bet_id: string | null;
  games: { game_date: string; state: GameState; is_demo: boolean; course_version_id: string };
  proposer: PersonLite; opponent: PersonLite; proposer_partner: PersonLite | null; opponent_partner: PersonLite | null;
};

export const betTerms = (b: Pick<BetView, "kind" | "frontCents" | "backCents" | "overallCents" | "birdieCents"> & { format?: BetFormat; pointCents?: number | null; pressCents?: number | null }, u: Units = unitsFor("money")) => {
  const d = u.amount;
  if (b.format === "vegas") return `Vegas · ${d(b.pointCents ?? 0)} a point each · gross`;
  const n = (c: number) => (c / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (b.pressCents != null) {
    const team = b.format === "better_ball";
    const eighteen = b.overallCents > 0;
    const nums = `${n(eighteen ? b.overallCents : b.frontCents)}/${n(b.pressCents)}/${n(b.birdieCents)}${u.credits ? " credits" : ""}`;
    return `${team ? "2v2 " : ""}${b.kind === "net" ? "Net" : "Gross"}${team ? " better ball" : ""} ${eighteen ? "Leo 18" : "Leo"} ${u.credits ? nums : `$${nums}`}${team ? " each" : ""}`;
  }
  const nassau = u.credits ? `${n(b.frontCents)}/${n(b.backCents)}/${n(b.overallCents)} credits` : `${d(b.frontCents)}/${d(b.backCents)}/${d(b.overallCents)}`;
  const team = b.format === "better_ball";
  return `${team ? "2v2 " : ""}${b.kind === "net" ? "Net" : "Gross"}${team ? " better ball" : ""} ${nassau}${b.birdieCents ? ` · birdies ${d(b.birdieCents)}` : ""}${team ? " each" : ""}`;
};

/** Load bets matching a filter and settle the ones whose games are final. */
async function load(filter: (q: ReturnType<typeof base>) => ReturnType<typeof base>): Promise<BetView[]> {
  const { supabase, club } = await getViewer();
  const { data, error } = await filter(base(supabase, club.id)).order("created_at", { ascending: false }).limit(300);
  if (error) dbFail(error);
  const rows = (data ?? []) as unknown as Raw[];

  // Everything needed to settle final games in a few queries.
  const finals = rows.filter((r) => r.status === "accepted" && r.games.state === "finalized");
  const gameIds = [...new Set(finals.map((r) => r.game_id))];
  const userIds = [...new Set(finals.flatMap((r) => [r.proposer, r.opponent, r.proposer_partner, r.opponent_partner].filter(Boolean).map((p) => p!.id)))];
  const holesBy = new Map<string, NassauHole[]>();
  const snaps = new Map<string, number>();
  const sis = new Map<string, number[]>();
  const gross = new Map<string, (number | null)[]>();
  if (finals.length) {
    const [h, s, c, si, out] = await Promise.all([
      supabase.rpc("game_holes", { p_games: gameIds }),
      supabase.from("handicap_snapshots").select("game_id, user_id, playing_handicap").in("game_id", gameIds).in("user_id", userIds),
      supabase.from("scorecards").select("game_id, user_id, hole_scores ( hole_number, gross )").in("game_id", gameIds).in("user_id", userIds),
      supabase.rpc("golfer_stroke_indexes", { p_games: gameIds }),
      // golfers who played outside the game: their own card and strokes
      supabase.from("side_rounds").select("game_id, user_id, playing_handicap, side_hole_scores ( hole_number, gross )").in("game_id", gameIds).in("user_id", userIds).eq("status", "playing"),
    ]);
    for (const r of [h, s, c, si, out]) if (r.error) dbFail(r.error);
    for (const x of (si.data ?? []) as { game_id: string; user_id: string; stroke_indexes: number[] | null }[])
      if (x.stroke_indexes) sis.set(`${x.game_id}:${x.user_id}`, x.stroke_indexes);
    for (const x of (h.data ?? []) as { game_id: string; hole_number: number; par: number; stroke_index: number }[]) {
      const list = holesBy.get(x.game_id) ?? [];
      list.push({ number: x.hole_number, par: x.par, strokeIndex: x.stroke_index });
      holesBy.set(x.game_id, list);
    }
    for (const x of s.data ?? []) snaps.set(`${x.game_id}:${x.user_id}`, x.playing_handicap);
    for (const x of c.data ?? []) {
      const arr: (number | null)[] = Array(18).fill(null);
      for (const hs of x.hole_scores ?? []) arr[hs.hole_number - 1] = hs.gross;
      gross.set(`${x.game_id}:${x.user_id}`, arr);
    }
    for (const x of out.data ?? []) {
      const k = `${x.game_id}:${x.user_id}`;
      if (gross.has(k)) continue;   // a game card wins (they joined the game after all)
      const arr: (number | null)[] = Array(18).fill(null);
      for (const hs of x.side_hole_scores ?? []) arr[hs.hole_number - 1] = hs.gross;
      gross.set(k, arr);
      if (!snaps.has(k)) snaps.set(k, x.playing_handicap);
    }
  }

  return rows.map((r) => {
    let result: BetResult | null = null;
    if (r.status === "accepted" && r.games.state === "finalized") {
      const holes = holesBy.get(r.game_id) ?? [];
      const side = (u: string) => ({
        ...splitPickUps(gross.get(`${r.game_id}:${u}`) ?? Array(18).fill(null)),
        playingHandicap: snaps.get(`${r.game_id}:${u}`) ?? 0,
        strokeIndexes: sis.get(`${r.game_id}:${u}`) ?? null,
      });
      const terms = { kind: r.kind, frontCents: r.front_cents, backCents: r.back_cents, overallCents: r.overall_cents, birdieCents: r.birdie_cents, pressCents: r.press_cents };
      if (holes.length && r.format === "vegas" && r.proposer_partner && r.opponent_partner) {
        result = settleVegas(holes, r.point_cents ?? 0, [side(r.proposer.id), side(r.proposer_partner.id)], [side(r.opponent.id), side(r.opponent_partner.id)]);
      } else if (holes.length && r.format === "better_ball" && r.proposer_partner && r.opponent_partner) {
        result = settleBetterBall(holes, terms, [side(r.proposer.id), side(r.proposer_partner.id)], [side(r.opponent.id), side(r.opponent_partner.id)]);
      } else if (holes.length) {
        result = settleNassau(holes, terms, side(r.proposer.id), side(r.opponent.id));
      }
    }
    return {
      id: r.id, gameId: r.game_id, gameDate: r.games.game_date, gameState: r.games.state, isDemo: r.games.is_demo,
      format: r.format ?? "single", proposerPartner: r.proposer_partner, opponentPartner: r.opponent_partner, waitingOn: r.waiting_on ?? [],
      kind: r.kind, frontCents: r.front_cents, backCents: r.back_cents, overallCents: r.overall_cents, birdieCents: r.birdie_cents, pressCents: r.press_cents, pointCents: r.point_cents,
      status: r.status, awaitingId: r.awaiting_id, offeredById: r.offered_by, counters: r.counters, note: r.note, recurring: Boolean(r.recurring), standingBetId: r.standing_bet_id,
      proposer: r.proposer, opponent: r.opponent, result, settled: Boolean(result),
    };
  });
}

function base(supabase: Awaited<ReturnType<typeof getViewer>>["supabase"], clubId: string) {
  return supabase.from("bets").select(SELECT).eq("club_id", clubId);
}

export const isTeamBet = (b: BetView) => b.format !== "single";
export const isVegas = (b: Pick<BetView, "format">) => b.format === "vegas";
export const isNassau = (b: Pick<BetView, "format">) => b.format !== "vegas";
export const isLeo = (b: Pick<BetView, "pressCents">) => b.pressCents != null;
export const isLeo18 = (b: Pick<BetView, "pressCents" | "overallCents">) => b.pressCents != null && b.overallCents > 0;

/** Players on each side: [proposer(, partner)] and [opponent(, partner)]. */
export const sidePlayers = (b: BetView, side: "a" | "b"): PersonLite[] =>
  (side === "a" ? [b.proposer, b.proposerPartner] : [b.opponent, b.opponentPartner]).filter((p): p is PersonLite => Boolean(p));
export const betPlayers = (b: BetView) => [...sidePlayers(b, "a"), ...sidePlayers(b, "b")];

/** Which side a golfer is on, or null if they're not in the bet. */
export const sideOf = (b: BetView, golferId: string): "a" | "b" | null =>
  sidePlayers(b, "a").some((p) => p.id === golferId) ? "a" : sidePlayers(b, "b").some((p) => p.id === golferId) ? "b" : null;

/** "Chris Meares" or "Chris & Al" for a side. */
export const sideName = (b: BetView, side: "a" | "b", full = true) => {
  const ps = sidePlayers(b, side);
  return ps.length === 1 ? (full ? fullName(ps[0]) : ps[0].first_name) : ps.map((p) => p.first_name).join(" & ");
};
export const matchup = (b: BetView) => `${sideName(b, "a")} vs ${sideName(b, "b")}`;

/** Is this offer waiting on this golfer's answer? */
export const waitingOn = (b: BetView, golferId: string) =>
  b.status === "offered" && (isTeamBet(b) ? b.waitingOn.includes(golferId) : b.awaitingId === golferId);

/** Net for one golfer: + they won, - they lost. Team amounts are per person. */
export const netFor = (b: BetView, golferId: string) => {
  if (!b.result) return 0;
  const s = sideOf(b, golferId);
  return s === "a" ? b.result.totalCents : s === "b" ? -b.result.totalCents : 0;
};

/** Who a golfer is playing against, e.g. "Al Grant" or "Sam & Joe (with Tom)". */
export const againstLabel = (b: BetView, golferId: string) => {
  const s = sideOf(b, golferId);
  const them = s === "b" ? "a" : "b";
  if (!isTeamBet(b)) return sideName(b, them);
  const partner = sidePlayers(b, s ?? "a").find((p) => p.id !== golferId);
  return `${sideName(b, them)}${partner ? ` (with ${partner.first_name})` : ""}`;
};

/** Total money that changes hands on a settled bet. */
export const moneyMoved = (b: BetView) => (b.result ? Math.abs(b.result.totalCents) * sidePlayers(b, "a").length : 0);

export const otherSide = (b: BetView, golferId: string) => (b.proposer.id === golferId ? b.opponent : b.proposer);

export async function getBet(id: string) {
  return (await load((q) => q.eq("id", id)))[0] ?? null;
}

export async function getBetsWaitingOnMe() {
  const { userId, club } = await getViewer();
  const u = unitsFor(club.moneyMode);
  const bets = await load((q) => q.eq("status", "offered").or(`awaiting_id.eq.${userId},waiting_on.cs.{${userId}}`));
  return bets.map((b) => {
    const from = betPlayers(b).find((p) => p.id === b.offeredById) ?? b.proposer;
    return { id: b.id, gameDate: b.gameDate, team: isTeamBet(b), vegas: b.format === "vegas", fromName: fullName(from), matchup: matchup(b), summary: betTerms(b, u) };
  });
}

/** Bets the whole group can see: this week's accepted bets and recent results. */
export async function getAllBets() {
  return load((q) => q.in("status", ["accepted"]));
}

/** Every bet involving one golfer (offers only for the golfer themselves). */
export async function getGolferBets(golferId: string) {
  const { userId } = await getViewer();
  const statuses = golferId === userId ? ["offered", "accepted"] : ["accepted"];
  return load((q) => q.or(`proposer_id.eq.${golferId},opponent_id.eq.${golferId},proposer_partner_id.eq.${golferId},opponent_partner_id.eq.${golferId}`).in("status", statuses));
}

/** Running total of settled bets (test games excluded). */
export async function getMyBetTotal() {
  const { userId } = await getViewer();
  const bets = (await getGolferBets(userId)).filter((b) => b.settled && !b.isDemo);
  return { cents: bets.reduce((s, b) => s + netFor(b, userId), 0), count: bets.length };
}

/** Bets by id (used by the exchange, which only references existing bets). */
export async function getBetsByIds(ids: string[]) {
  if (!ids.length) return [];
  return load((q) => q.in("id", [...new Set(ids)]));
}

/** Accepted bets on games that aren't final or cancelled yet. */
export async function getUpcomingAcceptedBets() {
  return (await load((q) => q.eq("status", "accepted"))).filter((b) => !["finalized", "cancelled"].includes(b.gameState));
}

/** Accepted bets in one game (for recording results). */
export async function getAcceptedBetsForGame(gameId: string) {
  return load((q) => q.eq("game_id", gameId).eq("status", "accepted"));
}

export type StandingBet = {
  id: string; kind: "gross" | "net"; frontCents: number; backCents: number; overallCents: number; birdieCents: number; pressCents: number | null;
  other: PersonLite; createdAt: string;
};
/** A golfer's active recurring 1v1 bets (every week both play). */
export async function getStandingBets(golferId: string): Promise<StandingBet[]> {
  const { supabase } = await getViewer();
  const { data } = await supabase.from("standing_bets")
    .select(`id, kind, front_cents, back_cents, overall_cents, birdie_cents, press_cents, created_at, proposer_id,
      proposer:profiles!standing_bets_proposer_id_fkey ( id, first_name, last_name, email, venmo_handle ),
      opponent:profiles!standing_bets_opponent_id_fkey ( id, first_name, last_name, email, venmo_handle )`)
    .eq("status", "active").or(`proposer_id.eq.${golferId},opponent_id.eq.${golferId}`).order("created_at");
  type Row = { id: string; kind: "gross" | "net"; front_cents: number; back_cents: number; overall_cents: number; birdie_cents: number; press_cents: number | null; created_at: string;
    proposer_id: string; proposer: PersonLite; opponent: PersonLite };
  return ((data ?? []) as unknown as Row[]).map((r) => ({
    id: r.id, kind: r.kind, frontCents: r.front_cents, backCents: r.back_cents, overallCents: r.overall_cents, birdieCents: r.birdie_cents, pressCents: r.press_cents,
    other: r.proposer_id === golferId ? r.opponent : r.proposer, createdAt: r.created_at,
  }));
}
