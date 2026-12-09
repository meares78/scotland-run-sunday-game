"use client";

import { useState, useTransition } from "react";
import { addCourse } from "./actions";

export function AddCourse() {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: "", city: "", state: "" });
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open) return <button className="btn-outline w-full" onClick={() => setOpen(true)}>+ Add a course</button>;
  return (
    <form className="card space-y-3 p-4" onSubmit={(e) => {
      e.preventDefault();
      start(async () => { setErr(null); const r = await addCourse(f.name, f.city, f.state); if (r && !r.ok) setErr(r.error); });
    }}>
      <h2 className="font-semibold text-forest-900">Add a course</h2>
      <label className="block"><span className="label">Name</span>
        <input className="field" required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <div className="grid grid-cols-[1fr_6rem] gap-2">
        <label className="block"><span className="label">Town</span>
          <input className="field" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></label>
        <label className="block"><span className="label">State</span>
          <input className="field" maxLength={20} value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} /></label>
      </div>
      <p className="text-sm text-slate">Next you&apos;ll enter the 18 holes and the tees from the scorecard.</p>
      {err && <p role="alert" className="text-sm font-semibold text-birdie">{err}</p>}
      <div className="flex gap-2">
        <button className="btn-primary flex-1" disabled={pending}>{pending ? "Adding…" : "Add course"}</button>
        <button type="button" className="btn-quiet" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}
