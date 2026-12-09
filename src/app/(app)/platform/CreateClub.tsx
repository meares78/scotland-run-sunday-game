"use client";

import { useState, useTransition } from "react";
import { createClub } from "./actions";

const ZONES = [
  ["America/New_York", "Eastern"], ["America/Chicago", "Central"], ["America/Denver", "Mountain"], ["America/Phoenix", "Arizona"],
  ["America/Los_Angeles", "Pacific"], ["America/Anchorage", "Alaska"], ["Pacific/Honolulu", "Hawaii"],
];
const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

export function CreateClub() {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: "", slug: "", timeZone: "America/New_York", adminEmail: "", addMe: true });
  const [slugEdited, setSlugEdited] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  if (!open) return (
    <div className="space-y-2">
      {msg?.ok && <p role="status" className="rounded-xl bg-forest-50 p-3 text-sm font-semibold text-forest-800">✓ {msg.text}</p>}
      <button className="btn-primary w-full" onClick={() => { setOpen(true); setMsg(null); }}>+ Create a club</button>
    </div>
  );
  return (
    <form className="card space-y-3 p-4" onSubmit={(e) => {
      e.preventDefault();
      start(async () => {
        setMsg(null);
        const r = await createClub(f);
        if (r.ok) { setOpen(false); setF({ name: "", slug: "", timeZone: "America/New_York", adminEmail: "", addMe: true }); setSlugEdited(false); }
        setMsg(r.ok ? { ok: true, text: r.message ?? "Created." } : { ok: false, text: r.error });
      });
    }}>
      <h2 className="font-semibold text-forest-900">Create a club</h2>
      <p className="text-sm text-slate">It starts blank. Its admin adds the course (Admin → Courses), then formats and game days (Club settings), then invites golfers.</p>
      <label className="block"><span className="label">Club name</span>
        <input className="field" required maxLength={60} value={f.name}
          onChange={(e) => setF({ ...f, name: e.target.value, slug: slugEdited ? f.slug : slugOf(e.target.value) })} /></label>
      <label className="block"><span className="label">Short name (for its web address later)</span>
        <input className="field" required pattern="[a-z0-9][a-z0-9-]{1,39}" value={f.slug} onChange={(e) => { setSlugEdited(true); setF({ ...f, slug: e.target.value.toLowerCase() }); }} /></label>
      <label className="block"><span className="label">Time zone</span>
        <select className="field" value={f.timeZone} onChange={(e) => setF({ ...f, timeZone: e.target.value })}>
          {ZONES.map(([z, n]) => <option key={z} value={z}>{n}</option>)}
        </select></label>
      <label className="block"><span className="label">Their admin&apos;s email</span>
        <input className="field" type="email" inputMode="email" autoCapitalize="none" value={f.adminEmail} onChange={(e) => setF({ ...f, adminEmail: e.target.value })} /></label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-5" checked={f.addMe} onChange={(e) => setF({ ...f, addMe: e.target.checked })} />
        Make me an admin too (to help set it up)
      </label>
      <p className="text-xs text-slate">The app doesn&apos;t send emails yet: tell their admin to sign up at this app&apos;s address with that email.</p>
      {msg && !msg.ok && <p role="alert" className="text-sm font-semibold text-birdie">{msg.text}</p>}
      <div className="flex gap-2">
        <button className="btn-primary flex-1" disabled={pending}>{pending ? "Creating…" : "Create club"}</button>
        <button type="button" className="btn-quiet" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}
