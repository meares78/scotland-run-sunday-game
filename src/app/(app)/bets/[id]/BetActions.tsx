"use client";

import { useState, useTransition } from "react";
import { respondToBet, type BetAmounts, type LeoAmounts } from "../actions";
import { BetForm } from "../BetForm";
import { VegasForm } from "../new-team/VegasForm";

export function BetActions({ betId, myTurn, canCancel, canVoid, current, leo, strokeNote, otherFirst, team = false, vegasPoint }: {
  betId: string; myTurn: boolean; canCancel: boolean; canVoid: boolean; current: BetAmounts;
  /** Leo: its amounts (a counter stays a Leo). */
  leo?: LeoAmounts;
  strokeNote: { net: string; gross: string }; otherFirst: string; team?: boolean;
  /** Vegas: current amount per point (counter-offers change only this). */
  vegasPoint?: number;
}) {
  const [pending, start] = useTransition();
  const [mode, setMode] = useState<"idle" | "counter" | "confirm-void">("idle");
  const [err, setErr] = useState<string | null>(null);
  const run = (a: "accept" | "decline" | "cancel") =>
    start(async () => { setErr(null); const r = await respondToBet(betId, a); if (!r.ok) setErr(r.error); });

  if (mode === "counter") {
    return (
      <section className="card space-y-3 p-5">
        <h2 className="font-semibold text-forest-900">Suggest different amounts</h2>
        {team && <p className="text-sm text-slate">Everyone else in the bet will need to accept the new amounts.</p>}
        {vegasPoint != null
          ? <VegasForm mode="counter" betId={betId} initial={vegasPoint} />
          : <BetForm mode="counter" betId={betId} initial={current} initialLeo={leo} strokeNote={strokeNote} opponentFirst={otherFirst} />}
        <button className="btn-quiet w-full" onClick={() => setMode("idle")}>Back</button>
      </section>
    );
  }
  return (
    <section className="space-y-2">
      {myTurn && (
        <>
          <button className="btn-primary min-h-14 w-full text-lg" disabled={pending} onClick={() => run("accept")}>{pending ? "…" : "✓ Accept bet"}</button>
          <div className="grid grid-cols-2 gap-2">
            <button className="btn-outline" disabled={pending} onClick={() => setMode("counter")}>Suggest amounts</button>
            <button className="btn-quiet border border-line" disabled={pending} onClick={() => run("decline")}>Decline</button>
          </div>
        </>
      )}
      {canCancel && !myTurn && (
        <button className="btn-quiet w-full border border-line" disabled={pending} onClick={() => run("cancel")}>{team ? "Call off this offer" : "Withdraw this offer"}</button>
      )}
      {canVoid && (mode === "confirm-void" ? (
        <div className="rounded-xl bg-cream p-3 text-sm">
          <p className="mb-2 font-semibold">Void this bet for {team ? "all four golfers" : "both golfers"}? (Organizer/admin)</p>
          <div className="flex gap-2">
            <button className="btn-primary min-h-11 px-4" disabled={pending} onClick={() => run("cancel")}>Void it</button>
            <button className="btn-quiet min-h-11 px-4" onClick={() => setMode("idle")}>Keep it</button>
          </div>
        </div>
      ) : (
        <button className="btn-quiet w-full text-sm" onClick={() => setMode("confirm-void")}>Void bet (organizer/admin)</button>
      ))}
      {err && <p role="alert" className="text-sm font-semibold text-birdie">{err}</p>}
    </section>
  );
}
