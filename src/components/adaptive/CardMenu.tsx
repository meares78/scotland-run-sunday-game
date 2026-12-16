"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { hideCard, pinCard } from "@/app/(app)/customize/actions";

/**
 * The ⋯ on a personalized homepage card: keep it at the top, hide it, or see why it's there.
 * Marked data-pz-ui so opening it isn't counted as a tap on the card.
 */
export function CardMenu({ cardKey, pinned, canPin, canHide, why }: { cardKey: string; pinned: boolean; canPin: boolean; canHide: boolean; why: string }) {
  const [open, setOpen] = useState(false);
  const [showWhy, setShowWhy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) => start(async () => {
    setErr(null);
    const r = await fn();
    if (r.ok) setOpen(false); else setErr(r.error ?? "That didn't save. Try again.");
  });
  const item = "flex min-h-11 w-full items-center rounded-lg px-3 text-left font-semibold text-forest-900 hover:bg-cream disabled:opacity-50";

  return (
    // an open menu sits above the cards below it (their own ⋯ buttons would otherwise show through)
    <div ref={box} data-pz-ui className={`absolute right-1 top-1 ${open ? "z-30" : "z-10"}`}>
      <button type="button" aria-label="Card options" aria-expanded={open} onClick={() => { setOpen(!open); setShowWhy(false); }}
        className="flex h-9 w-9 items-center justify-center rounded-full text-lg leading-none text-slate hover:bg-cream">⋯</button>
      {open && (
        <div role="menu" className="absolute right-0 top-10 w-64 rounded-xl border border-line bg-paper p-1 shadow-lg">
          {canPin && (
            <button role="menuitem" className={item} disabled={pending} onClick={() => run(() => pinCard(cardKey, !pinned))} data-analytics={`personalization:${pinned ? "unpin" : "pin"}`}>
              {pinned ? "Stop keeping at top" : "📌 Keep at top"}
            </button>
          )}
          {canHide && (
            <button role="menuitem" className={item} disabled={pending} onClick={() => run(() => hideCard(cardKey))} data-analytics="personalization:hide">
              Hide this card
            </button>
          )}
          <button role="menuitem" className={item} onClick={() => setShowWhy(!showWhy)} aria-expanded={showWhy} data-analytics="personalization:why">
            Why is this here?
          </button>
          {showWhy && <p className="px-3 pb-2 text-sm text-slate">{why}</p>}
          {err && <p role="alert" className="px-3 pb-2 text-sm text-red-700">{err}</p>}
          <Link href="/customize" className="block border-t border-line px-3 py-2 text-sm text-slate underline">Homepage settings</Link>
        </div>
      )}
    </div>
  );
}

/** Shown once, the first time a golfer gets the personalized homepage. */
export function IntroNote({ onDismiss }: { onDismiss: () => Promise<unknown> }) {
  const [gone, setGone] = useState(false);
  const [pending, start] = useTransition();
  if (gone) return null;
  return (
    <div className="card relative border-forest-700 bg-forest-50 p-4 pr-12">
      <p className="font-semibold text-forest-900">Home now puts what you need first</p>
      <p className="mt-1 text-sm text-forest-900">A card to sign, your tee time, sign-ups about to close: they move to the top when they matter. Tap ⋯ on a card to keep it at the top or hide it.</p>
      <button type="button" aria-label="Got it" disabled={pending} onClick={() => start(async () => { setGone(true); await onDismiss(); })}
        className="absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-full text-slate hover:bg-paper">✕</button>
    </div>
  );
}
