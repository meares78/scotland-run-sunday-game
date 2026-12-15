import { createServerClient } from "@supabase/ssr";
import { cookieDomainFor, hostOf, isApex } from "@/lib/hosts";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PATHS = ["/login", "/auth", "/forgot-password", "/welcome", "/pricing", "/api/analytics", "/api/pi"];

/** Refreshes the auth session cookie on every request and sends signed-out visitors to /login. */

/** Give up on a stalled request instead of hanging the page (Vercel would wait 5 minutes). */
const fetchWithTimeout: typeof fetch = (input, init) => {
  const timeout = AbortSignal.timeout(20_000);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return fetch(input, { ...init, signal });
};

export async function updateSession(request: NextRequest) {
  const host = hostOf(request.headers.get("x-forwarded-host") ?? request.headers.get("host"));
  // membersgame.com's front page is the product site, open to everyone
  if (isApex(host) && request.nextUrl.pathname === "/") {
    const url = request.nextUrl.clone();
    url.pathname = "/welcome";
    return NextResponse.rewrite(url);
  }
  let response = NextResponse.next({ request });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      global: { fetch: fetchWithTimeout },
      cookieOptions: { domain: cookieDomainFor(hostOf(request.headers.get("x-forwarded-host") ?? request.headers.get("host"))) },
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (toSet) => {
          toSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          toSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);
  const path = request.nextUrl.pathname;
  if (!signedIn && !PUBLIC_PATHS.some((p) => path.startsWith(p))) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return response;
}
