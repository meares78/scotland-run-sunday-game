"use server";

import { getClub } from "@/lib/club";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { sendTest } from "@/lib/push";

type Result = { ok: true; message?: string } | { ok: false; error: string };

async function me() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) throw new Error("Please sign in again.");
  return { supabase, userId };
}

export async function saveSubscription(sub: { endpoint: string; keys: { p256dh: string; auth: string } }, userAgent: string): Promise<Result> {
  const { supabase } = await me();
  if ((await getClub()).isDemo) return { ok: false, error: "Alerts are off in the demo." };
  if (!sub?.endpoint?.startsWith("https://") || !sub.keys?.p256dh || !sub.keys?.auth) return { ok: false, error: "That device didn't give a usable address." };
  const { error } = await supabase.rpc("save_push_subscription", { p_endpoint: sub.endpoint, p_p256dh: sub.keys.p256dh, p_auth: sub.keys.auth, p_user_agent: userAgent });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/notifications");
  return { ok: true };
}

export async function removeSubscription(endpoint: string): Promise<Result> {
  const { supabase, userId } = await me();
  // only your own device
  const { data } = await supabase.from("push_subscriptions").select("id").eq("endpoint", endpoint).eq("user_id", userId).maybeSingle();
  if (data) await supabase.rpc("delete_push_subscription", { p_endpoint: endpoint });
  revalidatePath("/notifications");
  return { ok: true };
}

export async function sendTestAlert(): Promise<Result> {
  const { userId } = await me();
  const n = await sendTest(userId);
  return n ? { ok: true, message: `Sent to ${n} device${n === 1 ? "" : "s"}.` } : { ok: false, error: "No devices with alerts turned on yet." };
}

export async function setAlertCategory(category: "bets" | "cards" | "payments" | "exchange" | "members", on: boolean): Promise<Result> {
  const { supabase, userId } = await me();
  const { data: p, error: e1 } = await supabase.from("profiles").select("notify_prefs").eq("id", userId).single();
  if (e1) return { ok: false, error: e1.message };
  const prefs = { ...((p.notify_prefs as Record<string, boolean>) ?? {}), [category]: on };
  const { error } = await supabase.from("profiles").update({ notify_prefs: prefs }).eq("id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/notifications");
  return { ok: true };
}
