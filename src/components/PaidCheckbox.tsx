"use client";

import { useOptimistic, useState, useTransition } from "react";
import { setEntryPaid, setPaidOut } from "@/app/(app)/gameActions";
import { useUnits } from "./Units";

/** Organizer-only checkbox: entry fee paid, or winnings paid out. Saves on tap. */
export function PaidCheckbox({ gameId, golferId, name, kind, checked }: {
  gameId: string; golferId: string; name: string; kind: "entry" | "payout"; checked: boolean;
}) {
  const [optimistic, setOptimistic] = useOptimistic(checked);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const u = useUnits();
  if (u.credits) return null;   // play credits: nothing is paid
  const label = kind === "entry" ? `Entry fee paid: ${name}` : `Paid out: ${name}`;
  return (
    <label className="relative flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center" title={error ?? label}>
      <input type="checkbox" aria-label={label} className="h-6 w-6 cursor-pointer accent-forest-700" checked={optimistic} disabled={pending}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          const next = e.target.checked;
          setError(null);
          start(async () => {
            setOptimistic(next);
            const r = await (kind === "entry" ? setEntryPaid : setPaidOut)(gameId, golferId, next);
            if (!r.ok) setError(r.error ?? "Couldn't save");
          });
        }} />
      {error && <span role="alert" className="absolute right-0 top-full z-10 w-40 rounded bg-bogey px-2 py-1 text-xs text-white">{error}</span>}
    </label>
  );
}
