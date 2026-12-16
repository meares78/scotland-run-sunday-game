"use client";

import { useEffect } from "react";
import { analytics } from "@/lib/analytics/client";
import { ImpressionTimer, isTask } from "@/lib/analytics/personalization";

/**
 * Measures a personalized screen: that the decision was applied, which components were actually seen (half visible
 * for a second), which were tapped, and the tasks those taps started. Components are marked with data-pz (key),
 * data-pz-pos (position) and, when a tap starts a task, data-pz-task. Never blocks or changes the screen.
 */
export function HomeTracker({ decisionId, configVersion, surface = "home" }: { decisionId: string; configVersion: number | null; surface?: string }) {
  useEffect(() => {
    try {
      analytics.track("personalization_decision_applied", { decision_id: decisionId, surface, ...(configVersion != null ? { config_version: String(configVersion) } : {}) });
      const timer = new ImpressionTimer();
      const els = new Map<string, Element>();
      document.querySelectorAll("[data-pz]").forEach((el) => els.set(el.getAttribute("data-pz")!, el));
      const report = (keys: string[]) => {
        for (const k of keys) {
          const el = els.get(k);
          analytics.track("personalization_component_impression", { decision_id: decisionId, component: k, position: Number(el?.getAttribute("data-pz-pos") ?? 0) });
        }
      };
      const io = "IntersectionObserver" in window ? new IntersectionObserver((entries) => {
        const now = Date.now();
        for (const e of entries) {
          const k = e.target.getAttribute("data-pz");
          // an element with no size (a card that chose not to render) is never "seen"
          if (k) report(timer.update(k, e.boundingClientRect.height > 0 ? e.intersectionRatio : 0, now));
        }
      }, { threshold: [0, 0.5, 1] }) : null;
      els.forEach((el) => io?.observe(el));
      const tick = window.setInterval(() => { if (document.visibilityState === "visible") report(timer.tick(Date.now())); }, 250);
      const onVisibility = () => { if (document.visibilityState === "hidden") timer.hideAll(); };
      const onClick = (ev: MouseEvent) => {
        const t = ev.target as Element | null;
        if (t?.closest("[data-pz-ui]")) return;           // the card's own ⋯ menu isn't a tap on the card
        const el = t?.closest("[data-pz]");
        if (!el) return;
        const component = el.getAttribute("data-pz")!;
        const position = Number(el.getAttribute("data-pz-pos") ?? 0);
        analytics.track("personalization_component_clicked", { decision_id: decisionId, component, position });
        const task = el.getAttribute("data-pz-task");
        if (isTask(task)) analytics.track("personalization_task_started", { task, decision_id: decisionId, component }, { workflow_id: crypto.randomUUID?.() });
      };
      document.addEventListener("visibilitychange", onVisibility);
      document.addEventListener("click", onClick, { capture: true });
      return () => {
        io?.disconnect();
        window.clearInterval(tick);
        document.removeEventListener("visibilitychange", onVisibility);
        document.removeEventListener("click", onClick, { capture: true });
      };
    } catch { /* measurement never breaks the screen */ }
  }, [decisionId, configVersion, surface]);
  return null;
}

/** The standard homepage was shown to someone who could have had a personalized one (their choice, an error or a timeout). */
export function FallbackReporter({ reason, surface = "home" }: { reason: "user_off" | "engine_error" | "timeout"; surface?: string }) {
  useEffect(() => { analytics.track("personalization_fallback_used", { reason, surface }); }, [reason, surface]);
  return null;
}
