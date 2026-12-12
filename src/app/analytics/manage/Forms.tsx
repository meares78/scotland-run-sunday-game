"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createToken, decide, revokeToken, runBackfill } from "./actions";

export function Backfill() {
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="mt-2">
      <button disabled={pending} className="rounded-lg bg-forest-700 px-4 py-2 text-sm font-semibold text-white"
        onClick={() => start(async () => { const r = await runBackfill(); setMsg(r.ok ? `Done: ${JSON.parse(r.value ?? "{}").added ?? 0} records added.` : r.error); })}>
        {pending ? "Filling in…" : "Fill in history"}</button>
      {msg && <p className="mt-1 text-sm" role="status">{msg}</p>}
    </div>
  );
}

export function Decide({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  if (!open) return <button className="mt-1 text-xs font-semibold text-forest-700 underline" onClick={() => setOpen(true)}>Decide…</button>;
  return (
    <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      start(async () => { await decide(id, String(f.get("status")), String(f.get("reason")), String(f.get("branch")), String(f.get("pr"))); setOpen(false); router.refresh(); });
    }}>
      <select name="status" className="rounded-lg border border-line px-2 py-1.5">
        {["approved", "rejected", "modified", "deferred", "in_progress", "released", "evaluated"].map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
      </select>
      <input name="reason" required placeholder="Why" className="rounded-lg border border-line px-2 py-1.5" />
      <input name="branch" placeholder="Branch (optional)" className="rounded-lg border border-line px-2 py-1.5" />
      <input name="pr" placeholder="Pull request link (optional)" className="rounded-lg border border-line px-2 py-1.5" />
      <button disabled={pending} className="rounded-lg bg-forest-700 px-3 py-1.5 text-sm font-semibold text-white sm:col-span-2">{pending ? "Saving…" : "Save decision"}</button>
    </form>
  );
}

export function Tokens({ tokens }: { tokens: { id: string; name: string; scopes: string[]; created_at: string; last_used_at: string | null; revoked_at: string | null }[] }) {
  const [made, setMade] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div className="space-y-3 text-sm">
      {made && <div className="rounded-lg border border-gold-500 bg-gold-100 p-3"><p className="font-semibold">Copy this key now. It won&apos;t be shown again.</p><code className="break-all">{made}</code></div>}
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        start(async () => { const r = await createToken(String(f.get("name")), f.getAll("scope").map(String)); if (r.ok) setMade(JSON.parse(r.value!)); router.refresh(); });
      }}>
        <input name="name" required placeholder="Key name, e.g. weekly report" className="rounded-lg border border-line px-3 py-2" />
        <label className="flex items-center gap-1"><input type="checkbox" name="scope" value="analytics:read" defaultChecked />read reports</label>
        <label className="flex items-center gap-1"><input type="checkbox" name="scope" value="recommendations:propose" />propose recommendations</label>
        <button disabled={pending} className="rounded-lg bg-forest-700 px-4 py-2 font-semibold text-white">Create key</button>
      </form>
      <ul className="divide-y divide-line">{tokens.map((t) => (
        <li key={t.id} className="flex items-center justify-between gap-2 py-2">
          <span><b>{t.name}</b> · {t.scopes.join(", ")} · made {t.created_at.slice(0, 10)}{t.last_used_at ? ` · used ${t.last_used_at.slice(0, 10)}` : ""}{t.revoked_at ? " · revoked" : ""}</span>
          {!t.revoked_at && <button className="text-xs font-semibold text-birdie underline" onClick={() => start(async () => { await revokeToken(t.id); router.refresh(); })}>Revoke</button>}
        </li>))}</ul>
      <p className="text-xs text-slate">Use: <code>GET /api/analytics/v1/weekly_report</code> with header <code>Authorization: Bearer &lt;key&gt;</code>. See ANALYTICS.md for every resource.</p>
    </div>
  );
}
