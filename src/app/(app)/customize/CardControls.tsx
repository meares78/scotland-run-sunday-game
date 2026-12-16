"use client";

import { useState, useTransition } from "react";
import { hideCard, pinCard, setOrder } from "./actions";

/** Pin, move up or down, hide: one homepage card. Every change saves at once. */
export function CardControls({ cardKey, pinned, pinnable, dismissible, order, index, first }: {
  cardKey: string; pinned: boolean; pinnable: boolean; dismissible: boolean; order: string[]; index: number; first: boolean;
}) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) => start(async () => {
    setErr(null);
    const r = await fn();
    if (!r.ok) setErr(r.error ?? "That didn't save. Try again.");
  });
  const move = (dir: -1 | 1) => {
    const next = [...order];
    const j = index + dir;
    if (index < 0 || j < 0 || j >= next.length) return;
    [next[index], next[j]] = [next[j], next[index]];
    run(() => setOrder(next));
  };
  const btn = "min-h-10 flex-1 rounded-lg border border-line px-2 text-sm font-semibold text-forest-900 disabled:opacity-40";
  return (
    <div className="mt-3 space-y-1">
      <div className="flex gap-2" aria-busy={pending}>
        {pinnable && <button className={btn} disabled={pending} onClick={() => run(() => pinCard(cardKey, !pinned))} data-analytics={`personalization:${pinned ? "unpin" : "pin"}`}>{pinned ? "Unpin" : "📌 Pin"}</button>}
        {index >= 0 && <button className={btn} disabled={pending || index === 0 || first} onClick={() => move(-1)} aria-label="Move up">↑</button>}
        {index >= 0 && <button className={btn} disabled={pending || index === order.length - 1} onClick={() => move(1)} aria-label="Move down">↓</button>}
        {dismissible && <button className={btn} disabled={pending} onClick={() => run(() => hideCard(cardKey))}>Hide</button>}
      </div>
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
    </div>
  );
}
