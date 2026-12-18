"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { clubAddress } from "@/lib/hosts";
import { createClient } from "@/lib/supabase/server";
import { CLUB_COOKIE, getClub } from "@/lib/club";

type Result = { ok: true; message?: string } | { ok: false; error: string };
const friendly = (m: string) => (/jwt expired/i.test(m) ? "Your sign-in expired. Reload the page and sign in again." : m);

async function db() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) throw new Error("Please sign in again.");
  return supabase;
}

/** Platform owner: a new, blank club. You join it as admin (so you can help set it up) unless you say not to. */
export async function createClub(f: { name: string; slug: string; timeZone: string; adminEmail: string; addMe: boolean }): Promise<Result> {
  const supabase = await db();
  const { error } = await supabase.rpc("create_club", {
    p_name: f.name, p_slug: f.slug.trim().toLowerCase(), p_time_zone: f.timeZone, p_admin_email: f.adminEmail.trim(), p_add_me: f.addMe,
  });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/platform");
  return { ok: true, message: `${f.name} is set up.${f.adminEmail.trim() ? ` ${f.adminEmail.trim()} is its admin once they sign up (or now, if they already have an account).` : ""}` };
}

export async function setClubExchange(clubId: string, on: boolean): Promise<Result> {
  const supabase = await db();
  const { error } = await supabase.rpc("platform_set_exchange", { p_club: clubId, p_enabled: on });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: true, message: on ? "Exchange on." : "Exchange off." };
}

/** Platform owner: show a club's amounts in dollars (paid between golfers) or play credits. */
export async function setMoneyMode(clubId: string, mode: "money" | "credits"): Promise<Result> {
  const supabase = await db();
  const { error } = await supabase.rpc("platform_set_money_mode", { p_club: clubId, p_mode: mode });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/", "layout");
  return { ok: true, message: mode === "credits" ? "Now in play credits." : "Now in dollars." };
}

/** Look at another of your clubs. */
export async function switchClub(clubId: string, openAtItsAddress: boolean): Promise<void> {
  (await cookies()).set(CLUB_COOKIE, clubId, { httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: 60 * 60 * 24 * 365 });
  revalidatePath("/", "layout");
  // Members switch in place: same address, same home-screen app. The platform owner's "Open" goes to the
  // club's own address. (The test site and local copies have no club addresses: there the cookie picks the club.)
  if (openAtItsAddress && process.env.VERCEL_ENV === "production") {
    const { data } = await (await db()).from("clubs").select("slug").eq("id", clubId).maybeSingle();
    if (data?.slug) redirect(`${clubAddress(data.slug)}/`);
  }
  redirect("/");
}

/** Club admin (or platform owner): approve emails to join this club. */
export async function inviteGolfers(text: string, asAdmins: boolean): Promise<Result> {
  const supabase = await db();
  const club = await getClub();
  const emails = text.split(/[\s,;]+/).map((e) => e.trim()).filter(Boolean);
  if (!emails.length) return { ok: false, error: "Enter at least one email." };
  const { data, error } = await supabase.rpc("invite_to_club", { p_club: club.id, p_emails: emails, p_role: asAdmins ? "admin" : "member" });
  if (error) return { ok: false, error: friendly(error.message) };
  const r = data as { joined: number; waiting: number; bad: string[] };
  revalidatePath("/admin");
  const parts = [
    r.joined ? `${r.joined} already had an account and ${r.joined === 1 ? "is" : "are"} in now` : "",
    r.waiting ? `${r.waiting} will join when they sign up` : "",
    r.bad.length ? `skipped (not an email): ${r.bad.join(", ")}` : "",
  ].filter(Boolean);
  return { ok: true, message: parts.join(" · ") + "." };
}

export async function cancelInvite(id: string): Promise<Result> {
  const supabase = await db();
  const { error } = await supabase.rpc("cancel_club_invite", { p_invite: id });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/admin");
  return { ok: true, message: "Invite cancelled." };
}

export async function markEnquiryHandled(id: string): Promise<Result> {
  const supabase = await db();
  const { error } = await supabase.from("club_enquiries").update({ handled: true }).eq("id", id);
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/platform");
  return { ok: true, message: "Marked handled." };
}
