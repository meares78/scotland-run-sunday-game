"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { clubAddress } from "@/lib/hosts";
import { DEMO_EMAIL, DEMO_PASSWORD, DEMO_SLUG } from "@/lib/demo";

/** "Try the demo": put the demo back if it's due, then sign in as the demo golfer and open the demo club. */
export async function tryDemo() {
  const supabase = await createClient();
  await supabase.rpc("demo_restore");
  const { error } = await supabase.auth.signInWithPassword({ email: DEMO_EMAIL, password: DEMO_PASSWORD });
  if (error) redirect("/welcome?demo=unavailable");
  redirect(`${clubAddress(DEMO_SLUG)}/`);
}
