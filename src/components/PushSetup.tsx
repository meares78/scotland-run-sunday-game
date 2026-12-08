"use client";

import { useEffect, useState, useTransition } from "react";
import { removeSubscription, saveSubscription, sendTestAlert } from "@/app/(app)/notifications/actions";

type State = "checking" | "unsupported" | "ios-install" | "denied" | "off" | "on";

function keyBytes(base64: string) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Where this device stands with alerts. */
export async function devicePushState(): Promise<{ state: State; sub: PushSubscription | null }> {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return { state: ios && !standalone ? "ios-install" : "unsupported", sub: null };
  }
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  const sub = await reg.pushManager.getSubscription();
  if (sub) return { state: "on", sub };
  if (Notification.permission === "denied") return { state: "denied", sub: null };
  return { state: "off", sub: null };
}

/** Turn alerts on or off for this device, with iPhone install steps where needed. */
export function PushSetup({ publicKey, appName = "the app" }: { publicKey: string | null; appName?: string }) {
  const [state, setState] = useState<State>("checking");
  const [sub, setSub] = useState<PushSubscription | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    devicePushState().then((r) => { setState(r.state); setSub(r.sub); }).catch(() => setState("unsupported"));
  }, []);

  const enable = () => start(async () => {
    setMsg(null);
    try {
      if (!publicKey) throw new Error("Alerts aren't set up on the server yet.");
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { setState(perm === "denied" ? "denied" : "off"); return; }
      const reg = await navigator.serviceWorker.ready;
      const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
      const r = await saveSubscription(JSON.parse(JSON.stringify(s)), navigator.userAgent);
      if (!r.ok) throw new Error(r.error);
      setSub(s); setState("on"); setMsg("Alerts are on for this device.");
    } catch (e) {
      setMsg((e as Error).message || "Couldn't turn alerts on.");
    }
  });
  const disable = () => start(async () => {
    setMsg(null);
    if (sub) { await removeSubscription(sub.endpoint); await sub.unsubscribe().catch(() => {}); }
    setSub(null); setState("off"); setMsg("Alerts are off for this device.");
  });
  const test = () => start(async () => {
    const r = await sendTestAlert();
    setMsg(r.ok ? `Test sent. ${r.message ?? ""}` : r.error);
  });

  return (
    <section className="card space-y-3 p-5">
      <h2 className="font-semibold text-forest-900">This device</h2>
      {state === "checking" && <p className="text-sm text-slate">Checking…</p>}
      {state === "ios-install" && (
        <div className="space-y-2 text-sm">
          <p className="font-semibold">On iPhone, add the app to your Home Screen first:</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>In Safari, tap the <b>Share</b> button (square with an arrow).</li>
            <li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>
            <li>Open <b>{appName}</b> from your Home Screen and come back to this page.</li>
          </ol>
        </div>
      )}
      {state === "unsupported" && <p className="text-sm text-slate">This browser can&apos;t receive alerts. Try Chrome or Safari, or on iPhone add the app to your Home Screen.</p>}
      {state === "denied" && <p className="text-sm text-slate">Alerts are blocked for this site. Turn them back on in your phone or browser settings (Notifications), then reload this page.</p>}
      {state === "off" && (
        <>
          <p className="text-sm text-slate">Get an alert when someone bets you, when it&apos;s time to sign your card, and when the organizer marks your entry fee or winnings paid.</p>
          <button className="btn-primary w-full" disabled={pending} onClick={enable}>{pending ? "Turning on…" : "🔔 Turn on alerts"}</button>
        </>
      )}
      {state === "on" && (
        <>
          <p className="rounded-xl bg-forest-50 px-3 py-2 text-sm font-semibold text-forest-800">🔔 Alerts are on for this device</p>
          <div className="grid grid-cols-2 gap-2">
            <button className="btn-outline text-sm" disabled={pending} onClick={test}>Send a test</button>
            <button className="btn-quiet border border-line text-sm" disabled={pending} onClick={disable}>Turn off</button>
          </div>
        </>
      )}
      {msg && <p role="status" className="text-sm font-semibold text-forest-700">{msg}</p>}
    </section>
  );
}
