"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { newCronKey, rebuild, saveSettings } from "./actions";

export function SettingsForm({ s, cronKeySet, lastWeek }: { s: Record<string, unknown>; cronKeySet: boolean; lastWeek: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const router = useRouter();
  return (
    <div className="space-y-4 text-sm">
      <form className="space-y-2 rounded-xl border border-line bg-paper p-4" onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        start(async () => {
          const r = await saveSettings({ notify_email: f.get("notify_email") === "on", notify_to: f.get("notify_to"), ai_enabled: f.get("ai_enabled") === "on",
            ai_max_recommendations: Number(f.get("ai_max")), ai_monthly_runs_cap: Number(f.get("ai_cap")), min_sample: Number(f.get("min_sample")) });
          setMsg(r.ok ? "Saved." : r.error); router.refresh();
        });
      }}>
        <h3 className="font-semibold text-forest-900">Weekly email</h3>
        <label className="flex items-center gap-2"><input type="checkbox" name="notify_email" defaultChecked={Boolean(s.notify_email)} /> Email me when the Monday report is ready</label>
        <label className="block">To <input name="notify_to" type="email" defaultValue={String(s.notify_to ?? "")} placeholder="chris@signalrung.com" className="ml-1 w-64 rounded border border-line px-2 py-1" /></label>
        <p className="text-xs text-slate">Subject: &ldquo;Member Game | Weekly Product Intelligence | [date]&rdquo;. A short summary, three highlights and counts. No names, and no approve links: decisions happen here, signed in.</p>
        <h3 className="pt-2 font-semibold text-forest-900">AI analysis</h3>
        <label className="flex items-center gap-2"><input type="checkbox" name="ai_enabled" defaultChecked={s.ai_enabled !== false} /> Let the analysis agent write the summary and suggest improvements</label>
        <label className="block">Up to <input name="ai_max" type="number" min={0} max={10} defaultValue={Number(s.ai_max_recommendations ?? 5)} className="w-16 rounded border border-line px-2 py-1" /> agent recommendations a week</label>
        <label className="block">At most <input name="ai_cap" type="number" min={0} max={60} defaultValue={Number(s.ai_monthly_runs_cap ?? 12)} className="w-16 rounded border border-line px-2 py-1" /> agent runs in 30 days</label>
        <label className="block">Minimum people before a weekly change is called out <input name="min_sample" type="number" min={3} max={100} defaultValue={Number(s.min_sample ?? 10)} className="w-16 rounded border border-line px-2 py-1" /></label>
        <button disabled={pending} className="rounded-lg bg-forest-700 px-4 py-2 font-semibold text-white">Save</button>
        {msg && <span className="ml-2" role="status">{msg}</span>}
      </form>
      <div className="space-y-2 rounded-xl border border-line bg-paper p-4">
        <h3 className="font-semibold text-forest-900">Monday job key</h3>
        <p>{cronKeySet ? "A key is set." : "Not set yet: the Monday report won't run until it is."} Make a key, then add it in Vercel → Settings → Environment Variables as <code>CRON_SECRET</code> (Production), and redeploy.</p>
        {key && <div className="rounded-lg border border-gold-500 bg-gold-100 p-3"><p className="font-semibold">Copy this now. It won&apos;t be shown again.</p><code className="break-all">{key}</code></div>}
        <button disabled={pending} onClick={() => start(async () => { const r = await newCronKey(); if (r.ok) setKey(String(r.value)); else setMsg(r.error); router.refresh(); })}
          className="rounded-lg border border-line px-4 py-2 font-semibold">{cronKeySet ? "Replace key" : "Make key"}</button>
      </div>
      <div className="space-y-2 rounded-xl border border-line bg-paper p-4">
        <h3 className="font-semibold text-forest-900">Run a report again</h3>
        <p className="text-xs text-slate">Rebuilds a finished week from the current data. Recommendations already raised aren&apos;t duplicated.</p>
        <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); const w = String(new FormData(e.currentTarget).get("week")); start(async () => { const r = await rebuild(w); setMsg(r.ok ? "Rebuilt." : r.error); router.refresh(); }); }}>
          <input name="week" type="date" defaultValue={lastWeek} className="rounded border border-line px-2 py-1" />
          <button disabled={pending} className="rounded-lg border border-line px-4 py-2 font-semibold">{pending ? "Working…" : "Rebuild that week"}</button>
        </form>
      </div>
    </div>
  );
}
