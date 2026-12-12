"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

type R = { ok: true; value?: unknown } | { ok: false; error: string };
async function call(fn: string, args: Record<string, unknown>): Promise<R> {
  const { data, error } = await (await createClient()).rpc(fn, args);   // the database checks the signed-in owner
  if (error) return { ok: false, error: error.message };
  revalidatePath("/analytics/intelligence");
  return { ok: true, value: data };
}
export async function decide(id: string, scopeHash: string, action: "approve" | "reject" | "modify" | "defer" | "ask", text: string, reviewDate: string) {
  return call("pi_decide", { p_id: id, p_scope_hash: scopeHash, p_action: action, p_text: text || null, p_review_date: reviewDate || null });
}
export async function releaseDecide(task: string, sha: string, action: "approve" | "revise" | "reject", text: string) {
  return call("pi_release_decide", { p_task: task, p_commit_sha: sha, p_action: action, p_text: text || null });
}
export async function markReleased(task: string, sha: string) { return call("pi_mark_released", { p_task: task, p_sha: sha }); }
export async function rebuild(week: string) { return call("pi_rebuild", { p_week: week }); }
export async function saveSettings(p: Record<string, unknown>) { return call("pi_save_settings", { p }); }
export async function newCronKey() { return call("pi_set_cron_key", {}); }
