import { createClient } from "@/lib/supabase/server";
import { deviceFromUserAgent } from "@/lib/analytics/device";

/**
 * Collection endpoint. Takes a batch from the app, adds what only the server can vouch for (environment, app
 * version, device from the user agent) and hands it to the database, which validates it and works out who sent it
 * from the sign-in cookie. 204 = stored (or refused for good); 503 = try again later (the app keeps the batch).
 */
export async function POST(req: Request) {
  try {
    const text = await req.text();
    if (text.length > 100_000) return new Response(null, { status: 413 });
    const body = JSON.parse(text) as { events?: unknown[]; ctx?: Record<string, unknown> };
    if (!Array.isArray(body.events) || body.events.length === 0) return new Response(null, { status: 400 });
    const ua = req.headers.get("user-agent") ?? "";
    const ctx = {
      session_id: typeof body.ctx?.session_id === "string" ? body.ctx.session_id : null,
      anonymous_id: typeof body.ctx?.anonymous_id === "string" ? body.ctx.anonymous_id : null,
      club_id: typeof body.ctx?.club_id === "string" ? body.ctx.club_id : null,
      environment: process.env.VERCEL_ENV ?? "development",
      app_version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local",
      ...deviceFromUserAgent(ua),
    };
    const supabase = await createClient();
    const { error } = await supabase.rpc("analytics_ingest", { p_events: body.events.slice(0, 50), p_ctx: ctx });
    if (error) return new Response(null, { status: 503 });
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 400 });
  }
}
