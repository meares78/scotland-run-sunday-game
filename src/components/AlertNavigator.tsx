"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { analytics } from "@/lib/analytics/client";

/** Opens the screen an alert points to (the service worker can't navigate iPhone home-screen apps itself). */
export function AlertNavigator() {
  const router = useRouter();
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const sw = navigator.serviceWorker;
    // keep the service worker current (picks up fixes without reinstalling the app)
    sw.register("/sw.js", { scope: "/", updateViaCache: "none" }).then((r) => r.update()).catch(() => {});
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; path?: string };
      if (d?.type === "navigate" && d.path?.startsWith("/")) {
        analytics.setEntry("push");
        router.push(d.path);
        sw.controller?.postMessage({ type: "nav-done" });
      }
    };
    sw.addEventListener("message", onMessage);
    const ask = () => sw.controller?.postMessage({ type: "pending-nav?" });
    if (sw.controller) ask(); else sw.ready.then(() => setTimeout(ask, 300));
    const onVisible = () => { if (document.visibilityState === "visible") ask(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { sw.removeEventListener("message", onMessage); document.removeEventListener("visibilitychange", onVisible); };
  }, [router]);
  return null;
}
