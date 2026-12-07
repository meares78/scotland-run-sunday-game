import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

/** A stale sign-in was rejected by the database: clear it on this device and go to sign-in. */
export async function GET(request: NextRequest) {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" }).catch(() => {});
  return NextResponse.redirect(new URL("/login?error=expired", request.url));
}
