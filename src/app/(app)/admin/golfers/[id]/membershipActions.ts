"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

type Result = { ok: true; message?: string } | { ok: false; error: string };
const friendly = (m: string) => (/jwt expired/i.test(m) ? "Your sign-in expired. Reload the page and sign in again." : m);

export async function setMemberStatus(clubId: string, userId: string, suspend: boolean, note: string): Promise<Result> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_member_status", { p_club: clubId, p_user: userId, p_suspend: suspend, p_note: note });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: true, message: suspend ? "Suspended." : "Reinstated." };
}

export async function removeMember(clubId: string, userId: string, reason: string): Promise<Result> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_member", { p_club: clubId, p_user: userId, p_reason: reason });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: true, message: "Removed from the club." };
}

export async function setMemberRole(clubId: string, userId: string, admin: boolean): Promise<Result> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_member_role", { p_club: clubId, p_user: userId, p_role: admin ? "admin" : "member" });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: true, message: admin ? "Now an admin." : "Now a regular member." };
}
