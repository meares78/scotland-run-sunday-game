"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { parseHandicapIndex } from "@/engine/handicap";
import { normalizeName } from "@/lib/normalize";

type Result = { ok: true; message?: string } | { ok: false; error: string };
const friendly = (m: string) => (/jwt expired/i.test(m) ? "Your sign-in expired. Reload the page and sign in again." : m);

async function db() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) throw new Error("Please sign in again.");
  return supabase;
}

/** A member brings a guest (or the organizer adds one for a member). Guests play the main game only. */
export async function bringGuest(gameId: string, f: { first: string; last: string; index: string; tee: string; forId?: string }): Promise<Result> {
  let index: number;
  try { index = parseHandicapIndex(f.index); } catch (e) { return { ok: false, error: (e as Error).message }; }
  const supabase = await db();
  const { error } = await supabase.rpc("add_guest", {
    p_game: gameId, p_first: normalizeName(f.first), p_last: normalizeName(f.last), p_index: index, p_tee: f.tee || null, p_for: f.forId || null,
  });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: true, message: `${normalizeName(f.first)} ${normalizeName(f.last)} is in.` };
}

export async function removeGuest(gameId: string, guestId: string): Promise<Result> {
  const supabase = await db();
  const { error } = await supabase.rpc("remove_guest", { p_game: gameId, p_guest: guestId });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: true, message: "Guest taken out." };
}
