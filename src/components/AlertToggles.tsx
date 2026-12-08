"use client";

import { useOptimistic, useTransition } from "react";
import { setAlertCategory } from "@/app/(app)/notifications/actions";

const CATEGORIES = [
  { key: "bets", label: "Bets", help: "Someone offers you a bet, suggests different amounts, accepts or declines" },
  { key: "cards", label: "Sign your card", help: "Your scorekeeper submits your group's cards" },
  { key: "payments", label: "Payments", help: "The organizer marks your entry fee paid, or pays out your winnings" },
  { key: "exchange", label: "Betting exchange (play credits)", help: "Your offer is taken, expires, is voided, settles or goes under review" },
] as const;

/** Which kinds of alerts this golfer gets (applies to all their devices). */
export function AlertToggles({ prefs, isAdmin = false }: { prefs: Record<string, boolean>; isAdmin?: boolean }) {
  const [opt, set] = useOptimistic(prefs, (s, [k, v]: [string, boolean]) => ({ ...s, [k]: v }));
  const [, start] = useTransition();
  return (
    <section className="card divide-y divide-line">
      {[...CATEGORIES, ...(isAdmin ? [{ key: "members", label: "New members (admins)", help: "Someone creates an account, and what they enter on their profile" } as const] : [])].map((c) => {
        const on = opt[c.key] !== false;
        return (
          <label key={c.key} className="flex min-h-16 cursor-pointer items-center justify-between gap-3 px-4 py-3">
            <span>
              <span className="block font-semibold">{c.label}</span>
              <span className="block text-xs text-slate">{c.help}</span>
            </span>
            <input type="checkbox" role="switch" aria-label={`${c.label} alerts`} className="h-6 w-6 shrink-0 accent-forest-700" checked={on}
              onChange={(e) => { const v = e.target.checked; start(async () => { set([c.key, v]); await setAlertCategory(c.key, v); }); }} />
          </label>
        );
      })}
    </section>
  );
}
