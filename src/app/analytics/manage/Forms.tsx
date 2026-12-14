"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createToken, decide, recordPastBetResults, revokeToken, runBackfill } from "./actions";

export function Backfill() {
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="mt-2">
      <button disabled={pending} className="rounded-lg bg-forest-700 px-4 py-2 text-sm font-semibold text-white"
        onClick={() => start(async () => { const r = await runBackfill(); setMsg(r.ok ? `Done: ${JSON.parse(r.value ?? "{}").added ?? 0} records added.` : r.error); })}>
        {pending ? "Filling in…" : "Fill in history"}</button>
      <button disabled={pending} className="ml-2 rounded-lg border border-line px-4 py-2 text-sm font-semibold"
        onClick={() => start(async () => {
          const r = await recordPastBetResults();
          if (!r.ok) { setMsg(r.error); return; }
          const v = JSON.parse(r.value ?? "{}");
          setMsg(v.games ? `Recorded ${v.recorded} bet results from ${v.games} game${v.games === 1 ? "" : "s"}${v.failed ? `; ${v.failed} game(s) failed: ${v.error}` : ""}.` : "Every finished bet already has its result recorded.");
        })}>{pending ? "Working…" : "Record past bet results"}</button>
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
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div className="space-y-3 text-sm">
      {err && <p className="text-birdie" role="alert">{err}</p>}
      {made && <div className="rounded-lg border border-gold-500 bg-gold-100 p-3"><p className="font-semibold">Copy this key now. It won&apos;t be shown again.</p><code className="break-all">{made}</code></div>}
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        start(async () => { const r = await createToken(String(f.get("name")), f.getAll("scope").map(String)); if (r.ok) { setErr(null); setMade(r.value?.startsWith("\"") ? JSON.parse(r.value) : r.value ?? null); } else setErr(r.error); router.refresh(); });
      }}>
        <input name="name" required placeholder="Key name, e.g. Analysis" className="rounded-lg border border-line px-3 py-2" />
        <fieldset className="flex flex-wrap gap-x-4 gap-y-1"><legend className="sr-only">What the key can do</legend>
          <label className="flex items-center gap-1"><input type="radio" name="scope" value="reports:write" defaultChecked />Weekly analysis agent</label>
          <label className="flex items-center gap-1"><input type="radio" name="scope" value="dev:tasks" />Development agent</label>
          <label className="flex items-center gap-1"><input type="radio" name="scope" value="analytics:read" />Read reports only</label>
        </fieldset>
        <button disabled={pending} className="rounded-lg bg-forest-700 px-4 py-2 font-semibold text-white">Create key</button>
      </form>
      <ul className="divide-y divide-line">{tokens.map((t) => (
        <li key={t.id} className="flex items-center justify-between gap-2 py-2">
          <span><b>{t.name}</b> · {t.scopes.join(", ")} · made {t.created_at.slice(0, 10)}{t.last_used_at ? ` · used ${t.last_used_at.slice(0, 10)}` : ""}{t.revoked_at ? " · revoked" : ""}</span>
          {!t.revoked_at && <button className="text-xs font-semibold text-birdie underline" onClick={() => start(async () => { await revokeToken(t.id); router.refresh(); })}>Revoke</button>}
        </li>))}</ul>
      <p className="text-xs text-slate">One job per key. The analysis key goes in the &ldquo;Members Game weekly analysis&rdquo; scheduled task, the development key in &ldquo;Members Game development agent&rdquo;. Neither key can approve anything.</p>
    </div>
  );
}
