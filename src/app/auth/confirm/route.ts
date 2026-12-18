import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { restoreVerifier } from "@/lib/emailLinks";

/**
 * Email links: password resets and sign-up confirmations.
 * - `token_hash` links (our email templates) work on any phone or browser, whichever one requested them. Opening the
 *   link shows a Continue button and the one-time link is used only when it's tapped, so mail apps and link scanners
 *   that open links ahead of the golfer can't use it up.
 * - `code` links (Supabase's default templates) carry `lid`, the id the app kept their verifier under, so they work in
 *   any browser too (src/lib/emailLinks.ts).
 */
const nextOf = (url: URL) => (url.searchParams.get("next")?.startsWith("/") ? url.searchParams.get("next")! : "/");

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const code = url.searchParams.get("code");
  if (code) {
    const supabase = await createClient();
    await restoreVerifier(supabase, url.searchParams.get("lid"));
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    return NextResponse.redirect(new URL(error ? "/login?error=link" : nextOf(url), url.origin));
  }
  if (!url.searchParams.get("token_hash") || !url.searchParams.get("type")) return NextResponse.redirect(new URL("/login?error=link", url.origin));
  const reset = url.searchParams.get("type") === "recovery";
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${reset ? "Reset your password" : "Confirm your email"}</title>
<style>body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#f8f5ef;color:#14301f;display:grid;place-items:center;min-height:100vh}
main{background:#fff;border:1px solid #e6e1d6;border-radius:16px;padding:28px 24px;max-width:340px;margin:16px;text-align:center}
h1{font-size:22px;margin:0 0 8px}p{color:#5b6660;margin:0 0 20px;line-height:1.4}
button{width:100%;min-height:48px;border:0;border-radius:12px;background:#1a4a2e;color:#fff;font-size:17px;font-weight:600}</style></head>
<body><main><h1>${reset ? "Reset your password" : "Confirm your email"}</h1><p>${reset ? "Tap Continue, then choose a new password." : "Tap Continue to finish signing up."}</p>
<form method="post" action="${esc(url.pathname + url.search)}"><button type="submit">Continue</button></form></main></body></html>`;
  return new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}

export async function POST(request: NextRequest) {
  const url = request.nextUrl;
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const { error } = tokenHash && type
    ? await (await createClient()).auth.verifyOtp({ token_hash: tokenHash, type })
    : { error: new Error("missing token") };
  return NextResponse.redirect(new URL(error ? "/login?error=link" : nextOf(url), url.origin), 303);
}
