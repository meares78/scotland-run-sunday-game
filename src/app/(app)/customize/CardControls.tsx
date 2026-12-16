"use client";

import { useState, useTransition } from "react";
import { hideCard, pinCard } from "./actions";

/** Keep at top, or hide: one homepage card. Every change saves at once. */
export function CardControls({ cardKey, pinned, pinnable, dismissible }: { cardKey: string; pinned: boolean; pinnable: boolean; dismissible: boolean }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  if (!pinnable && !dismissible) return null;
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) => start(async () => {
    setErr(null);
    const r = await fn();
    if (!r.ok) setErr(r.error ?? "That didn't save. Try again.");
  });
  const btn = "min-h-10 flex-1 rounded-lg border border-line px-2 text-sm font-semibold text-forest-900 disabled:opacity-40";
  return (
    <div className="mt-3 space-y-1">
      <div className="flex gap-2" aria-busy={pending}>
        {pinnable && <button className={btn} disabled={pending} onClick={() => run(() => pinCard(cardKey, !pinned))} data-analytics={`personalization:${pinned ? "unpin" : "pin"}`}>{pinned ? "Stop keeping at top" : "📌 Keep at top"}</button>}
        {dismissible && <button className={btn} disabled={pending} onClick={() => run(() => hideCard(cardKey))} data-analytics="personalization:hide">Hide</button>}
      </div>
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
    </div>
  );
}
