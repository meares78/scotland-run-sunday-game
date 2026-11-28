"use client";

import { useState, useTransition } from "react";

type Result = { ok: true; message?: string } | { ok: false; error: string };

/** A button that runs a server action, with an optional "are you sure" step and inline feedback. */
export function ActionButton({
  action, label, pendingLabel, confirm, className = "btn-primary w-full", confirmLabel = "Yes, do it",
}: {
  action: () => Promise<Result>;
  label: string;
  pendingLabel?: string;
  confirm?: string;
  className?: string;
  confirmLabel?: string;
}) {
  const [pending, start] = useTransition();
  const [asking, setAsking] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = () =>
    start(async () => {
      setMsg(null);
      const r = await action();
      setAsking(false);
      if (!r.ok) setMsg({ ok: false, text: r.error });
      else if (r.message) setMsg({ ok: true, text: r.message });
    });

  return (
    <div className="space-y-2">
      {asking ? (
        <div className="rounded-xl bg-forest-50 p-3 text-sm">
          <p className="mb-2 font-semibold text-forest-900">{confirm}</p>
          <div className="flex gap-2">
            <button className="btn-primary min-h-11 px-4" disabled={pending} onClick={run}>{pending ? pendingLabel ?? "Working…" : confirmLabel}</button>
            <button className="btn-quiet min-h-11 px-4" disabled={pending} onClick={() => setAsking(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <button className={className} disabled={pending} onClick={() => (confirm ? setAsking(true) : run())}>
          {pending ? pendingLabel ?? "Working…" : label}
        </button>
      )}
      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={`text-sm font-semibold ${msg.ok ? "text-forest-700" : "text-birdie"}`}>
          {msg.ok ? "✓ " : ""}{msg.text}
        </p>
      )}
    </div>
  );
}
