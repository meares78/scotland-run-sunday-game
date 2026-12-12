import { createClient } from "@/lib/supabase/server";
import { notifyIfDue } from "@/lib/pi/notify";

/**
 * The Monday job (Vercel Cron, see vercel.json). Vercel schedules in UTC, so it runs at 10:30, 11:30, 12:30 and 13:30 UTC
 * on Mondays; the database acts only once it's 6:30 in New York (summer or winter), builds the report once, retries
 * a failed build, and the email goes once the written summary is in (or 45 minutes later).
 * Vercel sends "Authorization: Bearer $CRON_SECRET"; the database checks it against the key made in Settings.
 */
export async function GET(req: Request) {
  const secret = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!secret || secret !== process.env.CRON_SECRET) return Response.json({ error: "unauthorized" }, { status: 401 });
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("pi_cron", { p_key: secret });
  if (error) return Response.json({ error: error.message }, { status: error.code === "28000" ? 401 : 500 });
  const notify = await notifyIfDue().catch((e) => `notify error: ${String(e).slice(0, 80)}`);
  return Response.json({ report: data, notify });
}
