"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { getClub, PREVIEW_COOKIE } from "@/lib/club";
import { validateClubConfig, type ClubConfig } from "@/lib/clubConfig";

type Result = { ok: true; message?: string } | { ok: false; error: string };

const friendly = (m: string) => (/jwt expired/i.test(m) ? "Your sign-in expired. Reload the page and sign in again." : m);
const done = (message: string): Result => { revalidatePath("/", "layout"); return { ok: true, message }; };

async function ctx() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) throw new Error("Please sign in again.");
  return { supabase, club: await getClub() };
}

/** Save (or update) the club's draft. Checked here and again in the database. */
export async function saveClubDraft(config: ClubConfig, note: string): Promise<Result> {
  const { supabase, club } = await ctx();
  const { data: series } = await supabase.from("game_series").select("id").eq("club_id", club.id);
  const v = validateClubConfig(config, (series ?? []).map((s) => s.id));
  if (!v.ok) return { ok: false, error: v.errors.join(" ") };
  const { data, error } = await supabase.rpc("save_club_draft", {
    p_club: club.id, p_time_zone: v.config.timeZone, p_settings: v.config.settings, p_note: note,
  });
  if (error) return { ok: false, error: friendly(error.message) };
  return done(`Draft saved (version ${data}). Nothing has changed for golfers yet.`);
}

export async function publishClubDraft(): Promise<Result> {
  const { supabase, club } = await ctx();
  const { data, error } = await supabase.rpc("publish_club_draft", { p_club: club.id });
  if (error) return { ok: false, error: friendly(error.message) };
  (await cookies()).delete(PREVIEW_COOKIE);
  return done(`Version ${data} is live.`);
}

export async function discardClubDraft(): Promise<Result> {
  const { supabase, club } = await ctx();
  const { error } = await supabase.rpc("discard_club_draft", { p_club: club.id });
  if (error) return { ok: false, error: friendly(error.message) };
  (await cookies()).delete(PREVIEW_COOKIE);
  return done("Draft discarded.");
}

export async function restoreClubVersion(version: number): Promise<Result> {
  const { supabase, club } = await ctx();
  const { error } = await supabase.rpc("restore_club_version", { p_club: club.id, p_version: version });
  if (error) return { ok: false, error: friendly(error.message) };
  return done(`Version ${version} is now the draft. Check it, then publish.`);
}

/** Admin-only look at the whole app with the draft applied. Only this browser sees it. */
export async function setClubPreview(on: boolean): Promise<Result> {
  const { club } = await ctx();
  const jar = await cookies();
  if (on) jar.set(PREVIEW_COOKIE, club.id, { httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: 60 * 60 * 4 });
  else jar.delete(PREVIEW_COOKIE);
  return done(on ? "Previewing the draft." : "Back to the live settings.");
}
