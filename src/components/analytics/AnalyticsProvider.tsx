"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { analytics } from "@/lib/analytics/client";
import { groupMessage } from "@/lib/analytics/registry";
import { AnalyticsDebugger } from "./AnalyticsDebugger";

const SLOW_MS = 3000;

/** Mounted once for the whole app: screens, sessions, errors, load times, repeated taps, feature taps. */
export function AnalyticsProvider() {
  const pathname = usePathname();
  const navStart = useRef<number | null>(null);

  useEffect(() => {
    analytics.start();
    try {
      // first load (navigation timing)
      const report = () => {
        const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
        if (nav && nav.loadEventEnd > 0) analytics.track("application_loaded", { load_ms: nav.loadEventEnd, ttfb_ms: nav.responseStart });
      };
      if (document.readyState === "complete") setTimeout(report, 0); else window.addEventListener("load", () => setTimeout(report, 0), { once: true });

      // sign-in confirmed by the server (it leaves a one-time marker)
      if (document.cookie.includes("mg_li=1")) {
        analytics.track("login_succeeded", {});
        document.cookie = "mg_li=; Max-Age=0; path=/";
      }

      const onError = (e: ErrorEvent) => analytics.error("error", groupMessage(e.message || "unknown"));
      const onRejection = (e: PromiseRejectionEvent) => analytics.error("promise", groupMessage(String((e.reason as Error)?.message ?? e.reason ?? "unknown")));
      window.addEventListener("error", onError);
      window.addEventListener("unhandledrejection", onRejection);

      // link taps start the clock for the next screen; four taps on one control within a second is frustration
      let last: { target: string; at: number; n: number } | null = null;
      const onDown = (e: PointerEvent) => {
        const el = (e.target as Element | null)?.closest("a,button,[role=tab],[data-analytics]");
        if (!el) return;
        if (el.tagName === "A") navStart.current = performance.now();
        const target = el.getAttribute("data-analytics") ?? `${el.tagName.toLowerCase()}${el.getAttribute("role") ? ":" + el.getAttribute("role") : ""}`;
        const now = performance.now();
        if (last && last.target === target && now - last.at < 1000) {
          last.n++;
          if (last.n === 4) analytics.track("repeated_interaction_detected", { target });
        } else last = { target, at: now, n: 1 };
      };
      // <button data-analytics="live_leaderboard:tab_net"> records a feature tap;
      // <nav data-entry="tab_bar"> marks how the next screen is reached (see lib/analytics/entry.ts)
      const onClick = (e: MouseEvent) => {
        const via = (e.target as Element | null)?.closest("[data-entry]")?.getAttribute("data-entry");
        if (via) analytics.setEntry(via);
        const el = (e.target as Element | null)?.closest("[data-analytics]");
        const v = el?.getAttribute("data-analytics");
        if (v && v.includes(":")) { const [f, a] = v.split(":"); analytics.featureUsed(f, a); }
      };
      window.addEventListener("pointerdown", onDown, { capture: true, passive: true });
      window.addEventListener("click", onClick, { capture: true });
      return () => {
        window.removeEventListener("error", onError);
        window.removeEventListener("unhandledrejection", onRejection);
        window.removeEventListener("pointerdown", onDown, { capture: true });
        window.removeEventListener("click", onClick, { capture: true });
      };
    } catch { /* never breaks the app */ }
  }, []);

  useEffect(() => {
    analytics.screen(pathname);
    if (navStart.current != null) {
      const ms = performance.now() - navStart.current;
      navStart.current = null;
      if (ms > SLOW_MS) analytics.track("slow_screen_load", { load_ms: ms });
    }
  }, [pathname]);

  return <AnalyticsDebugger />;
}

/** Tells the collector which club is on screen (the server checks the golfer belongs to it). */
export function AnalyticsClub({ id }: { id: string | null }) {
  useEffect(() => { analytics.setClub(id); }, [id]);
  return null;
}
