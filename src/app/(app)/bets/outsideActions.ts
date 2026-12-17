"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

type Result = { ok: true } | { ok: false; error: string };
const friendly = (m: string) => (/jwt expired/i.test(m) ? "Your sign-in expired. Reload the page and sign in again." : m);

/** Playing a game day without entering the game (or changing tee before the first score). */
export async function joinOutside(gameId: string, teeId: string): Promise<Result> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("join_side_round", { p_game: gameId, p_tee: teeId });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/bets"); revalidatePath(`/games/${gameId}/my-round`);
  return { ok: true };
}

export async function leaveOutside(gameId: string): Promise<Result> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("leave_side_round", { p_game: gameId });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/bets");
  return { ok: true };
}

/** Own card outside the game. gross 0 = picked up (X); null clears the hole. */
export async function saveOutsideScore(gameId: string, hole: number, gross: number | null): Promise<Result> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_side_score", { p_game: gameId, p_hole: hole, p_gross: gross });
  if (error) return { ok: false, error: friendly(error.message) };
  return { ok: true };
}
