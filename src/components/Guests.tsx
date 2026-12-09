"use client";

import { useState, useTransition } from "react";
import { bringGuest, removeGuest } from "@/app/(app)/guestActions";

/** "Bring a guest": name, Handicap Index and tees. Guests play the main game only: no app, no bets. */
export function BringGuest({ gameId, tees, members, me }: {
  gameId: string; tees: string[];
  /** Organizer: whose guest this is. Null for a member bringing their own. */
  members: { id: string; name: string }[] | null; me: string;
}) {
  const blank = { first: "", last: "", index: "", tee: "", forId: members ? (members.find((m) => m.id === me)?.id ?? members[0]?.id ?? "") : "" };
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(blank);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  if (!open) return (
    <div className="mt-3 space-y-2">
      {msg?.ok && <p role="status" className="text-sm font-semibold text-forest-700">✓ {msg.text}</p>}
      <button className="btn-quiet w-full border border-line" onClick={() => { setOpen(true); setMsg(null); }}>+ {members ? "Add a guest" : "Bring a guest"}</button>
    </div>
  );
  return (
    <form className="card mt-3 space-y-3 p-4" onSubmit={(e) => {
      e.preventDefault();
      start(async () => {
        setMsg(null);
        const r = await bringGuest(gameId, f);
        if (r.ok) { setOpen(false); setF(blank); }
        setMsg(r.ok ? { ok: true, text: r.message ?? "Added." } : { ok: false, text: r.error });
      });
    }}>
      <h3 className="font-semibold text-forest-900">{members ? "Add a guest" : "Bring a guest"}</h3>
      <p className="text-sm text-slate">Guests play the main game only. They don&apos;t get the app and can&apos;t be in bets. They pay their entry and collect any winnings directly.</p>
      {members && (
        <label className="block"><span className="label">Guest of</span>
          <select className="field" value={f.forId} onChange={(e) => setF({ ...f, forId: e.target.value })}>
            {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select></label>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label className="block"><span className="label">First name</span>
          <input className="field" required maxLength={40} autoCapitalize="words" value={f.first} onChange={(e) => setF({ ...f, first: e.target.value })} /></label>
        <label className="block"><span className="label">Last name</span>
          <input className="field" required maxLength={40} autoCapitalize="words" value={f.last} onChange={(e) => setF({ ...f, last: e.target.value })} /></label>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="block"><span className="label">Handicap Index</span>
          <input className="field" required inputMode="decimal" placeholder="e.g. 12.4 or +1.2" value={f.index} onChange={(e) => setF({ ...f, index: e.target.value })} /></label>
        <label className="block"><span className="label">Tees</span>
          <select className="field" value={f.tee} onChange={(e) => setF({ ...f, tee: e.target.value })}>
            <option value="">Choose…</option>
            {tees.map((t) => <option key={t} value={t}>{t}</option>)}
          </select></label>
      </div>
      {msg && !msg.ok && <p role="alert" className="text-sm font-semibold text-birdie">{msg.text}</p>}
      <div className="flex gap-2">
        <button className="btn-primary flex-1" disabled={pending}>{pending ? "Adding…" : "Add guest"}</button>
        <button type="button" className="btn-quiet" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

export function RemoveGuest({ gameId, guestId, name }: { gameId: string; guestId: string; name: string }) {
  const [asking, setAsking] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!asking) return <button className="shrink-0 px-2 text-xs font-semibold text-birdie" aria-label={`Take ${name} out`} onClick={(e) => { e.stopPropagation(); setAsking(true); }}>Remove</button>;
  return (
    <span className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
      <button className="rounded-lg bg-birdie px-2 py-1 text-xs font-semibold text-white" disabled={pending}
        onClick={() => start(async () => { const r = await removeGuest(gameId, guestId); if (!r.ok) setErr(r.error); setAsking(false); })}>
        {pending ? "…" : "Take out"}
      </button>
      <button className="px-1 text-xs text-slate" onClick={() => setAsking(false)}>Keep</button>
      {err && <span role="alert" className="text-xs text-birdie">{err}</span>}
    </span>
  );
}
