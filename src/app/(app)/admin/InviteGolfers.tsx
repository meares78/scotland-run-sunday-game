"use client";

import { useState, useTransition } from "react";
import { cancelInvite, inviteGolfers } from "@/app/(app)/platform/actions";

/** Admin: approve emails to join this club. Existing accounts join now; others join when they sign up. */
export function InviteGolfers({ pending: waiting, clubName }: { pending: { id: string; email: string; role: string; created_at: string }[]; clubName: string }) {
  const [text, setText] = useState("");
  const [asAdmins, setAsAdmins] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  return (
    <section className="card space-y-3 p-4">
      <h2 className="font-semibold text-forest-900">✉️ Invite golfers</h2>
      <p className="text-sm text-slate">Paste one or more emails. Anyone who already has an account joins {clubName} now. Everyone else joins when they sign up with that email. The app doesn&apos;t send emails yet, so let them know to sign up.</p>
      <textarea className="field min-h-24 py-2" placeholder={"golfer@example.com\nanother@example.com"} autoCapitalize="none" value={text} onChange={(e) => setText(e.target.value)} />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-5" checked={asAdmins} onChange={(e) => setAsAdmins(e.target.checked)} /> Make them admins
      </label>
      <button className="btn-primary w-full" disabled={busy || !text.trim()} onClick={() => start(async () => {
        setMsg(null);
        const r = await inviteGolfers(text, asAdmins);
        if (r.ok) { setText(""); setAsAdmins(false); }
        setMsg(r.ok ? { ok: true, text: r.message ?? "Done." } : { ok: false, text: r.error });
      })}>{busy ? "Inviting…" : "Invite"}</button>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm font-semibold ${msg.ok ? "text-forest-700" : "text-birdie"}`}>{msg.ok ? "✓ " : ""}{msg.text}</p>}
      {waiting.length > 0 && (
        <div>
          <p className="text-sm font-semibold text-slate">Waiting to sign up ({waiting.length})</p>
          <ul className="divide-y divide-line text-sm">
            {waiting.map((w) => (
              <li key={w.id} className="flex min-h-11 items-center justify-between gap-2">
                <span className="min-w-0 truncate">{w.email}{w.role === "admin" && <span className="pill ml-2 bg-gold-100 text-gold-600">admin</span>}</span>
                <button className="text-sm text-birdie" disabled={busy} onClick={() => start(async () => { const r = await cancelInvite(w.id); if (!r.ok) setMsg({ ok: false, text: r.error }); })}>Cancel</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
