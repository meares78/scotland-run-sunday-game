"use client";

import { useEffect, useState } from "react";
import { analytics } from "@/lib/analytics/client";
import type { QueuedEvent } from "@/lib/analytics/queue";

/**
 * Development-only event viewer. Never on the live site. Turn on with ?analytics_debug=1 (off with =0).
 */
export function AnalyticsDebugger() {
  const [on] = useState(() => {
    if (process.env.NEXT_PUBLIC_VERCEL_ENV === "production" || typeof window === "undefined") return false;
    try {
      const q = new URLSearchParams(location.search).get("analytics_debug");
      if (q === "1") localStorage.setItem("mg_adebug", "1");
      if (q === "0") localStorage.removeItem("mg_adebug");
      return localStorage.getItem("mg_adebug") === "1";
    } catch { return false; }
  });
  const [events, setEvents] = useState<QueuedEvent[]>([]);
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (!on) return;
    return analytics.subscribe((e) => setEvents((x) => [e, ...x].slice(0, 30)));
  }, [on]);
  if (!on) return null;
  return (
    <div className="fixed bottom-20 right-2 z-50 w-80 max-w-[95vw] rounded-lg bg-black/85 p-2 font-mono text-[11px] text-white shadow-lg">
      <button className="mb-1 w-full text-left font-bold" onClick={() => setOpen(!open)}>Analytics debugger ({events.length}) {open ? "–" : "+"}</button>
      {open && (
        <ul className="max-h-72 space-y-1 overflow-auto">
          {events.map((e) => (
            <li key={e.event_id} className="border-t border-white/20 pt-1">
              <b>{e.event_name}</b> <span className="opacity-70">{e.event_ts.slice(11, 19)}</span>
              {e.screen_name && <div className="opacity-80">screen: {e.screen_name}{e.previous_screen ? ` ← ${e.previous_screen}` : ""}</div>}
              {e.props && Object.keys(e.props).length > 0 && <div className="break-all opacity-80">{JSON.stringify(e.props)}</div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
