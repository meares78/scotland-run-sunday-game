"use server";

import { revalidatePath } from "next/cache";
import { getViewer } from "@/lib/data";

type Result = { ok: true; message?: string } | { ok: false; error: string };

/** One of the golfer's own homepage choices. The database checks every rule (what can be pinned, hidden, moved). */
async function save(action: "pin" | "hide" | "show" | "enabled" | "seen_intro", key: string | null, value: unknown): Promise<Result> {
  const { supabase, club } = await getViewer();
  const { error } = await supabase.rpc("personalization_save", { p_club: club.id, p_action: action, p_key: key, p_value: value ?? null });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  revalidatePath("/customize");
  return { ok: true };
}

export async function pinCard(key: string, pinned: boolean) { return save("pin", key, pinned); }
export async function hideCard(key: string) { return save("hide", key, null); }
export async function showCard(key: string) { return save("show", key, null); }
/** The one-time "Home now puts what you need first" note was dismissed. */
export async function seenIntro() { return save("seen_intro", null, null); }
export async function setPersonalized(on: boolean): Promise<Result> {
  const r = await save("enabled", null, on);
  return r.ok ? { ok: true, message: on ? "Personalized homepage is on." : "Standard homepage it is." } : r;
}

export async function resetHome(): Promise<Result> {
  const { supabase, club } = await getViewer();
  const { error } = await supabase.rpc("personalization_reset", { p_club: club.id });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/");
  revalidatePath("/customize");
  return { ok: true, message: "Back to the starting point." };
}
