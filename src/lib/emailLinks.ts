import "server-only";
import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Email links that work on any phone or browser. Supabase's sign-up and reset links finish only in the browser that
 * asked for them, which holds a one-time "code verifier" cookie. A golfer who asks from the app on their home screen
 * and taps the link in their mail app is in another browser. So we keep the verifier (24 hours, used once) under a
 * random id that goes in the link, and put it back when the link is opened without it.
 */
const VERIFIER_COOKIE = `sb-${new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname.split(".")[0]}-auth-token-code-verifier`;

export const newLinkId = () => crypto.randomUUID();

/** Right after asking Supabase to send the email: keep this browser's verifier under the link's id. Never blocks. */
export async function keepVerifier(supabase: SupabaseClient, linkId: string) {
  try {
    const v = (await cookies()).get(VERIFIER_COOKIE)?.value;
    if (v) await supabase.rpc("keep_email_link_verifier", { p_id: linkId, p_verifier: v });
  } catch (e) { console.error("email link verifier", (e as Error).message); }
}

/** When the link opens in a browser without the verifier: put the kept one back (once). */
export async function restoreVerifier(supabase: SupabaseClient, linkId: string | null) {
  const jar = await cookies();
  if (jar.get(VERIFIER_COOKIE)?.value || !linkId || !/^[0-9a-f-]{36}$/.test(linkId)) return;
  const { data } = await supabase.rpc("take_email_link_verifier", { p_id: linkId });
  if (typeof data === "string" && data) jar.set(VERIFIER_COOKIE, data, { path: "/", sameSite: "lax", secure: true, httpOnly: false, maxAge: 600 });
}
