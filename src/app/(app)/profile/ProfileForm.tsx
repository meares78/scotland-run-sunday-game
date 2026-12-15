"use client";

import { useActionState, useState } from "react";
import { updateProfile } from "../actions";
import type { Profile } from "@/lib/data";
import { HandicapInput } from "@/components/HandicapInput";

type SaveAction = (prev: unknown, form: FormData) => Promise<{ ok: boolean; error?: string; saved?: boolean }>;

export function ProfileForm({ profile, tees, save = updateProfile, saveLabel = "Save profile" }: {
  profile: Profile & { handicap_text: string }; tees: string[]; save?: SaveAction; saveLabel?: string;
}) {
  // Each save bumps n, and the form is keyed on it: after a save React resets the form, and a select whose
  // state didn't change would keep showing "Choose…". Rebuilding the form shows exactly what was saved.
  const [state, action, pending] = useActionState(
    async (prev: { n?: number } | null, form: FormData) => ({ ...(await save(prev, form)), n: (prev?.n ?? 0) + 1 }),
    null,
  );
  const [hi, setHi] = useState(profile.handicap_text);
  const [tee, setTee] = useState(profile.preferred_tee_name ?? "");
  return (
    <form key={state?.n ?? 0} action={action} className="card space-y-4 p-5">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="first_name">First name</label>
          <input className="field" id="first_name" name="first_name" defaultValue={profile.first_name} required autoComplete="given-name" />
        </div>
        <div>
          <label className="label" htmlFor="last_name">Last name</label>
          <input className="field" id="last_name" name="last_name" defaultValue={profile.last_name} required autoComplete="family-name" />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="email">Email</label>
        <input className="field bg-cream" id="email" value={profile.email} readOnly />
      </div>
      <div>
        <label className="label" htmlFor="phone">Mobile (optional)</label>
        <input className="field" id="phone" name="phone" type="tel" defaultValue={profile.phone ?? ""} autoComplete="tel" />
      </div>
      <div>
        <label className="label" htmlFor="venmo_handle">Venmo username (optional)</label>
        <div className="relative">
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate">@</span>
          <input className="field pl-8" id="venmo_handle" name="venmo_handle" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            placeholder="your-venmo-name" defaultValue={profile.venmo_handle ?? ""} />
        </div>
        <p className="mt-1 text-xs text-slate">Makes paying in and paying out easy. Only golfers signed in to the app can see it.</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="handicap_index">Handicap Index</label>
          <HandicapInput id="handicap_index" name="handicap_index" value={hi} onChange={setHi} />
        </div>
        <div>
          <label className="label" htmlFor="ghin_number">GHIN number</label>
          <input className="field" id="ghin_number" name="ghin_number" inputMode="numeric" defaultValue={profile.ghin_number ?? ""} />
        </div>
      </div>
      <p className="-mt-2 text-xs text-slate">Plus handicap? Tap the “+” button, e.g. +1.2.</p>
      <div>
        <label className="label" htmlFor="preferred_tee_name">Usual tees</label>
        {/* Controlled: after a save React resets uncontrolled fields, and a select would snap back to the tee it first loaded with. */}
        <select className="field" id="preferred_tee_name" name="preferred_tee_name" value={tee} onChange={(e) => setTee(e.target.value)}>
          <option value="">Choose…</option>
          {tees.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </div>
      <fieldset className="space-y-2">
        <legend className="label">Notifications</legend>
        <label className="flex min-h-12 items-center gap-3"><input type="checkbox" name="notify_email" defaultChecked={profile.notify_email} className="size-5 accent-forest-700" /> Email</label>
        <label className="flex min-h-12 items-center gap-3"><input type="checkbox" name="notify_push" defaultChecked={profile.notify_push} className="size-5 accent-forest-700" /> Phone notifications</label>
      </fieldset>
      <button className="btn-primary w-full" disabled={pending}>{pending ? "Saving…" : saveLabel}</button>
      {state && !state.ok && <p role="alert" className="text-sm font-semibold text-birdie">{state.error}</p>}
      {state?.ok && <p role="status" className="text-sm font-semibold text-forest-700">✓ Saved</p>}
    </form>
  );
}
