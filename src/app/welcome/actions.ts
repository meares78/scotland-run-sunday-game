"use server";

import { createClient } from "@/lib/supabase/server";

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
  const supabase = await createClient();
  const { data: id, error } = await supabase.rpc("send_club_enquiry", {
    p_name: v.name.slice(0, 80), p_email: v.email.slice(0, 120), p_phone: v.phone.slice(0, 30), p_club: v.club.slice(0, 100),
    p_location: v.location.slice(0, 80), p_players: v.players.slice(0, 30), p_message: v.message.slice(0, 2000),
  });
  if (error) return /already have your message/.test(error.message) ? { ok: true } : { error: "That didn't send. Try again in a minute." };

  const key = process.env.RESEND_API_KEY;
  if (key) {
    const text = [`Club: ${v.club}`, `Name: ${v.name}`, `Email: ${v.email}`, v.phone && `Phone: ${v.phone}`, v.location && `Where: ${v.location}`,
      v.players && `Players in a typical game: ${v.players}`, v.message && `\n${v.message}`].filter(Boolean).join("\n");
    try {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST", headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({
          from: process.env.ENQUIRY_FROM ?? "Members Game <hello@membersgame.com>",
          to: [process.env.ENQUIRY_TO ?? "chris@signalrung.com"], reply_to: v.email,
          subject: `Members Game enquiry: ${v.club}`, text,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (r.ok) await supabase.rpc("mark_enquiry_emailed", { p_id: id });
    } catch { /* saved anyway; shows on the Platform screen */ }
  }
  return { ok: true };
}
