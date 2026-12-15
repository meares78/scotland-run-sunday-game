import "server-only";
import { getViewer, type PersonLite } from "@/lib/data";
import { dbFail } from "@/lib/dbError";
import { getAcceptedBetsForGame, getBetsByIds, getUpcomingAcceptedBets, matchup, sideName, type BetView } from "@/lib/bets";
import { notify } from "@/lib/push";
import { fmtCredits, fmtOdds } from "@/engine/odds";

/**
 * Simulated Betting Exchange: PLAY CREDITS ONLY. Credits have no monetary value and can't be bought, redeemed or
 * transferred. Nothing here touches entry fees, payouts or Nassau money. Every rule is enforced in the database;
 * this module only reads and calls those functions. The whole feature is behind exchange_settings.enabled.
 */

export type Market = "front" | "back" | "overall";
export type OfferStatus = "open" | "accepted" | "locked" | "pending_result" | "settled" | "cancelled" | "expired" | "voided" | "under_review";

/** Market definitions. Universal: any club's Nassau bets have these three matches. */
export const MARKETS: Record<Market, { label: string; short: string; definition: string }> = {
  overall: {
    label: "Overall 18 winner", short: "Overall 18",
    definition: "Who wins the 18-hole match: the bet's \"Overall\" match, played as match play over all 18 holes (net or gross, as the bet is). It is not the combined Nassau and not the money result.",
  },
  front: { label: "Front 9 winner", short: "Front 9", definition: "Who wins the bet's front-nine match (holes 1-9), match play." },
  back: { label: "Back 9 winner", short: "Back 9", definition: "Who wins the bet's back-nine match (holes 10-18), match play." },
};

/** Vegas bets have one market: who has more Vegas points over 18 holes (stored as the bet's "overall" result). */
export const VEGAS_MARKET = {
  label: "Vegas winner", short: "Vegas",
  definition: "Which team finishes the Vegas game ahead on points over all 18 holes, using the bet's own Vegas scoring (gross, flips and doubles). Level on points is a tie.",
};
type MarketInfo = { label: string; short: string; definition: string };
/** Market wording for a bet: Nassau matches, or the Vegas winner. */
export const marketInfo = (bet: Pick<BetView, "format">, market: Market): MarketInfo => (bet.format === "vegas" ? VEGAS_MARKET : MARKETS[market]);
/** Markets that can be offered on a bet, given the admin switches. */
export const marketsFor = (bet: Pick<BetView, "format"> & { pressCents?: number | null }, enabled: Record<string, boolean>): Market[] =>
  bet.pressCents != null ? [] /* Leo bets aren't on the exchange */ : bet.format === "vegas" ? (enabled.vegas ? ["overall"] : []) : (Object.keys(MARKETS) as Market[]).filter((k) => enabled[k]);

export const STATUS_LABEL: Record<OfferStatus, string> = {
  open: "Open", accepted: "Accepted", locked: "Locked (match under way)", pending_result: "Waiting for a result",
  settled: "Settled", cancelled: "Cancelled", expired: "Expired", voided: "Voided", under_review: "Under review",
};
export const ACTIVE: OfferStatus[] = ["accepted", "locked", "pending_result", "under_review"];
export const CLOSED: OfferStatus[] = ["settled", "cancelled", "expired", "voided"];

/** Tie and cancellation rules shown before anyone commits. */
export const RULES = [
  "Tie: if the match is halved, the offer is voided and nobody gains or loses credits.",
  "Cancelled game or called-off bet: the offer is voided.",
  "Unfinished match: the offer waits for an official result, or an admin voids it.",
  "Never taken: an open offer expires when the match starts.",
  "Corrected result: an offer that already settled goes under review and an admin re-settles it, with a recorded reason.",
  "Results come only from the official results of the bet, after the organizer makes the game official.",
];

export type Settings = {
  enabled: boolean; markets: Record<Market | "vegas", boolean>; max_stake: number; max_exposure: number;
  min_odds: number; max_odds: number; lock_time: string;
};

/** Null when the exchange isn't installed (e.g. the live site), which counts as switched off. */
export async function getSettings(): Promise<Settings | null> {
  const { supabase, club } = await getViewer();
  const { data, error } = await supabase.from("exchange_settings").select("enabled, markets, max_stake, max_exposure, min_odds, max_odds, lock_time").eq("club_id", club.id).maybeSingle();
  if (error || !data) return null;
  return data as Settings;
}
export const exchangeOn = async () => Boolean((await getSettings())?.enabled);

export interface OfferView {
  id: string;
  bet: BetView;
  market: Market;
  pick: "a" | "b";
  odds: number;
  stake: number;
  takerRisk: number;
  creator: PersonLite;
  taker: PersonLite | null;
  status: OfferStatus;
  outcome: "a" | "b" | "push" | "void" | null;
  creatorResult: number | null;
  takerResult: number | null;
  createdAt: string;
  acceptedAt: string | null;
  closedAt: string | null;
}

const OFFER_SELECT = `id, bet_id, market, pick, odds, stake, taker_risk, status, outcome, creator_result, taker_result,
  created_at, accepted_at, closed_at,
  creator:profiles!exchange_offers_creator_id_fkey ( id, first_name, last_name, email, venmo_handle ),
  taker:profiles!exchange_offers_taker_id_fkey ( id, first_name, last_name, email, venmo_handle )`;

type Raw = {
  id: string; bet_id: string; market: Market; pick: "a" | "b"; odds: number; stake: number; taker_risk: number; status: OfferStatus;
  outcome: OfferView["outcome"]; creator_result: number | null; taker_result: number | null;
  created_at: string; accepted_at: string | null; closed_at: string | null; creator: PersonLite; taker: PersonLite | null;
};

function base(supabase: Awaited<ReturnType<typeof getViewer>>["supabase"], clubId: string) {
  return supabase.from("exchange_offers").select(OFFER_SELECT).eq("club_id", clubId);
}
async function loadOffers(filter: (q: ReturnType<typeof base>) => ReturnType<typeof base>): Promise<OfferView[]> {
  const { supabase, club } = await getViewer();
  const { data, error } = await filter(base(supabase, club.id)).order("created_at", { ascending: false }).limit(300);
  if (error) dbFail(error);
  const rows = (data ?? []) as unknown as Raw[];
  const bets = new Map((await getBetsByIds(rows.map((r) => r.bet_id))).map((b) => [b.id, b]));
  return rows.filter((r) => bets.has(r.bet_id)).map((r) => ({
    id: r.id, bet: bets.get(r.bet_id)!, market: r.market, pick: r.pick, odds: r.odds, stake: r.stake, takerRisk: r.taker_risk,
    creator: r.creator, taker: r.taker, status: r.status, outcome: r.outcome, creatorResult: r.creator_result, takerResult: r.taker_result,
    createdAt: r.created_at, acceptedAt: r.accepted_at, closedAt: r.closed_at,
  }));
}

export const getOffer = async (id: string) => (await loadOffers((q) => q.eq("id", id)))[0] ?? null;
export const getOffersForBet = (betId: string) => loadOffers((q) => q.eq("bet_id", betId));
export const getOpenOffers = () => loadOffers((q) => q.eq("status", "open"));
export const getAllOffers = () => loadOffers((q) => q);
export const getMyOffers = (userId: string) => loadOffers((q) => q.or(`creator_id.eq.${userId},taker_id.eq.${userId}`));
export const getHistory = () => loadOffers((q) => q.in("status", CLOSED));

export async function getEvents(offerId: string) {
  const { supabase } = await getViewer();
  const { data } = await supabase.from("exchange_events")
    .select("id, from_status, to_status, reason, at, actor:profiles!exchange_events_actor_fkey ( first_name, last_name )")
    .eq("offer_id", offerId).order("at");
  return (data ?? []) as unknown as { id: number; from_status: OfferStatus | null; to_status: OfferStatus | null; reason: string | null; at: string; actor: { first_name: string; last_name: string } | null }[];
}

/** Your play-credit total (sum of settled results). No balance, no top-ups: peer to peer. */
export async function getCreditTotal(userId: string) {
  const { supabase, club } = await getViewer();
  const { data } = await supabase.from("exchange_ledger").select("credits").eq("club_id", club.id).eq("user_id", userId);
  return (data ?? []).reduce((s, r) => s + r.credits, 0);
}

export type MatchInfo = { bet: BetView; lockAt: string | null; locked: boolean; openOffers: number };

/** Accepted bets still to be played, with lock times. */
export async function getExchangeMatches(): Promise<MatchInfo[]> {
  const bets = (await getUpcomingAcceptedBets()).filter((b) => b.pressCents == null); // Leo bets aren't on the exchange
  return withStatus(bets);
}
export async function getMatch(betId: string): Promise<MatchInfo | null> {
  const [bet] = await getBetsByIds([betId]);
  if (!bet) return null;
  return (await withStatus([bet]))[0];
}
async function withStatus(bets: BetView[]): Promise<MatchInfo[]> {
  if (!bets.length) return [];
  const { supabase } = await getViewer();
  const ids = bets.map((b) => b.id);
  const [{ data: st }, { data: offers }] = await Promise.all([
    supabase.rpc("exchange_match_status", { p_bets: ids }),
    supabase.from("exchange_offers").select("bet_id").in("bet_id", ids).eq("status", "open"),
  ]);
  const byBet = new Map(((st ?? []) as { bet_id: string; lock_at: string | null; locked: boolean }[]).map((s) => [s.bet_id, s]));
  return bets.map((bet) => ({
    bet,
    lockAt: byBet.get(bet.id)?.lock_at ?? null,
    locked: byBet.get(bet.id)?.locked ?? true,            // unknown = closed (fail closed)
    openOffers: (offers ?? []).filter((o) => o.bet_id === bet.id).length,
  })).sort((a, b) => a.bet.gameDate.localeCompare(b.bet.gameDate));
}

// ---------------------------------------------------------------- wording
export const pickName = (o: Pick<OfferView, "bet" | "pick">) => sideName(o.bet, o.pick);
export const otherName = (o: Pick<OfferView, "bet" | "pick">) => sideName(o.bet, o.pick === "a" ? "b" : "a");
export const offerTitle = (o: OfferView) => `${pickName(o)} to win the ${marketInfo(o.bet, o.market).short} at ${fmtOdds(o.odds)}`;

// ---------------------------------------------------------------- status changes + alerts
type Transition = { offer_id: string; status: OfferStatus };

const ALERT: Partial<Record<OfferStatus, (o: OfferView) => { title: string; body: string }>> = {
  expired: (o) => ({ title: "Exchange offer expired", body: `Nobody took ${offerTitle(o)} before the match started.` }),
  voided: (o) => ({ title: "Exchange offer voided", body: `${offerTitle(o)}: no credits change hands.` }),
  settled: (o) => ({ title: "Exchange offer settled", body: `${offerTitle(o)} · ${matchup(o.bet)}. See your result.` }),
  under_review: (o) => ({ title: "Exchange result under review", body: `The result changed after ${offerTitle(o)} settled. An admin will re-settle it.` }),
  pending_result: (o) => ({ title: "Exchange: waiting for a result", body: `${matchup(o.bet)} wasn't completed. ${offerTitle(o)} waits for an admin.` }),
};

export async function alertTransitions(rows: Transition[]) {
  const wanted = rows.filter((r) => ALERT[r.status]);
  if (!wanted.length) return;
  const offers = await loadOffers((q) => q.in("id", wanted.map((r) => r.offer_id)));
  for (const r of wanted) {
    const o = offers.find((x) => x.id === r.offer_id);
    if (o) await notify({ kind: "exchange", offerId: o.id }, { ...ALERT[r.status]!(o), url: `/exchange/offer/${o.id}` });
  }
}

/** Bring time-driven statuses up to date (expire/lock/void). Safe to call on every exchange page view. */
export async function refreshExchange(gameId?: string) {
  if (!(await exchangeOn())) return;
  const { supabase } = await getViewer();
  const { data } = await supabase.rpc("exchange_refresh", { p_game: gameId ?? null });
  await alertTransitions((data ?? []) as Transition[]);
}

/**
 * Record each accepted bet's front/back/overall outcome from the EXISTING Nassau engine (the authoritative result).
 * This is the bet's official settlement record (measured as bet_settled) and it settles any exchange offers.
 * Runs at every finalization, exchange or not. Only works for the organizer/admin and only once results are official.
 */
export async function recordExchangeResults(gameId: string): Promise<{ recorded: number; changed: number }> {
  const bets = await getAcceptedBetsForGame(gameId);
  const results = bets.map((b) => {
    if (b.result?.format === "vegas") {
      // Vegas winner: more points over 18 holes; level = tie; any missing score = no result yet
      const r = b.result;
      return { bet_id: b.id, overall: !r.complete ? "void" : r.points > 0 ? "a" : r.points < 0 ? "b" : "push" };
    }
    if (b.format === "vegas") return { bet_id: b.id, overall: "void" };
    const seg = (name: string) => b.result?.segments.find((s) => s.name === name)?.outcome ?? "void";
    return { bet_id: b.id, front: seg("Front"), back: seg("Back"), overall: seg("Overall") };
  });
  const { supabase } = await getViewer();
  const { data, error } = await supabase.rpc("record_bet_results", { p_game: gameId, p_results: results });
  if (error) throw new Error(error.message);
  await alertTransitions((data ?? []) as Transition[]);
  return { recorded: results.length, changed: (data ?? []).length };
}

export const credits = fmtCredits;
