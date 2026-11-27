"use client";

import { useActionState } from "react";
import { updatePassword } from "../../actions";

export default function UpdatePasswordPage() {
  const [state, action, pending] = useActionState(updatePassword, null);
  return (
    <form action={action} className="card space-y-4 p-6">
      <h1 className="font-display text-2xl text-forest-900">Choose a new password</h1>
      <div><label className="label" htmlFor="password">New password</label><input className="field" id="password" name="password" type="password" minLength={8} required autoComplete="new-password" /></div>
      <button className="btn-primary w-full" disabled={pending}>{pending ? "Saving…" : "Save password"}</button>
      {state?.error && <p role="alert" className="text-sm font-semibold text-birdie">{state.error}</p>}
    </form>
  );
}
