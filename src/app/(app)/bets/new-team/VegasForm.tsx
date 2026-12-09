"use client";

import { useUnits } from "@/components/Units";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { counterVegas, proposeVegasBet } from "../actions";

/** Amount per point for a Vegas bet (offer or counter-offer). */
export function VegasForm({ mode, gameId, team, betId, initial = 0.25 }: {
  mode: "offer" | "counter"; gameId?: string; betId?: string; initial?: number;
  team?: { partnerId: string; opponentIds: [string, string] };
}) {
  const router = useRouter();
  const u = useUnits();
  const [perPoint, setPerPoint] = useState(String(initial));
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const v = Number(perPoint);
  const ready = mode === "counter" || (team && team.partnerId && team.opponentIds[0] && team.opponentIds[1]);
  const submit = () => start(async () => {
    setErr(null);
    const r = mode === "counter" ? await counterVegas(betId!, v) : await proposeVegasBet(gameId!, team!.partnerId, team!.opponentIds, v, note);
    if (!r.ok) { setErr(r.error ?? "Couldn't send"); return; }
    if (mode === "counter") router.refresh(); else router.push(`/bets/${r.id}`);
  });
  return (
    <div className="space-y-3">
      <label className="block">
        <span className="label">Per point, per person</span>
        <span className="flex items-center gap-2">
          {u.prefix && <span className="text-xl font-semibold">{u.prefix}</span>}
          <input className="field" type="number" inputMode="decimal" min={0.01} step={0.05} value={perPoint} onChange={(e) => setPerPoint(e.target.value)} aria-label={u.credits ? "Credits per point" : "Dollars per point"} />
          {u.suffix && <span className="text-sm font-semibold text-slate">{u.suffix}</span>}
        </span>
      </label>
      <div className="flex gap-2">
        {[0.1, 0.25, 0.5, 1].map((x) => (
          <button key={x} type="button" onClick={() => setPerPoint(String(x))}
            className={`flex-1 rounded-xl border-2 py-2 text-sm font-semibold ${v === x ? "border-forest-700 bg-forest-50" : "border-line"}`}>{u.credits ? String(x) : x < 1 ? `${x * 100}¢` : `$${x}`}</button>
        ))}
      </div>
      {v > 0 && (
        <p className="rounded-xl bg-cream p-3 text-sm text-slate">
          A 10-point hole is <b className="text-charcoal">{u.whole(v * 10, 2)}</b>; a birdie flip can be 30+ points
          (<b className="text-charcoal">{u.whole(v * 31, 2)}</b> for 31). Each player on the losing team {u.credits ? "gives" : "pays"} one winner the total.
        </p>
      )}
      {mode === "offer" && (
        <label className="block"><span className="label">Note (optional)</span>
          <input className="field" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Vegas, quarter a point?" /></label>
      )}
      {err && <p role="alert" className="text-sm font-semibold text-bogey">{err}</p>}
      <button className="btn-primary min-h-14 w-full text-lg" disabled={pending || !ready || !(v > 0)} onClick={submit}>
        {pending ? "Sending…" : mode === "offer" ? "Send Vegas bet" : "Suggest this amount to everyone"}
      </button>
    </div>
  );
}
