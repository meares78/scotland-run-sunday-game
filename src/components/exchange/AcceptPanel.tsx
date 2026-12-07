"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { acceptOffer, cancelOffer } from "@/app/(app)/exchange/actions";
import { fmtCredits, fmtOdds } from "@/engine/odds";

/** Take the other side of an offer, after a confirm step that spells everything out. */
export function AcceptPanel({ offerId, odds, stake, takerRisk, creatorName, creatorPick, yourPick, marketLabel, rules }: {
  offerId: string; odds: number; stake: number; takerRisk: number; creatorName: string; creatorPick: string; yourPick: string;
  marketLabel: string; rules: string[];
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!confirming) return <button className="btn-primary w-full" onClick={() => setConfirming(true)}>Take the other side</button>;
  return (
    <section className="card space-y-3 border-2 border-forest-700 p-5">
      <p className="eyebrow">Confirm</p>
      <p className="font-display text-xl text-forest-900">You back {yourPick} in the {marketLabel}</p>
      <ul className="space-y-1 text-sm">
        <li>{creatorName} backs <b>{creatorPick}</b> at {fmtOdds(odds)}.</li>
        <li>You back <b>{yourPick}</b>: you risk <b>{fmtCredits(takerRisk)}</b> to win <b>{fmtCredits(stake)}</b>.</li>
        <li>If {creatorPick} wins: you −{fmtCredits(takerRisk)}, {creatorName} +{fmtCredits(takerRisk)}.</li>
        <li>If {yourPick} wins: you +{fmtCredits(stake)}, {creatorName} −{fmtCredits(stake)}.</li>
      </ul>
      <ul className="list-disc space-y-1 pl-5 text-xs text-slate">{rules.map((r) => <li key={r}>{r}</li>)}</ul>
      <p className="text-xs text-slate">These terms are locked once you accept. Neither of you can change or cancel it.</p>
      {err && <p role="alert" className="text-sm font-semibold text-bogey">{err}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button className="btn-quiet border border-line" disabled={pending} onClick={() => setConfirming(false)}>Back</button>
        <button className="btn-primary" disabled={pending} onClick={() => start(async () => {
          setErr(null);
          const r = await acceptOffer(offerId, odds, stake, takerRisk);
          if (!r.ok) { setErr(r.error); return; }
          setConfirming(false); router.refresh();
        })}>{pending ? "Accepting…" : "Accept"}</button>
      </div>
    </section>
  );
}

export function CancelOfferButton({ offerId }: { offerId: string }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="space-y-1">
      <button className="btn-quiet w-full border border-line" disabled={pending} onClick={() => start(async () => {
        const r = await cancelOffer(offerId);
        if (!r.ok) setErr(r.error); else router.refresh();
      })}>{pending ? "Cancelling…" : "Cancel this offer"}</button>
      <p className="text-center text-xs text-slate">Want different odds or stake? Cancel it and make a new one.</p>
      {err && <p role="alert" className="text-sm font-semibold text-bogey">{err}</p>}
    </div>
  );
}
