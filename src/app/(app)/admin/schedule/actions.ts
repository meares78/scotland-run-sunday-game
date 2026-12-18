"use server";

import { revalidatePath } from "next/cache";
import { getViewer } from "@/lib/data";

type Result = { ok: true } | { ok: false; error: string };

export async function addRound(input: { date: string; teeTime: string; courseVersionId: string; formatKey: string; label: string; signUpAll: boolean }): Promise<Result> {
  const { supabase, club, isAdmin } = await getViewer();
  if (!isAdmin) return { ok: false, error: "Only a club admin can schedule rounds." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) return { ok: false, error: "Pick a date." };
  if (input.teeTime && !/^\d{2}:\d{2}$/.test(input.teeTime)) return { ok: false, error: "Pick a tee time, or leave it blank." };
  const { error } = await supabase.rpc("add_round", {
    p_club: club.id, p_date: input.date, p_tee_time: input.teeTime || null, p_course_version: input.courseVersionId,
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

export async function setRoundTime(gameId: string, teeTime: string): Promise<Result> {
  const { supabase, isAdmin } = await getViewer();
  if (!isAdmin) return { ok: false, error: "Only a club admin can change the schedule." };
  if (teeTime && !/^\d{2}:\d{2}$/.test(teeTime)) return { ok: false, error: "Pick a tee time." };
  const { error } = await supabase.rpc("set_round_time", { p_game: gameId, p_tee_time: teeTime || null });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/schedule"); revalidatePath("/");
  return { ok: true };
}
