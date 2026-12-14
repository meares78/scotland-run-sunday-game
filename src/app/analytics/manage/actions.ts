"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { recordExchangeResults } from "@/lib/exchange";

type R = { ok: true; value?: string } | { ok: false; error: string };
async function call(fn: string, args: Record<string, unknown>): Promise<R> {
  const { data, error } = await (await createClient()).rpc(fn, args);   // each function checks the caller is the platform owner
  if (error) return { ok: false, error: error.message };
  revalidatePath("/analytics", "layout");
  return { ok: true, value: typeof data === "string" ? data : JSON.stringify(data ?? null) };
}

export async function setInternal(userKey: string, internal: boolean) { return call("analytics_set_internal", { p_user_key: userKey, p_internal: internal }); }
export async function runBackfill() { return call("analytics_backfill", {}); }
export async function saveRelease(form: FormData) {
  return call("analytics_save_release", { p: {
    name: String(form.get("name") ?? "").trim(), feature_key: String(form.get("feature_key") ?? ""), released_on: String(form.get("released_on") ?? ""),
    app_version: String(form.get("app_version") ?? ""), description: String(form.get("description") ?? ""), eligible: String(form.get("eligible") ?? ""),
    primary_metric: String(form.get("primary_metric") ?? ""), guardrail_metrics: form.getAll("guardrail_metrics").map(String), target: String(form.get("target") ?? "") } });
}
export async function decide(id: string, status: string, reason: string, branch: string, pr: string) {
  return call("analytics_recommendation_decide", { p_id: id, p_status: status, p_reason: reason, p_links: { branch: branch || null, pull_request: pr || null } });
}
export async function createToken(name: string, scopes: string[]) { return call("analytics_create_token", { p_name: name, p_scopes: scopes }); }
export async function revokeToken(id: string) { return call("analytics_revoke_token", { p_id: id }); }

/** Record the official result of accepted bets in games made official before results were recorded automatically. */
export async function recordPastBetResults(): Promise<R> {
  const supabase = await createClient();
  const { data: bets, error } = await supabase.from("bets").select("id, game_id, games!inner ( state, is_demo )")
    .eq("status", "accepted").eq("games.state", "finalized").eq("games.is_demo", false);
  if (error) return { ok: false, error: error.message };
  const { data: done } = await supabase.from("bet_results").select("bet_id");
  const have = new Set((done ?? []).map((d) => d.bet_id));
  const games = [...new Set((bets ?? []).filter((b) => !have.has(b.id)).map((b) => b.game_id))];
  let recorded = 0; const failed: string[] = [];
  for (const g of games) {
    try { recorded += (await recordExchangeResults(g)).recorded; } catch (e) { failed.push((e as Error).message); }
  }
  revalidatePath("/analytics", "layout");
  return { ok: true, value: JSON.stringify({ games: games.length, recorded, failed: failed.length, error: failed[0] ?? null }) };
}
