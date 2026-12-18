"use server";

import { keepVerifier, newLinkId } from "@/lib/emailLinks";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { notify } from "@/lib/push";
import { getClub } from "@/lib/club";
import { normalizeEmail, normalizeName } from "@/lib/normalize";

export type AuthState = { error?: string; message?: string } | null;

async function siteUrl() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "https";
  return host ? `${proto}://${host}` : process.env.NEXT_PUBLIC_SITE_URL!;
}

const clean = (msg: string) =>
  /invalid login/i.test(msg) ? "That email and password don't match. Try again or reset your password."
  : /email not confirmed/i.test(msg) ? "Please confirm your email first. Check your inbox for the link."
  : msg;

export async function signIn(_: AuthState, form: FormData): Promise<AuthState> {
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: normalizeEmail(String(form.get("email"))),
    password: String(form.get("password")),
  });
  if (error) return { error: clean(error.message) };
  // one-time marker so the app can record a confirmed sign-in (read and cleared by the analytics collector)
  (await cookies()).set("mg_li", "1", { maxAge: 300, path: "/", sameSite: "lax" });
  redirect("/");
}

export async function signUp(_: AuthState, form: FormData): Promise<AuthState> {
  const password = String(form.get("password"));
  if (password.length < 8) return { error: "Use at least 8 characters for your password." };
  const supabase = await createClient();
  const linkId = newLinkId();
  const { data, error } = await supabase.auth.signUp({
    email: normalizeEmail(String(form.get("email"))),
    password,
    options: {
      emailRedirectTo: `${await siteUrl()}/auth/confirm?next=/profile&lid=${linkId}`,
      // the new golfer joins the club they picked (on the app's own address), else the club whose app this is
      data: { first_name: normalizeName(String(form.get("first_name"))), last_name: normalizeName(String(form.get("last_name"))),
              club_id: /^[0-9a-f-]{36}$/.test(String(form.get("club") ?? "")) ? String(form.get("club")) : (await getClub()).id },
    },
  });
  if (error) return { error: clean(error.message) };
  if (!data.session) await keepVerifier(supabase, linkId);
  if (data.session && data.user) {
    // tell the admins someone joined (uses the new member's own session; never blocks sign-up)
    const first = normalizeName(String(form.get("first_name"))), last = normalizeName(String(form.get("last_name")));
    try {
      await notify({ kind: "new_member", userId: data.user.id }, {
        title: `🆕 New sign-up: ${first} ${last}`,
        body: `${data.user.email ?? ""} · setting up their profile now`,
        url: `/admin/golfers/${data.user.id}`,
      }, supabase);
    } catch (e) { console.error("new member alert", (e as Error).message); }
    redirect("/profile");
  }
  return { message: "Check your email for a link to confirm your account." };
}

export async function sendPasswordReset(_: AuthState, form: FormData): Promise<AuthState> {
  const supabase = await createClient();
  const linkId = newLinkId();
  const { error } = await supabase.auth.resetPasswordForEmail(String(form.get("email")).trim(), {
    redirectTo: `${await siteUrl()}/auth/confirm?next=/auth/update-password&lid=${linkId}`,
  });
  if (error) return { error: clean(error.message) };
  await keepVerifier(supabase, linkId);
  return { message: "If that email has an account, a reset link is on its way." };
}

export async function updatePassword(_: AuthState, form: FormData): Promise<AuthState> {
  const password = String(form.get("password"));
  if (password.length < 8) return { error: "Use at least 8 characters." };
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: clean(error.message) };
  redirect("/");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
