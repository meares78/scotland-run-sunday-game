"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getClub } from "@/lib/club";
import { notify } from "@/lib/push";
import { getOffer, offerTitle, recordExchangeResults } from "@/lib/exchange";
import { fmtCredits } from "@/engine/odds";
import type { Market } from "@/lib/exchange";

type Result = { ok: true; id?: string; message?: string } | { ok: false; error: string };

async function client() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) throw new Error("Please sign in again.");
  return supabase;
}
const msg = (e: { message: string }) => (/jwt expired/i.test(e.message) ? "Your sign-in expired. Reload the page and sign in again." : e.message);
const done = (r: Result): Result => { revalidatePath("/exchange", "layout"); revalidatePath("/admin/exchange"); return r; };

export async function createOffer(betId: string, market: Market, pick: "a" | "b", odds: number, stake: number): Promise<Result> {
  const supabase = await client();
  const { data, error } = await supabase.rpc("create_exchange_offer", { p_bet: betId, p_market: market, p_pick: pick, p_odds: odds, p_stake: stake });
  if (error) return { ok: false, error: msg(error) };
  return done({ ok: true, id: data as string });
}

export async function acceptOffer(offerId: string, odds: number, stake: number, takerRisk: number): Promise<Result> {
  const supabase = await client();
  const { error } = await supabase.rpc("accept_exchange_offer", { p_offer: offerId, p_odds: odds, p_stake: stake, p_taker_risk: takerRisk });
  if (error) return { ok: false, error: msg(error) };
  const o = await getOffer(offerId);
  if (o) await notify({ kind: "exchange", offerId }, {
    title: "Your exchange offer was taken",
    body: `${o.taker?.first_name ?? "Someone"} took the other side of ${offerTitle(o)}. ${fmtCredits(o.stake)} at risk (play credits).`,
    url: `/exchange/offer/${offerId}`,
  });
  return done({ ok: true, id: offerId });
}

export async function cancelOffer(offerId: string): Promise<Result> {
  const supabase = await client();
  const { error } = await supabase.rpc("cancel_exchange_offer", { p_offer: offerId });
  if (error) return { ok: false, error: msg(error) };
  return done({ ok: true });
}

// ---------------------------------------------------------------- admin
export async function saveExchangeSettings(patch: Record<string, unknown>, reason: string): Promise<Result> {
  const supabase = await client();
  const club = await getClub();
  const { error } = await supabase.rpc("exchange_admin_settings", { p: patch, p_reason: reason, p_club: club.id });
  if (error) return { ok: false, error: msg(error) };
  return done({ ok: true, message: "Saved." });
}
export async function adminVoidOffer(offerId: string, reason: string): Promise<Result> {
  const supabase = await client();
  const { error } = await supabase.rpc("exchange_admin_void", { p_offer: offerId, p_reason: reason });
  if (error) return { ok: false, error: msg(error) };
  const o = await getOffer(offerId);
  if (o) await notify({ kind: "exchange", offerId }, { title: "Exchange offer voided", body: `${offerTitle(o)}: voided by an admin (${reason}). No credits change hands.`, url: `/exchange/offer/${offerId}` });
  return done({ ok: true, message: "Voided." });
}
export async function adminResettleOffer(offerId: string, reason: string): Promise<Result> {
  const supabase = await client();
  const { error } = await supabase.rpc("exchange_admin_resettle", { p_offer: offerId, p_reason: reason });
  if (error) return { ok: false, error: msg(error) };
  const o = await getOffer(offerId);
  if (o) await notify({ kind: "exchange", offerId }, { title: "Exchange offer re-settled", body: `${offerTitle(o)} was re-settled after a corrected result.`, url: `/exchange/offer/${offerId}` });
  return done({ ok: true, message: "Re-settled." });
}
export async function adminRecordResults(gameId: string): Promise<Result> {
  try {
    const r = await recordExchangeResults(gameId);
    return done({ ok: true, message: `Recorded ${r.recorded} bet result${r.recorded === 1 ? "" : "s"}; ${r.changed} offer${r.changed === 1 ? "" : "s"} changed.` });
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
