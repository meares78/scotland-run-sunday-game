"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { signIn, signUp } from "../actions";

export function LoginForm({ linkError, clubs = [] }: { linkError?: string; clubs?: { id: string; name: string }[] }) {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [inState, inAction, inPending] = useActionState(signIn, null);
  const [upState, upAction, upPending] = useActionState(signUp, null);
  const state = mode === "in" ? inState : upState;
  const pending = mode === "in" ? inPending : upPending;

  return (
    <div className="card p-6">
      <div className="mb-5 grid grid-cols-2 rounded-xl bg-cream p-1" role="tablist">
        {(["in", "up"] as const).map((m) => (
          <button key={m} role="tab" aria-selected={mode === m} type="button" onClick={() => setMode(m)}
            className={`min-h-11 rounded-lg text-sm font-semibold ${mode === m ? "bg-paper text-forest-900 shadow" : "text-slate"}`}>
            {m === "in" ? "Sign in" : "Create account"}
          </button>
        ))}
      </div>
      <form action={mode === "in" ? inAction : upAction} className="space-y-4">
        {mode === "up" && (
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label" htmlFor="first_name">First name</label><input className="field" id="first_name" name="first_name" required autoComplete="given-name" /></div>
            <div><label className="label" htmlFor="last_name">Last name</label><input className="field" id="last_name" name="last_name" required autoComplete="family-name" /></div>
          </div>
        )}
        {mode === "up" && clubs.length > 1 && (
          <div><label className="label" htmlFor="club">Your club</label>
            <select className="field" id="club" name="club" required defaultValue="">
              <option value="" disabled>Choose your club…</option>
              {clubs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></div>
        )}
        <div><label className="label" htmlFor="email">Email</label><input className="field" id="email" name="email" type="email" required autoComplete="email" /></div>
        <div>
          <label className="label" htmlFor="password">Password</label>
          <input className="field" id="password" name="password" type="password" required minLength={mode === "up" ? 8 : undefined}
            autoComplete={mode === "in" ? "current-password" : "new-password"} />
        </div>
        <button className="btn-primary w-full" disabled={pending}>
          {pending ? "One moment…" : mode === "in" ? "Sign in" : "Create account"}
        </button>
        {(state?.error || linkError) && <p role="alert" className="text-sm font-semibold text-birdie">{state?.error ?? linkError}</p>}
        {state?.message && <p role="status" className="rounded-xl bg-forest-50 p-3 text-sm font-semibold text-forest-800">{state.message}</p>}
      </form>
      {mode === "in" && <Link href="/forgot-password" className="mt-4 block text-center text-sm font-semibold text-forest-700">Forgot your password?</Link>}
    </div>
  );
}
