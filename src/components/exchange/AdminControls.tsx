"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { adminRecordResults, adminResettleOffer, adminVoidOffer, saveExchangeSettings } from "@/app/(app)/exchange/actions";

type Settings = { enabled: boolean; markets: Record<string, boolean>; max_stake: number; max_exposure: number; min_odds: number; max_odds: number; lock_time: string };

function useRun() {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) => start(async () => {
    setMsg(null);
    const r = await fn();
    setMsg({ ok: r.ok, text: r.ok ? r.message ?? "Done." : r.error ?? "Failed." });
    if (r.ok) router.refresh();
  });
  return { msg, pending, run };
}
const Msg = ({ m }: { m: { ok: boolean; text: string } | null }) => m && <p role="status" className={`text-sm font-semibold ${m.ok ? "text-forest-700" : "text-bogey"}`}>{m.text}</p>;

export function ExchangeSettingsForm({ s }: { s: Settings }) {
  const [v, setV] = useState({ ...s, lock_time: s.lock_time.slice(0, 5) });
  const [reason, setReason] = useState("");
  const { msg, pending, run } = useRun();
  const num = (k: "max_stake" | "max_exposure" | "min_odds" | "max_odds", label: string) => (
    <label className="block"><span className="label">{label}</span>
      <input className="field" type="number" value={v[k]} onChange={(e) => setV({ ...v, [k]: Number(e.target.value) })} aria-label={label} /></label>
  );
  return (
    <section className="card space-y-3 p-5">
      <label className="flex items-center justify-between gap-3">
        <span><span className="block font-semibold">Exchange switched on</span><span className="block text-xs text-slate">Off hides the exchange and blocks all activity.</span></span>
        <input type="checkbox" role="switch" aria-label="Exchange switched on" className="h-6 w-6 accent-forest-700" checked={v.enabled} onChange={(e) => setV({ ...v, enabled: e.target.checked })} />
      </label>
      <div>
        <span className="label">Markets (switch one off to suspend it)</span>
        {(["overall", "front", "back", "vegas"] as const).map((m) => (
          <label key={m} className="flex items-center justify-between py-1 text-sm">
            <span>{m === "overall" ? "Overall 18 winner (Nassau)" : m === "front" ? "Front 9 winner (Nassau)" : m === "back" ? "Back 9 winner (Nassau)" : "Vegas winner (Vegas bets)"}</span>
            <input type="checkbox" role="switch" aria-label={`${m} market`} className="h-5 w-5 accent-forest-700" checked={Boolean(v.markets[m])} onChange={(e) => setV({ ...v, markets: { ...v.markets, [m]: e.target.checked } })} />
          </label>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {num("max_stake", "Max credits per side, per offer")}
        {num("max_exposure", "Max credits at risk per golfer")}
        {num("min_odds", "Lowest odds (e.g. -500)")}
        {num("max_odds", "Highest odds (e.g. 500)")}
      </div>
      <label className="block"><span className="label">Game-day cutoff (Eastern)</span>
        <input className="field" type="time" value={v.lock_time} onChange={(e) => setV({ ...v, lock_time: e.target.value })} aria-label="Game-day cutoff" /></label>
      <label className="block"><span className="label">Reason for the change (kept in the log)</span>
        <input className="field" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Opening the exchange for testing" /></label>
      <button className="btn-primary w-full" disabled={pending} onClick={() => run(() => saveExchangeSettings({
        enabled: v.enabled, markets: v.markets, max_stake: v.max_stake, max_exposure: v.max_exposure, min_odds: v.min_odds, max_odds: v.max_odds, lock_time: v.lock_time,
      }, reason))}>{pending ? "Saving…" : "Save settings"}</button>
      <Msg m={msg} />
    </section>
  );
}

export function OfferAdminActions({ offerId, canResettle }: { offerId: string; canResettle: boolean }) {
  const [reason, setReason] = useState("");
  const { msg, pending, run } = useRun();
  return (
    <div className="space-y-2">
      <input className="field min-h-10 py-1 text-sm" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required, kept in the log)" aria-label="Reason" />
      <div className="grid grid-cols-2 gap-2">
        <button className="btn-quiet border border-line text-sm" disabled={pending || !reason.trim()} onClick={() => run(() => adminVoidOffer(offerId, reason))}>Void offer</button>
        {canResettle && <button className="btn-outline text-sm" disabled={pending || !reason.trim()} onClick={() => run(() => adminResettleOffer(offerId, reason))}>Re-settle from corrected result</button>}
      </div>
      <Msg m={msg} />
    </div>
  );
}

export function RecordResultsButton({ gameId, label }: { gameId: string; label: string }) {
  const { msg, pending, run } = useRun();
  return (
    <div className="flex items-center justify-between gap-2 px-4 py-2 text-sm">
      <span>{label}</span>
      <button className="btn-outline min-h-10 px-3 text-sm" disabled={pending} onClick={() => run(() => adminRecordResults(gameId))}>{pending ? "Recording…" : "Record / re-check results"}</button>
      <Msg m={msg} />
    </div>
  );
}
