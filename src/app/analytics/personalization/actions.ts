"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

type R = { ok: true; message?: string } | { ok: false; error: string };

/** Rollout switches. personalization_admin refuses anyone but the platform owner; every change is audited. */
async function admin(p: Record<string, unknown>, message: string): Promise<R> {
  const { error } = await (await createClient()).rpc("personalization_admin", { p });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/analytics/personalization");
  revalidatePath("/");
  return { ok: true, message };
}

export async function setApp(on: boolean) { return admin({ app_enabled: on }, on ? "Personalization is available." : "Personalization is off for everyone."); }
export async function setClubRollout(club: string, on: boolean) { return admin({ club, enabled: on }, on ? "On for every member of the club." : "Off for the club."); }
export async function setUserRollout(user: string, on: boolean) { return admin({ user, enabled: on }, on ? "On for that golfer." : "Off for that golfer."); }
