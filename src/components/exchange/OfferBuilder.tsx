"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createOffer } from "@/app/(app)/exchange/actions";
import { fmtCredits, fmtOdds, oddsError, quote, stakeError } from "@/engine/odds";

type Market = "front" | "back" | "overall";

/** Make an offer: market, side, stake and odds, with the exact play-credit outcomes, then a confirm step. */
export function OfferBuilder({ betId, matchLabel, sides, markets, limits, rules }: {
  betId: string; matchLabel: string; sides: { a: string; b: string };
  markets: { key: Market; label: string; definition: string }[];
  limits: { maxStake: number; minOdds: number; maxOdds: number };
  rules: string[];
}) {
  const router = useRouter();
  const [market, setMarket] = useState<Market>(markets[0]?.key ?? "overall");
  const [pick, setPick] = useState<"a" | "b" | null>(null);
  const [sign, setSign] = useState<1 | -1>(1);
  const [oddsAbs, setOddsAbs] = useState("110");
  const [stakeText, setStakeText] = useState("20");
  const [confirming, setConfirming] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const odds = sign * Number(oddsAbs);
  const stake = Number(stakeText);
  let problem = !pick ? "Pick who you think will win." : oddsError(odds, { min: limits.minOdds, max: limits.maxOdds }) ?? stakeError(stake, limits.maxStake);
  let q = null;
  if (!problem) {
    try { q = quote(stake, odds); if (q.takerRisk > limits.maxStake) problem = `The other side would risk ${q.takerRisk} credits; the most per side is ${limits.maxStake}. Lower your stake or odds.`; }
    catch (e) { problem = (e as Error).message; }
  }
  const mine = pick ? sides[pick] : "";
  const theirs = pick ? sides[pick === "a" ? "b" : "a"] : "";
  const m = markets.find((x) => x.key === market)!;

  const publish = () => start(async () => {
    setErr(null);
    const r = await createOffer(betId, market, pick!, odds, stake);
    if (!r.ok) { setErr(r.error); setConfirming(false); return; }
    router.push(`/exchange/offer/${r.id}`);
  });

  const outcomes = q && (
    <table className="w-full text-sm">
      <thead className="text-left text-xs text-slate"><tr><th className="py-1">If…</th><th>You</th><th>Whoever takes it</th></tr></thead>
      <tbody>
        <tr className="border-t border-line"><td className="py-1.5">{mine} wins</td><td className="font-semibold text-forest-700">+{fmtCredits(q.creatorProfit)}</td><td>−{fmtCredits(q.takerRisk)}</td></tr>
        <tr className="border-t border-line"><td className="py-1.5">{theirs} wins</td><td>−{fmtCredits(q.stake)}</td><td className="font-semibold text-forest-700">+{fmtCredits(q.takerProfit)}</td></tr>
        <tr className="border-t border-line"><td className="py-1.5">Tie / no result</td><td>0</td><td>0</td></tr>
      </tbody>
    </table>
  );

  if (confirming && q && pick) {
    return (
      <section className="card space-y-3 p-5">
        <p className="eyebrow">Check before publishing</p>
        <h2 className="font-display text-2xl text-forest-900">{mine} to win the {m.label.replace(" winner", "")} at {fmtOdds(odds)}</h2>
        <p className="text-sm text-slate">{matchLabel}</p>
        <p className="text-sm">You risk <b>{fmtCredits(q.stake)}</b> to win <b>{fmtCredits(q.creatorProfit)}</b>. Whoever takes it backs <b>{theirs}</b>: they risk {fmtCredits(q.takerRisk)} to win {fmtCredits(q.takerProfit)} (about {fmtOdds(q.takerOdds)}).</p>
        {outcomes}
        <p className="text-xs text-slate">{m.definition}</p>
        <RulesList rules={rules} />
        <p className="text-xs text-slate">Once someone takes it, neither of you can change or cancel it. Until then you can cancel it.</p>
        {err && <p role="alert" className="text-sm font-semibold text-bogey">{err}</p>}
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-quiet border border-line" disabled={pending} onClick={() => setConfirming(false)}>Back</button>
          <button className="btn-primary" disabled={pending} onClick={publish}>{pending ? "Publishing…" : "Publish offer"}</button>
        </div>
      </section>
    );
  }

  return (
    <section className="card space-y-4 p-5">
      <div>
        <span className="label">Market</span>
        <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${markets.length}, minmax(0, 1fr))` }}>
          {markets.map((x) => (
            <button key={x.key} type="button" aria-pressed={market === x.key} onClick={() => setMarket(x.key)}
              className={`rounded-xl border-2 px-2 py-2 text-sm font-semibold ${market === x.key ? "border-forest-700 bg-forest-50" : "border-line"}`}>{x.label.replace(" winner", "")}</button>
          ))}
        </div>
        <p className="mt-1 text-xs text-slate">{m.definition}</p>
      </div>
      <div>
        <span className="label">Who wins?</span>
        <div className="grid grid-cols-2 gap-2">
          {(["a", "b"] as const).map((s) => (
            <button key={s} type="button" aria-pressed={pick === s} onClick={() => setPick(s)}
              className={`min-h-14 rounded-xl border-2 px-2 font-semibold ${pick === s ? "border-forest-700 bg-forest-50 text-forest-900" : "border-line"}`}>{sides[s]}</button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="label">Your stake (credits)</span>
          <input className="field" type="number" inputMode="numeric" min={1} max={limits.maxStake} step={1} value={stakeText} onChange={(e) => setStakeText(e.target.value)} aria-label="Stake in play credits" />
          <span className="text-xs text-slate">Up to {limits.maxStake}</span>
        </label>
        <div>
          <span className="label">Your odds</span>
          <div className="flex gap-1">
            <button type="button" aria-label={sign > 0 ? "Plus odds (switch to minus)" : "Minus odds (switch to plus)"} onClick={() => setSign(sign > 0 ? -1 : 1)}
              className="w-12 shrink-0 rounded-xl border-2 border-line text-lg font-bold">{sign > 0 ? "+" : "−"}</button>
            <input className="field" type="number" inputMode="numeric" min={100} step={5} value={oddsAbs} onChange={(e) => setOddsAbs(e.target.value)} aria-label="Odds" />
          </div>
          <span className="text-xs text-slate">{sign > 0 ? `+${oddsAbs || "…"}: risk 100 to win ${oddsAbs || "…"}` : `−${oddsAbs || "…"}: risk ${oddsAbs || "…"} to win 100`}</span>
        </div>
      </div>
      {q ? (
        <div className="space-y-2 rounded-xl bg-cream p-3">
          <p className="text-sm">You risk <b>{fmtCredits(q.stake)}</b> to win <b>{fmtCredits(q.creatorProfit)}</b>.</p>
          {outcomes}
        </div>
      ) : problem && <p className="text-sm text-slate">{problem}</p>}
      <button className="btn-primary w-full" disabled={Boolean(problem)} onClick={() => setConfirming(true)}>Review offer</button>
    </section>
  );
}

function RulesList({ rules }: { rules: string[] }) {
  return <ul className="list-disc space-y-1 pl-5 text-xs text-slate">{rules.map((r) => <li key={r}>{r}</li>)}</ul>;
}
