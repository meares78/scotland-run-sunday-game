"use server";

import { createClient } from "@/lib/supabase/server";
import { parseAttribution } from "@/lib/analytics/attribution";
import { FOUNDING_CLUB, FORM_PLANS, isFormPlan, isIntent } from "@/lib/pricing";

export type EnquiryState = { ok?: boolean; error?: string } | undefined;

/**
 * "Bring Members Game to your club". Always saved (the platform owner sees it on the Platform screen); also emailed
 * when RESEND_API_KEY is set (to ENQUIRY_TO, default chris@signalrung.com).
 */
export async function sendEnquiry(_: EnquiryState, f: FormData): Promise<EnquiryState> {
  const get = (k: string) => String(f.get(k) ?? "").trim();
  if (get("website")) return { ok: true };                                   // a bot filled the hidden field
  if (Date.now() - Number(get("t") || 0) < 3000) return { ok: true };       // submitted faster than a person can type
  const v = { name: get("name"), email: get("email"), phone: get("phone"), club: get("club"), location: get("location"), players: get("players"), message: get("message") };
  if (!v.name || !v.club) return { error: "Add your name and your club." };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) return { error: "Check your email address." };
  const src = parseAttribution(get("attribution"));
  const supabase = await createClient();
  const { data: id, error } = await saveEnquiry(supabase, "send_club_enquiry", {
    p_name: v.name.slice(0, 80), p_email: v.email.slice(0, 120), p_phone: v.phone.slice(0, 30), p_club: v.club.slice(0, 100),
    p_location: v.location.slice(0, 80), p_players: v.players.slice(0, 30), p_message: v.message.slice(0, 2000),
  }, src);
  if (error) return /already have your message/.test(error.message) ? { ok: true } : { error: "That didn't send. Try again in a minute." };

  const text = [`Club: ${v.club}`, `Name: ${v.name}`, `Email: ${v.email}`, v.phone && `Phone: ${v.phone}`, v.location && `Where: ${v.location}`,
    v.players && `Players in a typical game: ${v.players}`, sourceLine(src), v.message && `\n${v.message}`].filter(Boolean).join("\n");
  await emailOwner(supabase, id, `Members Game enquiry: ${v.club}`, text, v.email);
  return { ok: true };
}

/** Emails the owner when RESEND_API_KEY is set (to ENQUIRY_TO, default chris@signalrung.com). Never blocks the form. */
async function emailOwner(supabase: Awaited<ReturnType<typeof createClient>>, id: unknown, subject: string, text: string, replyTo: string) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: process.env.ENQUIRY_FROM ?? "Members Game <hello@membersgame.com>",
        to: [process.env.ENQUIRY_TO ?? "chris@signalrung.com"], reply_to: replyTo, subject, text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (r.ok && id) await supabase.rpc("mark_enquiry_emailed", { p_id: id });
  } catch { /* saved anyway; shows on the Platform screen */ }
}

/**
 * The pricing page form (membersgame.com/pricing). Saved with send_pricing_enquiry (migration 45). If that migration
 * isn't on the database yet, it falls back to the homepage form's send_club_enquiry with the extra answers written
 * into the message, so no enquiry is lost. The database records the outcome for analytics (club_enquiry_received).
 */
export async function sendPricingEnquiry(_: EnquiryState, f: FormData): Promise<EnquiryState> {
  const get = (k: string) => String(f.get(k) ?? "").trim();
  if (get("website")) return { ok: true };
  if (Date.now() - Number(get("t") || 0) < 3000) return { ok: true };
  const v = {
    first: get("first_name").slice(0, 40), last: get("last_name").slice(0, 40), email: get("email").slice(0, 120), phone: get("phone").slice(0, 30),
    club: get("club").slice(0, 100), location: get("location").slice(0, 80), role: get("role").slice(0, 60), players: get("players").slice(0, 30),
    games: get("games").slice(0, 20), plan: get("plan"), intent: get("intent"), message: get("message").slice(0, 1500),
    founding: FOUNDING_CLUB.enabled && get("founding") === "yes",
  };
  if (!v.first || !v.last) return { error: "Add your first and last name." };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) return { error: "Check your email address." };
  if (!v.club) return { error: "Add your golf club or course." };
  if (!isFormPlan(v.plan)) return { error: "Choose a plan, or \u201cNot sure yet\u201d." };
  if (v.players && !/^\d{1,5}$/.test(v.players)) return { error: "Enter the number of golfers as a whole number." };
  const intent = isIntent(v.intent) ? v.intent : "general";
  const planLabel = FORM_PLANS.find((p) => p.value === v.plan)!.label;

  const src = parseAttribution(get("attribution"));
  const supabase = await createClient();
  let { data: id, error } = await saveEnquiry(supabase, "send_pricing_enquiry", {
    p_first_name: v.first, p_last_name: v.last, p_email: v.email, p_phone: v.phone, p_club: v.club, p_location: v.location, p_role: v.role,
    p_players: v.players, p_games: v.games, p_plan: v.plan, p_founding: v.founding, p_intent: intent, p_message: v.message,
  }, src);
  const details = [`Plan: ${planLabel}`, `Asked for: ${intent.replace("_", " ")}`, v.founding && "Interested in the Founding Club Program",
    v.role && `Role: ${v.role}`, v.games && `Recurring games: ${v.games}`].filter(Boolean).join("\n");
  if (error && (error.code === "PGRST202" || /send_pricing_enquiry/.test(error.message))) {
    // migration 45 not applied yet: keep the enquiry with the homepage form's function
    ({ data: id, error } = await supabase.rpc("send_club_enquiry", {
      p_name: `${v.first} ${v.last}`.slice(0, 80), p_email: v.email, p_phone: v.phone, p_club: v.club, p_location: v.location,
      p_players: v.players, p_message: `[Pricing page]\n${details}${v.message ? `\n\n${v.message}` : ""}`.slice(0, 2000),
    }));
  }
  if (error) return /already have your message/.test(error.message) ? { ok: true } : { error: "That didn't send. Try again in a minute, or email chris@signalrung.com." };

  const text = [`Club: ${v.club}`, `Name: ${v.first} ${v.last}`, `Email: ${v.email}`, v.phone && `Phone: ${v.phone}`, v.location && `Where: ${v.location}`,
    v.players && `Participating golfers: ${v.players}`, details, sourceLine(src), v.message && `\n${v.message}`].filter(Boolean).join("\n");
  await emailOwner(supabase, id, `Members Game ${planLabel} enquiry: ${v.club}`, text, v.email);
  return { ok: true };
}

type Client = Awaited<ReturnType<typeof createClient>>;
type Source = ReturnType<typeof parseAttribution>;

/**
 * Saves an enquiry with where the visitor came from (migration 50's p_attribution). If the database doesn't take
 * that yet, saves it without, so an enquiry is never lost over its source.
 */
async function saveEnquiry(supabase: Client, fn: string, args: Record<string, unknown>, src: Source) {
  if (src) {
    const r = await supabase.rpc(fn, { ...args, p_attribution: src });
    if (!r.error || !(r.error.code === "PGRST202" || /p_attribution|function/i.test(r.error.message)) || /already have your message/.test(r.error.message)) return r;
  }
  return supabase.rpc(fn, args);
}

function sourceLine(src: Source): string | false {
  if (!src) return false;
  const tags = [src.utm_source, src.utm_medium, src.utm_campaign].filter(Boolean).join(" / ");
  return `Came from: ${[src.referrer_host, tags && `link tags ${tags}`].filter(Boolean).join(", ")}`;
}
