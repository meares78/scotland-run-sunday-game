import "server-only";
import { after } from "next/server";
import webpush from "web-push";
import { createClient } from "@/lib/supabase/server";

/**
 * Push alerts (web push). Universal capability: events map to alert categories that each golfer can switch off.
 * Which events a club sends, and their wording, are candidates for club configuration.
 *
 * Sending never blocks or fails the action that caused it: it runs after the response, and errors are logged.
 */
export type PushEvent =
  | { kind: "bet"; betId: string }
  | { kind: "sign"; groupId: string }
  | { kind: "entry_paid"; gameId: string; golferId: string }
  | { kind: "paid_out"; gameId: string; golferId: string }
  | { kind: "exchange"; offerId: string }
  | { kind: "new_member"; userId: string };

export type PushMessage = { title: string; body: string; url: string };

export const pushConfigured = () =>
  Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);

let configured = false;
function setup() {
  if (configured) return;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:admin@example.com",
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
  configured = true;
}

/** Notify the people an event concerns. The database decides who (and checks the caller caused the event). */
export async function notify(event: PushEvent, message: PushMessage, client?: Awaited<ReturnType<typeof createClient>>) {
  if (!pushConfigured()) return;
  const supabase = client ?? (await createClient()); // capture the caller's session before the response ends
  after(async () => {
    try {
      setup();
      const args = event.kind === "bet" ? { p_event: "bet", p_ref: event.betId }
        : event.kind === "sign" ? { p_event: "sign", p_ref: event.groupId }
        : event.kind === "exchange" ? { p_event: "exchange", p_ref: event.offerId }
        : event.kind === "new_member" ? { p_event: "new_member", p_ref: event.userId }
        : { p_event: event.kind, p_ref: event.gameId, p_user: event.golferId };
      const { data, error } = await supabase.rpc("push_targets", args);
      if (error) throw error;
      const payload = JSON.stringify(message);
      await Promise.all((data ?? []).map(async (t: { endpoint: string; p256dh: string; auth: string }) => {
        try {
          await webpush.sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, payload, { TTL: 60 * 60 * 24 });
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) await supabase.rpc("delete_push_subscription", { p_endpoint: t.endpoint });
          else console.error("push send failed", code, (e as Error).message);
        }
      }));
    } catch (e) {
      console.error("push notify failed", (e as Error).message);
    }
  });
}

/** A test alert to the caller's own devices. */
export async function sendTest(userId: string): Promise<number> {
  if (!pushConfigured()) return 0;
  setup();
  const supabase = await createClient();
  const { data } = await supabase.from("push_subscriptions").select("endpoint, p256dh, auth").eq("user_id", userId);
  let sent = 0;
  for (const t of data ?? []) {
    try {
      await webpush.sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } },
        JSON.stringify({ title: "Alerts are on ⛳", body: "This is how alerts from the app will look.", url: "/notifications" }));
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await supabase.rpc("delete_push_subscription", { p_endpoint: t.endpoint });
    }
  }
  return sent;
}
