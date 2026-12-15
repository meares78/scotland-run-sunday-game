"use client";

import { startTransition, useActionState, useState } from "react";
import { withSource } from "@/app/pricing/PricingEnquiryForm";
import { sendEnquiry, type EnquiryState } from "./actions";

export function EnquiryForm() {
  const [state, action, pending] = useActionState<EnquiryState, FormData>(sendEnquiry, undefined);
  const [t] = useState(() => Date.now());
  if (state?.ok) return (
    <div className="rounded-2xl bg-forest-50 p-8">
      <p className="font-display text-2xl text-forest-900">Thank you.</p>
      <p className="mt-2 text-slate">We&apos;ll be in touch within a day or two to talk about your game.</p>
    </div>
  );
  const field = "mt-1 block w-full min-h-12 rounded-lg border border-line bg-white px-3 text-base text-charcoal focus:border-forest-700 focus:outline-none focus:ring-2 focus:ring-forest-700/20";
  return (
    // submitted by hand so a refused send keeps what was typed, and so the visit's source can be added
    <form className="grid gap-4 sm:grid-cols-2"
      onSubmit={(e) => { e.preventDefault(); const fd = withSource(new FormData(e.currentTarget)); startTransition(() => action(fd)); }}>
      <input type="hidden" name="t" value={t} />
      <div className="hidden" aria-hidden><label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
      <label className="text-sm font-semibold text-forest-900">Your name<input className={field} name="name" required maxLength={80} autoComplete="name" /></label>
      <label className="text-sm font-semibold text-forest-900">Email<input className={field} name="email" type="email" required maxLength={120} autoComplete="email" /></label>
      <label className="text-sm font-semibold text-forest-900">Club<input className={field} name="club" required maxLength={100} autoComplete="organization" /></label>
      <label className="text-sm font-semibold text-forest-900">Town and state<input className={field} name="location" maxLength={80} /></label>
      <label className="text-sm font-semibold text-forest-900">Phone <span className="font-normal text-slate">(optional)</span><input className={field} name="phone" type="tel" maxLength={30} autoComplete="tel" /></label>
      <label className="text-sm font-semibold text-forest-900">Players in a typical game
        <select className={field} name="players" defaultValue="">
          <option value="">Choose…</option><option>Fewer than 12</option><option>12 to 24</option><option>25 to 40</option><option>More than 40</option>
        </select></label>
      <label className="text-sm font-semibold text-forest-900 sm:col-span-2">How does your game work today?
        <textarea className={`${field} min-h-28 py-2`} name="message" maxLength={2000} placeholder="Days you play, formats, how you handle sign-ups and payouts…" /></label>
      {state?.error && <p role="alert" className="text-sm font-semibold text-birdie sm:col-span-2">{state.error}</p>}
      <div className="sm:col-span-2">
        <button className="min-h-12 rounded-lg bg-forest-900 px-8 font-semibold text-white hover:bg-forest-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-500 disabled:opacity-60" disabled={pending}>
          {pending ? "Sending…" : "Send"}
        </button>
      </div>
    </form>
  );
}
