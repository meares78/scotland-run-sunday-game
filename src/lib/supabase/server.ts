import { createServerClient } from "@supabase/ssr";
import { cookieDomainFor, hostOf } from "@/lib/hosts";
import { cookies, headers } from "next/headers";

/** Supabase client for Server Components, Server Actions and Route Handlers. Runs as the signed-in golfer (RLS applies). */

/** Give up on a stalled request instead of hanging the page (Vercel would wait 5 minutes). */
const fetchWithTimeout: typeof fetch = (input, init) => {
  const timeout = AbortSignal.timeout(20_000);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return fetch(input, { ...init, signal });
};

export async function createClient() {
  const cookieStore = await cookies();
  const h = await headers();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      global: { fetch: fetchWithTimeout },
      // signed in once across membersgame.com and every club address on it
      cookieOptions: { domain: cookieDomainFor(hostOf(h.get("x-forwarded-host") ?? h.get("host"))) },
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (toSet) => {
          try {
            toSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
          } catch {
            // Called from a Server Component: the proxy refreshes the session instead.
          }
        },
      },
    },
  );
}
