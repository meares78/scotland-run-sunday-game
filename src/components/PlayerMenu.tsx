"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

export type BetOption =
  | { kind: "bet"; href: string }
  | { kind: "existing"; href: string; label: string }
  | { kind: "unavailable"; reason: string };

/**
 * A golfer row on Who's playing. Press and hold (touch) or right-click / click and hold (mouse)
 * opens a menu with "Bet this player" (1v1) and 2v2 better-ball options. The ⋯ button opens the same menu.
 */
export function PlayerRow({ children, name, bet, team, betsHref, isMe, highlight = false }: {
  /** Shade the row (e.g. entry fee paid). */
  highlight?: boolean;
  children: React.ReactNode; name: string; bet: BetOption; betsHref: string; isMe: boolean;
  /** 2v2 better ball: start a team bet with this golfer as your partner, or as an opponent. */
  team?: { partner: string; against: string };
}) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const cancel = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  useEffect(() => cancel, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (isMe) return <li className={`flex min-h-14 items-center gap-3 px-4 ${highlight ? "bg-forest-100" : ""}`}>{children}</li>;

  return (
    <li
      className={`flex min-h-14 select-none items-center gap-3 px-4 [-webkit-touch-callout:none] ${highlight ? "bg-forest-100" : ""}`}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest("a,button")) return;
        start.current = { x: e.clientX, y: e.clientY };
        cancel();
        timer.current = setTimeout(() => { setOpen(true); navigator.vibrate?.(10); }, 500);
      }}
      onPointerMove={(e) => {
        if (start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 10) cancel();
      }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onContextMenu={(e) => { e.preventDefault(); cancel(); setOpen(true); }}
    >
      {children}
      <button type="button" aria-label={`Options for ${name}`} aria-haspopup="dialog" onClick={() => setOpen(true)}
        className="-mr-2 flex h-10 w-8 shrink-0 items-center justify-center rounded-lg text-xl text-slate">⋯</button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={() => setOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label={name} className="w-full max-w-md rounded-t-2xl bg-paper p-4 pb-[calc(env(safe-area-inset-bottom)+16px)] sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}>
            <p className="mb-3 text-center font-display text-xl text-forest-900">{name}</p>
            <div className="space-y-2">
              {bet.kind === "bet" && <Link href={bet.href} className="btn-primary w-full" autoFocus>🤝 Bet this player</Link>}
              {bet.kind === "existing" && <Link href={bet.href} className="btn-primary w-full" autoFocus>{bet.label}</Link>}
              {bet.kind === "unavailable" && <p className="rounded-xl bg-cream p-3 text-center text-sm text-slate">🤝 {bet.reason}</p>}
              {team && (
                <div className="grid grid-cols-2 gap-2">
                  <Link href={team.partner} className="btn-outline text-sm">👥 Partner up (2v2 / Vegas)</Link>
                  <Link href={team.against} className="btn-outline text-sm">2v2 against them</Link>
                </div>
              )}
              <Link href={betsHref} className="btn-outline w-full">See their bets</Link>
              <button className="btn-quiet w-full" onClick={() => setOpen(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </li>
  );
}
