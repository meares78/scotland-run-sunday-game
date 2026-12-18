"use server";

import { revalidatePath } from "next/cache";
import { getViewer } from "@/lib/data";

type Result = { ok: true } | { ok: false; error: string };

export async function addRound(input: { date: string; teeTime: string; courseVersionId: string; formatKey: string; label: string; signUpAll: boolean }): Promise<Result> {
  const { supabase, club, isAdmin } = await getViewer();
  if (!isAdmin) return { ok: false, error: "Only a club admin can schedule rounds." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || !/^\d{2}:\d{2}$/.test(input.teeTime)) return { ok: false, error: "Pick a date and a tee time." };
  const { error } = await supabase.rpc("add_round", {
    p_club: club.id, p_date: input.date, p_tee_time: input.teeTime, p_course_version: input.courseVersionId,
    p_format_key: input.formatKey, p_label: input.label.trim().slice(0, 60) || null, p_sign_up_all: input.signUpAll,
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/schedule"); revalidatePath("/");
  return { ok: true };
}

export async function removeRound(gameId: string): Promise<Result> {
  const { supabase, isAdmin } = await getViewer();
  if (!isAdmin) return { ok: false, error: "Only a club admin can change the schedule." };
  const { error } = await supabase.rpc("remove_round", { p_game: gameId });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/schedule"); revalidatePath("/");
  return { ok: true };
}
