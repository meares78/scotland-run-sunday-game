"use server";

import { revalidatePath } from "next/cache";
import { normalizeGhin, normalizeName, normalizePhone, normalizeVenmo } from "@/lib/normalize";
import { createClient } from "@/lib/supabase/server";
import { parseHandicapIndex } from "@/engine/handicap";
import { notify } from "@/lib/push";

async function viewer() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub as string | undefined;
  if (!userId) throw new Error("Please sign in again.");
  return { supabase, userId };
}

export type ActionResult = { ok: true } | { ok: false, error: string };

function done(paths: string[] = ["/", "/games"]): ActionResult {
  paths.forEach((p) => revalidatePath(p));
  revalidatePath("/games/[id]", "page");
  return { ok: true };
}

const friendly = (msg: string) =>
  msg.includes("row-level security") || msg.includes("violates")
    ? "Registration for this game is closed."
    : msg;

export async function registerForGame(gameId: string): Promise<ActionResult> {
  const { supabase, userId } = await viewer();
  const { data: existing } = await supabase
    .from("registrations").select("id, status").eq("game_id", gameId).eq("user_id", userId).maybeSingle();
  const { error } = existing
    ? await supabase.from("registrations")
        .update({ status: "registered", registered_at: new Date().toISOString(), withdrawn_at: null })
        .eq("id", existing.id).select("id").single()
    : await supabase.from("registrations").insert({ game_id: gameId, user_id: userId }).select("id").single();
  if (error) return { ok: false, error: friendly(error.message) };
  // weekly 1v1 bets the database just put on for this game: let the other golfer know
  const { data: weekly } = await supabase.from("bets")
    .select("id, proposer:profiles!bets_proposer_id_fkey ( id, first_name ), opponent:profiles!bets_opponent_id_fkey ( id, first_name )")
    .eq("game_id", gameId).eq("status", "accepted").not("standing_bet_id", "is", null)
    .or(`proposer_id.eq.${userId},opponent_id.eq.${userId}`).gte("created_at", new Date(Date.now() - 120_000).toISOString());
  for (const b of (weekly ?? []) as unknown as { id: string; proposer: { id: string; first_name: string }; opponent: { id: string; first_name: string } }[]) {
    const me = b.proposer.id === userId ? b.proposer : b.opponent;
    await notify({ kind: "bet", betId: b.id }, { title: `🔁 Your weekly bet with ${me.first_name} is on`, body: "You're both signed up, so this week's bet is set.", url: `/bets/${b.id}` }, supabase);
  }
  return done();
}

/** "Put me in a group" or "I have my own group" (+ who with). Changeable until sign-ups close. */
export async function setGroupPreference(gameId: string, ownGroup: boolean, note: string): Promise<ActionResult> {
  const { supabase, userId } = await viewer();
  const { error } = await supabase
    .from("registrations")
    .update({ has_own_group: ownGroup, group_note: ownGroup ? note.trim().slice(0, 120) || null : null })
    .eq("game_id", gameId).eq("user_id", userId).eq("status", "registered")
    .select("id").single();
  if (error) return { ok: false, error: friendly(error.message) };
  return done();
}

export async function withdrawFromGame(gameId: string): Promise<ActionResult> {
  const { supabase, userId } = await viewer();
  const { error } = await supabase
    .from("registrations")
    .update({ status: "withdrawn", withdrawn_at: new Date().toISOString() })
    .eq("game_id", gameId).eq("user_id", userId)
    .select("id").single();
  if (error) return { ok: false, error: friendly(error.message) };
  return done();
}

export async function volunteerToOrganize(gameId: string): Promise<ActionResult> {
  const { supabase, userId } = await viewer();
  const { error } = await supabase.from("organizer_assignments").insert({ game_id: gameId, user_id: userId });
  if (error) {
    return { ok: false, error: error.code === "23505" ? "Someone already volunteered to organize this game." : friendly(error.message) };
  }
  return done();
}

type ProfilePatch = Record<string, string | number | boolean | null>;

/** Validate the profile form; shared by "your profile" and the admin editor. */
function profilePatch(form: FormData): { patch: ProfilePatch } | { error: string } {
  const hiText = String(form.get("handicap_index") ?? "").trim();
  let handicap_index: number | null = null;
  if (hiText) {
    try {
      handicap_index = parseHandicapIndex(hiText);
    } catch (e) {
      return { error: (e as Error).message };
    }
  }
  // tidy what was typed: names out of ALL CAPS / all lowercase, phone formatted, no @ on Venmo
  const ghin = normalizeGhin(String(form.get("ghin_number") ?? ""));
  if (ghin && !/^\d{5,10}$/.test(ghin)) return { error: "GHIN number should be 5–10 digits." };
  const venmo = normalizeVenmo(String(form.get("venmo_handle") ?? ""));
  if (venmo && !/^[A-Za-z0-9_-]{5,30}$/.test(venmo)) {
    return { error: "Venmo usernames are 5–30 letters, numbers, dashes or underscores (no @ needed)." };
  }
  const first = normalizeName(String(form.get("first_name") ?? "")), last = normalizeName(String(form.get("last_name") ?? ""));
  if (!first || !last) return { error: "First and last name are required." };
  return {
    patch: {
      first_name: first,
      last_name: last,
      phone: normalizePhone(String(form.get("phone") ?? "")),
      ghin_number: ghin || null,
      venmo_handle: venmo || null,
      handicap_index,
      preferred_tee_name: String(form.get("preferred_tee_name") ?? "") || null,
      notify_email: form.get("notify_email") === "on",
      notify_push: form.get("notify_push") === "on",
    },
  };
}

async function saveProfile(id: string, form: FormData): Promise<ActionResult & { saved?: boolean }> {
  const { supabase } = await viewer();
  const v = profilePatch(form);
  if ("error" in v) return { ok: false, error: v.error };
  const { data, error } = await supabase.from("profiles").update(v.patch).eq("id", id).select("id");
  if (error) {
    return { ok: false, error: error.code === "23505" ? "That GHIN number is already on another golfer's profile." : error.message };
  }
  if (!data?.length) return { ok: false, error: "You don't have permission to change this profile." };
  // a new golfer's first profile save: tell the admins what they entered (once)
  const { data: claims } = await supabase.auth.getClaims();
  if (claims?.claims?.sub === id) {
    const { data: first } = await supabase.rpc("mark_profile_complete");
    if (first === true) {
      const p = v.patch;
      const hiNum = p.handicap_index == null ? null : Number(p.handicap_index);
      const hi = hiNum == null ? "no handicap yet" : `handicap ${hiNum < 0 ? `+${-hiNum}` : hiNum}`;
      const details = [hi, p.preferred_tee_name && `${p.preferred_tee_name} tees`, p.phone && `phone ${p.phone}`, p.venmo_handle && `Venmo @${p.venmo_handle}`, p.ghin_number && `GHIN ${p.ghin_number}`].filter(Boolean).join(" · ");
      await notify({ kind: "new_member", userId: id }, { title: `📝 ${p.first_name} ${p.last_name} set up their profile`, body: details, url: `/admin/golfers/${id}` });
    }
  }
  revalidatePath("/", "layout");
  return { ok: true, saved: true };
}

export async function updateProfile(_: unknown, form: FormData): Promise<ActionResult & { saved?: boolean }> {
  const { userId } = await viewer();
  return saveProfile(userId, form);
}

/** Admin: edit any golfer's profile (the database only allows this for admins). */
export async function adminUpdateProfile(golferId: string, _: unknown, form: FormData): Promise<ActionResult & { saved?: boolean }> {
  return saveProfile(golferId, form);
}

/** The game a golfer sees first on Home. */
export async function setHomeSeries(seriesId: string): Promise<ActionResult> {
  const { supabase, userId } = await viewer();
  const { error } = await supabase.from("profiles").update({ home_series_id: seriesId }).eq("id", userId);
  if (error) return { ok: false, error: friendly(error.message) };
  return done();
}

/**
 * Organizer/admin: pick this week's format (any of the club's formats), the day's own game (null), or go back
 * to the day's usual format. Only until groups go out; checked again in the database.
 */
export async function setGameFormat(gameId: string, format: string | null, followDay = false): Promise<ActionResult> {
  const { supabase } = await viewer();
  const { error } = await supabase.rpc("set_game_format", { p_game: gameId, p_format: format, p_follow_day: followDay });
  if (error) return { ok: false, error: friendly(error.message) };
  return done();
}

/** Organizer/admin: how one of the course's changeable holes is set up for this game (e.g. which green on hole 2). */
export async function setHoleChoice(gameId: string, option: string, choice: string): Promise<ActionResult> {
  const { supabase } = await viewer();
  const { error } = await supabase.rpc("set_game_hole_choice", { p_game: gameId, p_option: option, p_choice: choice });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/", "layout");   // the organizer screen, scorecards and leaderboard all use the holes
  return { ok: true };
}
