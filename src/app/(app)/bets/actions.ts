"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { betTerms, getBet, isTeamBet, matchup } from "@/lib/bets";
import { formatGameDate } from "@/lib/format";
import { notify } from "@/lib/push";
import { getUnits } from "@/lib/club";

/** Alert the golfers a bet change concerns (the database works out who). */
async function betAlert(betId: string, what: "offer" | "counter" | "accept" | "decline") {
  try {
    const bet = await getBet(betId);
    if (!bet) return;
    const u = await getUnits();
    const players = [bet.proposer, bet.proposerPartner, bet.opponent, bet.opponentPartner].filter(Boolean);
    const by = players.find((p) => p!.id === bet.offeredById)?.first_name ?? bet.proposer.first_name;
    const when = formatGameDate(bet.gameDate);
    const team = isTeamBet(bet);
    const vegas = bet.format === "vegas";
    if (what === "accept" && bet.status !== "accepted") return; // 2v2: wait until everyone is in
    const leo = bet.pressCents != null ? (bet.overallCents > 0 ? "Leo 18 " : "Leo ") : "";
    const message =
      what === "offer" ? { title: `${vegas ? "🎲" : team ? "👥" : bet.recurring ? "🔁" : "🤝"} ${by} wants a ${vegas ? "Vegas " : team ? "2v2 " : bet.recurring ? "weekly " : ""}${leo}bet`, body: `${team ? `${matchup(bet)} · ` : ""}${betTerms(bet, u)} · ${when}` }
      : what === "counter" ? { title: `${by} suggested different amounts`, body: `${betTerms(bet, u)} · ${when}` }
      : what === "accept" ? { title: "✅ Bet's on", body: `${matchup(bet)} · ${betTerms(bet, u)} · ${when}` }
      : { title: "Bet declined", body: `${matchup(bet)} · ${when}` };
    await notify({ kind: "bet", betId }, { ...message, url: `/bets/${betId}` });
  } catch (e) {
    console.error("bet alert", (e as Error).message);
  }
}

export type BetAmounts = { kind: "gross" | "net"; front: number; back: number; overall: number; birdie: number };
/** Leo: each nine / each press / each birdie, e.g. 4/2/1. */
/** Leo 18: nine = the first (18-hole) match, press = each later match. */
export type LeoAmounts = { kind: "gross" | "net"; nine: number; press: number; birdie: number; eighteen?: boolean };
type Result = { ok: true; id?: string } | { ok: false; error: string };

const cents = (dollars: number) => Math.round(Math.max(0, Number(dollars) || 0) * 100);

function check(a: BetAmounts): string | null {
  const all = [a.front, a.back, a.overall, a.birdie];
  if (all.some((x) => !Number.isFinite(Number(x)) || Number(x) < 0)) return "Amounts must be zero or more.";
  if (all.some((x) => Number(x) > 1000)) return "Keep each amount at 1,000 or less.";
  if (all.every((x) => !Number(x))) return "Enter at least one amount.";
  return null;
}

async function client() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) throw new Error("Please sign in again.");
  return supabase;
}

const done = (id?: string): Result => {
  revalidatePath("/bets", "layout");
  revalidatePath("/", "layout");
  return { ok: true, id };
};

export async function proposeBet(gameId: string, opponentId: string, a: BetAmounts, note: string, recurring = false): Promise<Result> {
  const bad = check(a);
  if (bad) return { ok: false, error: bad };
  const supabase = await client();
  const { data, error } = await supabase.rpc("propose_bet", {
    p_game: gameId, p_opponent: opponentId, p_kind: a.kind,
    p_front: cents(a.front), p_back: cents(a.back), p_overall: cents(a.overall), p_birdie: cents(a.birdie), p_note: note, p_recurring: recurring,
  });
  if (error) return { ok: false, error: /jwt expired/i.test(error.message) ? "Your sign-in expired. Reload the page and sign in again." : error.message };
  await betAlert(data as string, "offer");
  return done(data as string);
}

export async function respondToBet(betId: string, action: "accept" | "decline" | "cancel"): Promise<Result> {
  const supabase = await client();
  const { error } = await supabase.rpc("respond_bet", { p_bet: betId, p_action: action });
  if (error) return { ok: false, error: /jwt expired/i.test(error.message) ? "Your sign-in expired. Reload the page and sign in again." : error.message };
  if (action !== "cancel") await betAlert(betId, action);
  return done(betId);
}

export async function counterBet(betId: string, a: BetAmounts): Promise<Result> {
  const bad = check(a);
  if (bad) return { ok: false, error: bad };
  const supabase = await client();
  const { error } = await supabase.rpc("respond_bet", {
    p_bet: betId, p_action: "counter", p_kind: a.kind,
    p_front: cents(a.front), p_back: cents(a.back), p_overall: cents(a.overall), p_birdie: cents(a.birdie),
  });
  if (error) return { ok: false, error: /jwt expired/i.test(error.message) ? "Your sign-in expired. Reload the page and sign in again." : error.message };
  await betAlert(betId, "counter");
  return done(betId);
}

export async function proposeTeamBet(gameId: string, partnerId: string, opponentIds: [string, string], a: BetAmounts, note: string): Promise<Result> {
  const bad = check(a);
  if (bad) return { ok: false, error: bad };
  if (!partnerId || !opponentIds[0] || !opponentIds[1]) return { ok: false, error: "Pick your partner and both opponents." };
  const supabase = await client();
  const { data, error } = await supabase.rpc("propose_team_bet", {
    p_game: gameId, p_partner: partnerId, p_opponent: opponentIds[0], p_opponent_partner: opponentIds[1], p_kind: a.kind,
    p_front: cents(a.front), p_back: cents(a.back), p_overall: cents(a.overall), p_birdie: cents(a.birdie), p_note: note,
  });
  if (error) return { ok: false, error: /jwt expired/i.test(error.message) ? "Your sign-in expired. Reload the page and sign in again." : error.message };
  await betAlert(data as string, "offer");
  return done(data as string);
}

export async function proposeVegasBet(gameId: string, partnerId: string, opponentIds: [string, string], perPoint: number, note: string): Promise<Result> {
  if (!Number.isFinite(perPoint) || perPoint <= 0) return { ok: false, error: "Enter an amount per point." };
  if (perPoint > 100) return { ok: false, error: "That's more than 100 a point." };
  if (!partnerId || !opponentIds[0] || !opponentIds[1]) return { ok: false, error: "Pick your partner and both opponents." };
  const supabase = await client();
  const { data, error } = await supabase.rpc("propose_vegas_bet", {
    p_game: gameId, p_partner: partnerId, p_opponent: opponentIds[0], p_opponent_partner: opponentIds[1], p_point: cents(perPoint), p_note: note,
  });
  if (error) return { ok: false, error: /jwt expired/i.test(error.message) ? "Your sign-in expired. Reload the page and sign in again." : error.message };
  await betAlert(data as string, "offer");
  return done(data as string);
}

export async function counterVegas(betId: string, perPoint: number): Promise<Result> {
  if (!Number.isFinite(perPoint) || perPoint <= 0) return { ok: false, error: "Enter an amount per point." };
  const supabase = await client();
  const { error } = await supabase.rpc("respond_bet", { p_bet: betId, p_action: "counter", p_point: cents(perPoint) });
  if (error) return { ok: false, error: error.message };
  await betAlert(betId, "counter");
  return done(betId);
}

/** Stop a recurring 1v1 bet: future weeks only; a bet already on this week stands. */
export async function stopRecurringBet(standingId: string): Promise<Result> {
  const supabase = await client();
  const { error } = await supabase.rpc("stop_standing_bet", { p_id: standingId });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}

function checkLeo(a: LeoAmounts): string | null {
  const all = [a.nine, a.press, a.birdie];
  if (all.some((x) => !Number.isFinite(Number(x)) || Number(x) < 0)) return "Amounts must be zero or more.";
  if (all.some((x) => Number(x) > 1000)) return "Keep each amount at 1,000 or less.";
  if (!Number(a.nine)) return a.eighteen ? "Enter an amount for the first match." : "Enter an amount for each nine.";
  return null;
}
const friendly = (m: string) => (/jwt expired/i.test(m) ? "Your sign-in expired. Reload the page and sign in again." : m);

/** Offer a Leo: 1v1 (optionally every week) or 2v2 better ball when a partner and two opponents are given. */
export async function proposeLeoBet(gameId: string, opponentId: string, a: LeoAmounts, note: string, opts: { recurring?: boolean; team?: { partnerId: string; opponentIds: [string, string] } } = {}): Promise<Result> {
  const bad = checkLeo(a);
  if (bad) return { ok: false, error: bad };
  const supabase = await client();
  const t = opts.team;
  const { data, error } = await supabase.rpc("propose_leo_bet", {
    p_game: gameId, p_opponent: t ? t.opponentIds[0] : opponentId, p_kind: a.kind,
    p_nine: cents(a.nine), p_press: cents(a.press), p_birdie: cents(a.birdie),
    p_partner: t?.partnerId ?? null, p_opponent_partner: t ? t.opponentIds[1] : null, p_note: note, p_recurring: Boolean(opts.recurring) && !t, p_eighteen: Boolean(a.eighteen),
  });
  if (error) return { ok: false, error: friendly(error.message) };
  await betAlert(data as string, "offer");
  return done(data as string);
}

export async function counterLeoBet(betId: string, a: LeoAmounts): Promise<Result> {
  const bad = checkLeo(a);
  if (bad) return { ok: false, error: bad };
  const supabase = await client();
  const { error } = await supabase.rpc("counter_leo_bet", { p_bet: betId, p_kind: a.kind, p_nine: cents(a.nine), p_press: cents(a.press), p_birdie: cents(a.birdie) });
  if (error) return { ok: false, error: friendly(error.message) };
  await betAlert(betId, "counter");
  return done(betId);
}
