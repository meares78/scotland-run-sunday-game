"use client";

import { useEffect } from "react";

/** Friendly fallback instead of a crash: try again, or sign in again if the sign-in went stale. */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div className="card mt-4 space-y-3 p-5">
      <h1 className="font-display text-xl text-forest-900">Something went wrong</h1>
      <p className="text-sm text-slate">This screen didn&apos;t load. It&apos;s usually a weak signal or a sign-in that timed out.</p>
      <button className="btn-primary w-full" onClick={() => retry()}>Try again</button>
      <a href="/auth/expired" className="btn-quiet w-full border border-line">Sign in again</a>
    </div>
  );
}
