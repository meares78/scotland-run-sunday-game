import { createClient } from "@/lib/supabase/server";

/**
 * The Monday email: a short summary, three highlights and counts, with a link to sign in. No names, no raw
 * analytics, and no approve buttons (decisions happen only in the signed-in app). Off until the owner turns it on.
 */
export async function notifyIfDue(): Promise<string> {
  const key = process.env.CRON_SECRET;
  if (!key) return "no key";
  const supabase = await createClient();
  const { data: p } = await supabase.rpc("pi_notify_payload", { p_key: key });
  const x = p as { ready: boolean; week_start: string; notified: boolean; enabled: boolean; to: string | null; due: boolean; quality: string;
    summary: string | null; highlights: string[]; scorecard: Record<string, number | null>; awaiting: number; ready_for_release: number } | null;
  if (!x?.ready || x.notified || !x.due) return "not due";
  if (!x.enabled) { await supabase.rpc("pi_notified", { p_key: key, p_week: x.week_start, p_status: "skipped: email off" }); return "off"; }
  const apiKey = process.env.RESEND_API_KEY;
  const to = x.to ?? process.env.ENQUIRY_TO ?? "chris@signalrung.com";
  const date = new Date(`${x.week_start}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 7);
  const label = date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const highlights = (x.highlights ?? []).slice(0, 3);
  const sc = x.scorecard;
  const text = [
    `Weekly Product Intelligence for the week ending ${label}.`, "",
    x.summary ?? `Golfers completing a game: ${sc.golfers ?? "–"} (previous week ${sc.golfers_prev ?? "–"}). Games completed: ${sc.games ?? "–"}. Active users: ${sc.wau ?? "–"}.`,
    x.quality !== "ok" ? `\nData note: this week's numbers are ${x.quality}; see the report for why.` : "",
    highlights.length ? "\nHighlights:\n" + highlights.map((h) => `• ${String(h).slice(0, 200)}`).join("\n") : "",
    `\nRecommendations awaiting your decision: ${x.awaiting}`,
    `Improvements ready for release: ${x.ready_for_release}`, "",
    "Open the report (sign-in required): https://membersgame.com/analytics/intelligence",
  ].join("\n");
  if (!apiKey) { await supabase.rpc("pi_notified", { p_key: key, p_week: x.week_start, p_status: "failed: email not configured" }); return "no email key"; }
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ from: "Members Game <hello@membersgame.com>", to: [to], subject: `Member Game | Weekly Product Intelligence | ${label}`, text }),
  }).catch(() => null);
  const status = r?.ok ? `sent to ${to.replace(/(.).*@/, "$1…@")}` : `failed: ${r?.status ?? "network"}`;
  await supabase.rpc("pi_notified", { p_key: key, p_week: x.week_start, p_status: status });
  return status;
}
