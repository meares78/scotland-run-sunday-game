"use client";

import { useState, useTransition } from "react";
import { decideJoinRequest } from "./actions";

export interface JoinRequestView { id: string; name: string; email: string; phone: string | null; created: string; hint: string | null }

export function JoinRequests({ requests }: { requests: JoinRequestView[] }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const decide = (id: string, yes: boolean) => start(async () => { setMsg(null); const r = await decideJoinRequest(id, yes); setMsg(r.ok ? { ok: true, text: r.message ?? "" } : { ok: false, text: r.error }); });
  return (
    <section className="card space-y-3 border-2 border-gold-500 p-4">
      <h2 className="font-semibold text-forest-900">🙋 Waiting to join ({requests.length})</h2>
      <p className="text-sm text-slate">Signed up with an email that isn&apos;t on the member list.</p>
      <ul className="space-y-3">
        {requests.map((r) => (
          <li key={r.id} className="space-y-1 rounded-xl bg-forest-50 p-3 text-sm">
            <p className="font-semibold text-forest-900">{r.name}</p>
            <p className="break-all text-slate">{r.email}{r.phone ? ` · ${r.phone}` : ""}</p>
            {r.hint && <p className="text-charcoal">💡 {r.hint}</p>}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button className="btn-primary min-h-11" disabled={pending} onClick={() => decide(r.id, true)}>Approve</button>
              <button className="btn-quiet min-h-11 border border-line" disabled={pending} onClick={() => decide(r.id, false)}>Decline</button>
            </div>
          </li>
        ))}
      </ul>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm font-semibold ${msg.ok ? "text-forest-700" : "text-birdie"}`}>{msg.ok ? "✓ " : ""}{msg.text}</p>}
    </section>
  );
}
