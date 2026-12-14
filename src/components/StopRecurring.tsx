"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { stopRecurringBet } from "@/app/(app)/bets/actions";

/** Stop a weekly 1v1 bet (future weeks only), with a confirm step. */
export function StopRecurring({ standingId, otherFirst, compact = false }: { standingId: string; otherFirst: string; compact?: boolean }) {
  const [asking, setAsking] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  if (!asking) return <button type="button" onClick={() => setAsking(true)} className={compact ? "text-sm font-semibold text-birdie underline" : "btn-quiet w-full border border-line text-sm"}>Stop weekly bet</button>;
  return (
    <div className="space-y-2 rounded-xl border border-line bg-paper p-3 text-sm">
      <p>Stop the weekly bet with {otherFirst}? Any bet already on this week still stands; later weeks won&apos;t be set up.</p>
      <div className="flex gap-2">
        <button type="button" className="btn-primary min-h-10 flex-1 text-sm" disabled={pending} onClick={() => start(async () => {
          const r = await stopRecurringBet(standingId);
          if (!r.ok) setErr(r.error); else { setAsking(false); router.refresh(); }
        })}>{pending ? "Stopping…" : "Stop it"}</button>
        <button type="button" className="btn-quiet min-h-10 flex-1 border border-line text-sm" onClick={() => setAsking(false)}>Keep it</button>
      </div>
      {err && <p role="alert" className="font-semibold text-birdie">{err}</p>}
    </div>
  );
}
