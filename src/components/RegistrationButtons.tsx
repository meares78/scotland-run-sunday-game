"use client";

import { useState, useTransition } from "react";
import { registerForGame, withdrawFromGame, volunteerToOrganize, type ActionResult } from "@/app/(app)/actions";

export function ImInButton({ gameId, registered, open, size = "lg" }: { gameId: string; registered: boolean; open: boolean; size?: "lg" | "sm" }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: (id: string) => Promise<ActionResult>) =>
    start(async () => {
      setError(null);
      const r = await fn(gameId);
      if (!r.ok) setError(r.error);
    });

  if (!open) {
    return <p className="text-sm font-semibold text-slate">{registered ? "You're in. Registration is closed." : "Registration is closed."}</p>;
  }
  const cls = size === "lg" ? "w-full text-lg min-h-14" : "";
  return (
    <div className="space-y-2">
      {registered ? (
        <button className={`btn-outline ${cls}`} disabled={pending} onClick={() => run(withdrawFromGame)}>
          {pending ? "Withdrawing…" : "Withdraw"}
        </button>
      ) : (
        <button className={`btn-gold ${cls}`} disabled={pending} onClick={() => run(registerForGame)}>
          {pending ? "Signing you up…" : "I'm In"}
        </button>
      )}
      {error && <p role="alert" className="text-sm font-semibold text-birdie">{error}</p>}
    </div>
  );
}

export function OrganizeButton({ gameId }: { gameId: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  if (confirming) {
    return (
      <div className="rounded-xl bg-forest-50 p-3 text-sm">
        <p className="mb-2 font-semibold text-forest-900">Run this Sunday&apos;s game? You&apos;ll manage sign-ups, groups and final results.</p>
        <div className="flex gap-2">
          <button className="btn-primary min-h-11 px-4" disabled={pending}
            onClick={() => start(async () => { const r = await volunteerToOrganize(gameId); if (!r.ok) setError(r.error); setConfirming(false); })}>
            {pending ? "Saving…" : "Yes, I'll organize"}
          </button>
          <button className="btn-quiet min-h-11 px-4" onClick={() => setConfirming(false)}>Cancel</button>
        </div>
        {error && <p role="alert" className="mt-2 font-semibold text-birdie">{error}</p>}
      </div>
    );
  }
  return (
    <>
      <button className="text-sm font-semibold text-forest-700 underline underline-offset-4" onClick={() => setConfirming(true)}>
        Volunteer to organize
      </button>
      {error && <p role="alert" className="mt-1 text-sm font-semibold text-birdie">{error}</p>}
    </>
  );
}
