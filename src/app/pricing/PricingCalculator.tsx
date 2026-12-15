"use client";

import { useId, useRef, useState } from "react";
import { analytics } from "@/lib/analytics/client";
import { calculate, calculatorPlans, CALCULATOR_DEFAULTS, cents, dollars, LIMITS, type CalculatorPlanKey } from "@/lib/pricing";

/** "What does it cost per player?" Everything is worked out in src/lib/pricing.ts (unit-tested). */
export function PricingCalculator() {
  const plans = calculatorPlans();
  const [golfers, setGolfers] = useState(String(CALCULATOR_DEFAULTS.golfers));
  const [rounds, setRounds] = useState(String(CALCULATOR_DEFAULTS.rounds));
  const [plan, setPlan] = useState<CalculatorPlanKey>(CALCULATOR_DEFAULTS.plan);
  const id = useId();

  // one analytics tap per control per visit, not one per keystroke
  const told = useRef(new Set<string>());
  const touched = (what: string) => {
    if (told.current.has(what)) return;
    told.current.add(what);
    analytics.featureUsed("pricing", `calculator_${what}`);
  };

  const r = calculate(Number(golfers), Number(rounds), plan);
  const chosen = plans.find((p) => p.key === plan)!;
  const field = "field mt-1 text-lg font-semibold";

  return (
    <div className="grid gap-8 rounded-3xl border border-line bg-white p-6 shadow-[0_1px_2px_rgba(16,51,31,0.06)] sm:p-8 lg:grid-cols-[1fr_1.4fr] lg:gap-12">
      <form className="grid content-start gap-5" onSubmit={(e) => e.preventDefault()} aria-label="Cost calculator">
        <label htmlFor={`${id}-g`} className="text-sm font-semibold text-forest-900">
          Participating golfers
          <input id={`${id}-g`} className={field} type="number" inputMode="numeric" min={LIMITS.golfers.min} max={LIMITS.golfers.max} step={1}
            value={golfers} onChange={(e) => { setGolfers(e.target.value); touched("golfers"); }} />
        </label>
        <label htmlFor={`${id}-r`} className="text-sm font-semibold text-forest-900">
          Rounds per golfer per year
          <input id={`${id}-r`} className={field} type="number" inputMode="numeric" min={LIMITS.rounds.min} max={LIMITS.rounds.max} step={1}
            value={rounds} onChange={(e) => { setRounds(e.target.value); touched("rounds"); }} />
        </label>
        <label htmlFor={`${id}-p`} className="text-sm font-semibold text-forest-900">
          Subscription plan
          <select id={`${id}-p`} className={field} value={plan} onChange={(e) => { setPlan(e.target.value as CalculatorPlanKey); touched("plan"); }}>
            {plans.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label} · {p.isFrom ? "from " : ""}{dollars(p.annualPrice)}/yr
              </option>
            ))}
          </select>
          <span className="mt-1.5 block text-sm font-normal text-slate">{chosen.maxGolfers ? `Covers up to ${chosen.maxGolfers} golfers.` : "No golfer limit."}</span>
        </label>
      </form>

      <div aria-live="polite">
        {r.ok ? (
          <>
            <div className="rounded-2xl bg-forest-950 p-6 text-white">
              <p className="text-sm font-semibold text-gold-100">Subscription cost per golfer, per round</p>
              <p className="mt-1 font-display text-5xl sm:text-6xl">{r.isFrom ? <span className="mr-2 align-middle text-xl text-forest-100">from</span> : null}{cents(r.perRound)}</p>
              <p className="mt-2 text-forest-100">{dollars(r.annual)} a year shared by {Number(golfers).toLocaleString("en-US")} golfers playing {rounds} rounds each.</p>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-3">
              <Stat label="Annual subscription" value={`${r.isFrom ? "From " : ""}${dollars(r.annual)}`} />
              <Stat label="Per golfer, per year" value={cents(r.perGolfer)} />
              <Stat label="Per golfer, per month" value={cents(r.monthlyPerGolfer)} />
              <Stat label="First year, with onboarding" value={`${r.isFrom ? "From " : ""}${dollars(r.firstYear)}`}
                note={r.onboarding ? `Includes the ${dollars(r.onboarding)} one-time onboarding fee` : "No onboarding fee"} />
            </dl>
            <p className="mt-4 text-sm text-slate">Per-golfer figures are the annual subscription only; onboarding is a one-time fee and isn&apos;t included in them.</p>
          </>
        ) : r.reason === "over_limit" ? (
          <div className="rounded-2xl border-2 border-gold-500 bg-gold-100/50 p-6">
            <p className="font-display text-2xl text-forest-900">{chosen.label} covers up to {r.limit} golfers.</p>
            <p className="mt-2 text-slate">For {Number(golfers).toLocaleString("en-US")} golfers you&apos;d need a larger plan.</p>
            {r.suggest && (
              <button type="button" className="btn-primary mt-4" onClick={() => { setPlan(r.suggest!.key); touched("plan"); }}>
                Show {r.suggest.label}
              </button>
            )}
          </div>
        ) : (
          <div className="rounded-2xl bg-forest-50 p-6">
            <p className="font-semibold text-forest-900">Enter whole numbers: 1 to {LIMITS.golfers.max.toLocaleString("en-US")} golfers and 1 to {LIMITS.rounds.max} rounds.</p>
          </div>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl bg-forest-50 p-4">
      <dt className="text-sm text-slate">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold text-forest-900">{value}</dd>
      {note && <dd className="mt-1 text-xs text-slate">{note}</dd>}
    </div>
  );
}
