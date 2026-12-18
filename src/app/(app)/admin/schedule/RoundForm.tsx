"use client";

import { useState, useTransition } from "react";
import { addRound, removeRound, setRoundTime } from "./actions";

export function RoundForm({ courses, formats }: { courses: { id: string; name: string }[]; formats: { key: string; name: string }[] }) {
  const [date, setDate] = useState("");
  const [time, setTime] = useState("08:00");
  const [course, setCourse] = useState(courses[0].id);
  const [format, setFormat] = useState(formats[0].key);
  const [label, setLabel] = useState("");
  const [all, setAll] = useState(true);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const courseName = courses.find((c) => c.id === course)?.name ?? "";
  const submit = () => start(async () => {
    setMsg(null);
    const r = await addRound({ date, teeTime: time, courseVersionId: course, formatKey: format, label, signUpAll: all });
    setMsg(r.ok ? { ok: true, text: `Added ${label || courseName} on ${date}.` } : { ok: false, text: r.error });
    if (r.ok) setLabel("");
  });
  return (
    <section className="card space-y-3 p-4">
      <h2 className="font-semibold text-forest-900">Add a round</h2>
      <div className="grid grid-cols-2 gap-2">
        <label className="block"><span className="label">Date</span><input type="date" className="field" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="block"><span className="label">Tee time</span><input type="time" step={300} className="field" value={time} onChange={(e) => setTime(e.target.value.slice(0, 5))} />
          <span className="mt-0.5 block text-xs text-slate">Not booked yet? Clear it and set it later.</span></label>
      </div>
      <label className="block"><span className="label">Course</span>
        <select className="field" value={course} onChange={(e) => setCourse(e.target.value)}>{courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      </label>
      <label className="block"><span className="label">Format</span>
        <select className="field" value={format} onChange={(e) => setFormat(e.target.value)}>{formats.map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}</select>
      </label>
      <label className="block"><span className="label">Name (optional)</span>
        <input className="field" maxLength={60} placeholder={courseName} value={label} onChange={(e) => setLabel(e.target.value)} />
        <span className="mt-0.5 block text-xs text-slate">Shown with the date. Leave blank to use the course name.</span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1 h-5 w-5" checked={all} onChange={(e) => setAll(e.target.checked)} />
        <span>Sign up every member. Anyone not playing can drop out before the tee time.</span>
      </label>
      <button className="btn-primary w-full" disabled={pending || !date} onClick={submit}>{pending ? "Adding…" : "Add round"}</button>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-forest-700" : "text-bogey"}`}>{msg.text}</p>}
    </section>
  );
}

export function RemoveRound({ gameId }: { gameId: string }) {
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!confirm) return <button className="shrink-0 text-sm font-semibold text-slate underline" onClick={() => setConfirm(true)}>Remove</button>;
  return (
    <span className="flex shrink-0 flex-col items-end gap-1">
      <span className="flex gap-2">
        <button className="text-sm font-semibold text-bogey" disabled={pending} onClick={() => start(async () => { const r = await removeRound(gameId); if (!r.ok) setErr(r.error); })}>{pending ? "Removing…" : "Remove round"}</button>
        <button className="text-sm text-slate" onClick={() => setConfirm(false)}>Keep</button>
      </span>
      {err && <span role="alert" className="text-xs text-bogey">{err}</span>}
    </span>
  );
}

export function SetRoundTime({ gameId, current }: { gameId: string; current: string | null }) {
  const [open, setOpen] = useState(false);
  const [time, setTime] = useState(current ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open) return <button className="text-sm font-semibold text-forest-700 underline" onClick={() => setOpen(true)}>{current ? "Change time" : "Set tee time"}</button>;
  return (
    <span className="mt-1 flex flex-wrap items-center gap-2">
      <input type="time" step={300} aria-label="Tee time" className="field w-32 py-1" value={time} onChange={(e) => setTime(e.target.value.slice(0, 5))} />
      <button className="text-sm font-semibold text-forest-700" disabled={pending || !time} onClick={() => start(async () => { const r = await setRoundTime(gameId, time); if (r.ok) setOpen(false); else setErr(r.error); })}>{pending ? "Saving…" : "Save time"}</button>
      <button className="text-sm text-slate" onClick={() => setOpen(false)}>Cancel</button>
      {err && <span role="alert" className="w-full text-xs text-bogey">{err}</span>}
    </span>
  );
}
