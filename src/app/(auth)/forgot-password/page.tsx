"use client";

import Link from "next/link";
import { useActionState } from "react";
import { sendPasswordReset } from "../actions";

export default function ForgotPasswordPage() {
  const [state, action, pending] = useActionState(sendPasswordReset, null);
  return (
    <form action={action} className="card space-y-4 p-6">
      <h1 className="font-display text-2xl text-forest-900">Reset your password</h1>
      <div><label className="label" htmlFor="email">Email</label><input className="field" id="email" name="email" type="email" required autoComplete="email" /></div>
      <button className="btn-primary w-full" disabled={pending}>{pending ? "Sending…" : "Send reset link"}</button>
      {state?.error && <p role="alert" className="text-sm font-semibold text-birdie">{state.error}</p>}
      {state?.message && <p role="status" className="rounded-xl bg-forest-50 p-3 text-sm font-semibold text-forest-800">{state.message}</p>}
      <Link href="/login" className="block text-center text-sm font-semibold text-forest-700">Back to sign in</Link>
    </form>
  );
}
