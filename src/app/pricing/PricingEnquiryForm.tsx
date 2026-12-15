"use client";

import { startTransition, useActionState, useState } from "react";
import { sendPricingEnquiry, type EnquiryState } from "@/app/welcome/actions";
import { analytics } from "@/lib/analytics/client";
import { FORM_PLANS, FOUNDING_CLUB, GAME_COUNTS, ROLES, type EnquiryIntent } from "@/lib/pricing";

const THANKS: Record<EnquiryIntent, string> = {
  get_started: "We'll be in touch within a day or two to get your game set up.",
  demo: "We'll be in touch within a day or two to find a time for your demo.",
  waitlist: "You're on the Club Pro waitlist. We'll let you know as soon as it's ready.",
  founding: "We'll be in touch within a day or two to talk about the Founding Club Program.",
  general: "We'll be in touch within a day or two to talk about your game.",
};

/**
 * Pricing enquiry. The plan and reason come from the button that brought the visitor here (?plan=&intent=), and
 * follow later button taps without clearing what they've typed.
 */
export function PricingEnquiryForm({ plan, intent }: { plan: string; intent: EnquiryIntent }) {
  const [state, action, pending] = useActionState<EnquiryState, FormData>(sendPricingEnquiry, undefined);
  const [t] = useState(() => Date.now());
  const [chosen, setChosen] = useState(plan);
  const [founding, setFounding] = useState(intent === "founding");
  // a later plan button updates the choice (React's "adjust state when a prop changes" pattern, no effect)
  const [seen, setSeen] = useState({ plan, intent });
  if (seen.plan !== plan || seen.intent !== intent) {
    setSeen({ plan, intent });
    setChosen(plan);
    if (intent === "founding") setFounding(true);
  }

  if (state?.ok) return (
    <div role="status" className="rounded-2xl bg-forest-50 p-8">
      <p className="font-display text-3xl text-forest-900">Thank you.</p>
      <p className="mt-2 text-lg text-slate">{THANKS[intent]}</p>
    </div>
  );

  const field = "field mt-1";
  const lab = "text-sm font-semibold text-forest-900";
  const opt = <span className="font-normal text-slate">(optional)</span>;
  return (
    // submitted by hand so a refused send (bad email, network) keeps everything the visitor typed;
    // a plain form action would clear the fields
    <form className="grid gap-4 sm:grid-cols-2"
      onSubmit={(e) => { e.preventDefault(); const fd = withSource(new FormData(e.currentTarget)); startTransition(() => action(fd)); }}>
      <input type="hidden" name="t" value={t} />
      <input type="hidden" name="intent" value={intent} />
      <div className="hidden" aria-hidden><label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
      <label className={lab}>First name<input className={field} name="first_name" required maxLength={40} autoComplete="given-name" /></label>
      <label className={lab}>Last name<input className={field} name="last_name" required maxLength={40} autoComplete="family-name" /></label>
      <label className={lab}>Email<input className={field} name="email" type="email" required maxLength={120} autoComplete="email" /></label>
      <label className={lab}>Phone {opt}<input className={field} name="phone" type="tel" maxLength={30} autoComplete="tel" /></label>
      <label className={lab}>Golf club or course<input className={field} name="club" required maxLength={100} autoComplete="organization" /></label>
      <label className={lab}>City and state<input className={field} name="location" maxLength={80} placeholder="Princeton, NJ" /></label>
      <label className={lab}>Your role
        <select className={field} name="role" defaultValue="">
          <option value="">Choose…</option>{ROLES.map((r) => <option key={r}>{r}</option>)}
        </select></label>
      <label className={lab}>Plan
        <select className={field} name="plan" required value={chosen} onChange={(e) => setChosen(e.target.value)}>
          {FORM_PLANS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select></label>
      <label className={lab}>Participating golfers (estimate)<input className={field} name="players" type="number" inputMode="numeric" min={1} max={99999} step={1} /></label>
      <label className={lab}>Recurring games
        <select className={field} name="games" defaultValue="">
          <option value="">Choose…</option>{GAME_COUNTS.map((g) => <option key={g}>{g}</option>)}
        </select></label>
      {FOUNDING_CLUB.enabled && (
        <label className="flex items-start gap-3 rounded-xl bg-gold-100/60 p-4 text-base text-forest-900 sm:col-span-2">
          <input type="checkbox" name="founding" value="yes" checked={founding} onChange={(e) => setFounding(e.target.checked)} className="mt-1 h-5 w-5 shrink-0 accent-forest-800" />
          <span><span className="font-semibold">I&apos;m interested in the Founding Club Program</span><span className="block text-sm text-slate">For clubs. Preferred pricing in return for regular product feedback.</span></span>
        </label>
      )}
      <label className={`${lab} sm:col-span-2`}>Anything else we should know? {opt}
        <textarea className={`${field} min-h-28 py-2`} name="message" maxLength={1500} placeholder="Days you play, formats, how you handle sign-ups and payouts today…" /></label>
      {state?.error && <p role="alert" className="rounded-lg bg-birdie/10 px-4 py-3 text-sm font-semibold text-birdie sm:col-span-2">{state.error}</p>}
      <div className="sm:col-span-2">
        <button className="btn-primary px-8" disabled={pending}>{pending ? "Sending…" : intent === "waitlist" ? "Join the Waitlist" : intent === "demo" ? "Request a Demo" : "Send"}</button>
      </div>
    </form>
  );
}

/** Adds where the visitor came from (another site or a tagged link), if anywhere, for the enquiry record. */
export function withSource(fd: FormData): FormData {
  const a = analytics.attribution();
  if (a) fd.set("attribution", JSON.stringify(a));
  return fd;
}
