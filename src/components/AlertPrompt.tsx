"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { devicePushState } from "./PushSetup";

const KEY = "alert-prompt-dismissed";

/** Home: nudge golfers who haven't turned on alerts on this device. Dismissable per device. */
export function AlertPrompt() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let dismissed = false;
    try { dismissed = localStorage.getItem(KEY) === "1"; } catch {}
    if (dismissed) return;
    devicePushState().then((r) => setShow(r.state === "off" || r.state === "ios-install")).catch(() => {});
  }, []);
  if (!show) return null;
  return (
    <div className="card flex items-center gap-3 p-4">
      <Link href="/notifications" className="min-w-0 flex-1">
        <span className="block font-semibold text-forest-900">🔔 Turn on alerts</span>
        <span className="block text-sm text-slate">Know right away when someone bets you or it&apos;s time to sign your card.</span>
      </Link>
      <button aria-label="Not now" className="h-10 w-10 shrink-0 rounded-full text-xl text-slate"
        onClick={() => { try { localStorage.setItem(KEY, "1"); } catch {} setShow(false); }}>×</button>
    </div>
  );
}
