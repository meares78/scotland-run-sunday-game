"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getClub } from "@/lib/club";
import type { RosterRow } from "@/lib/roster";

type Result = { ok: true; message?: string } | { ok: false; error: string };
const friendly = (m: string) => (/jwt expired/i.test(m) ? "Your sign-in expired. Reload the page and sign in again." : m);

export async function importMemberList(rows: RosterRow[]): Promise<Result> {
  const supabase = await createClient();
  const club = await getClub();
  const { data, error } = await supabase.rpc("import_member_list", {
    p_club: club.id, p_rows: rows.map((r) => ({ first: r.first, last: r.last, email: r.email, phone: r.phone })),
  });
  if (error) return { ok: false, error: friendly(error.message) };
  const r = data as { before: number; now: number; golfers_not_on_list: number };
  revalidatePath("/admin", "layout");
  return { ok: true, message: `Member list saved: ${r.now.toLocaleString()} people.${r.golfers_not_on_list ? ` ${r.golfers_not_on_list} golfer${r.golfers_not_on_list === 1 ? " in the app isn't" : "s in the app aren't"} on it (see below).` : ""}` };
}

export async function setJoinMode(mode: "open" | "list"): Promise<Result> {
  const supabase = await createClient();
  const club = await getClub();
  const { error } = await supabase.rpc("set_join_mode", { p_club: club.id, p_mode: mode });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/admin", "layout");
  return { ok: true, message: mode === "list" ? "Members only: people not on the list now send a join request." : "Anyone signing up joins the club." };
}

export async function decideJoinRequest(id: string, approve: boolean): Promise<Result> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("decide_join_request", { p_request: id, p_approve: approve });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/admin", "layout");
  return { ok: true, message: approve ? "Approved: they're in." : "Declined." };
}

/** A signed-in golfer who isn't in the club asks to join (or joins, if the club is open or they're on the list). */
export async function requestToJoin(): Promise<Result> {
  const supabase = await createClient();
  const club = await getClub();
  const { data, error } = await supabase.rpc("request_to_join", { p_club: club.id });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: true, message: data === "member" ? "You're in." : "Request sent. An admin will approve you." };
}
