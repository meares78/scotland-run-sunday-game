"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export type BetAmounts = { kind: "gross" | "net"; front: number; back: number; overall: number; birdie: number };
type Result = { ok: true; id?: string } | { ok: false; error: string };

const cents = (dollars: number) => Math.round(Math.max(0, Number(dollars) || 0) * 100);

function check(a: BetAmounts): string | null {
  const all = [a.front, a.back, a.overall, a.birdie];
  if (all.some((x) => !Number.isFinite(Number(x)) || Number(x) < 0)) return "Amounts must be zero or more.";
  if (all.some((x) => Number(x) > 1000)) return "Keep each amount at $1,000 or less.";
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

export async function proposeBet(gameId: string, opponentId: string, a: BetAmounts, note: string): Promise<Result> {
  const bad = check(a);
  if (bad) return { ok: false, error: bad };
  const supabase = await client();
  const { data, error } = await supabase.rpc("propose_bet", {
    p_game: gameId, p_opponent: opponentId, p_kind: a.kind,
    p_front: cents(a.front), p_back: cents(a.back), p_overall: cents(a.overall), p_birdie: cents(a.birdie), p_note: note,
  });
  if (error) return { ok: false, error: error.message };
  return done(data as string);
}

export async function respondToBet(betId: string, action: "accept" | "decline" | "cancel"): Promise<Result> {
  const supabase = await client();
  const { error } = await supabase.rpc("respond_bet", { p_bet: betId, p_action: action });
  if (error) return { ok: false, error: error.message };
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
  if (error) return { ok: false, error: error.message };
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
  if (error) return { ok: false, error: error.message };
  return done(data as string);
}
