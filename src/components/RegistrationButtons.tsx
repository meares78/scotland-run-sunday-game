"use client";

import { useState, useTransition } from "react";
import { registerForGame, setGroupPreference, withdrawFromGame, volunteerToOrganize, type ActionResult } from "@/app/(app)/actions";

export function ImInButton({ gameId, registered, open, size = "lg" }: { gameId: string; registered: boolean; open: boolean; size?: "lg" | "sm" }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: (id: string) => Promise<ActionResult>) =>
    start(async () => {
      setError(null);
      const r = await fn(gameId);
      if (!r.ok) setError(r.error);
    });

  if (!open) {
    return <p className="text-sm font-semibold text-slate">{registered ? "You're in. Registration is closed." : "Registration is closed."}</p>;
  }
  const cls = size === "lg" ? "w-full text-lg min-h-14" : "";
  return (
    <div className="space-y-2">
      {registered ? (
        <button className={`btn-outline ${cls}`} disabled={pending} onClick={() => run(withdrawFromGame)}>
          {pending ? "Withdrawing…" : "Withdraw"}
        </button>
      ) : (
        <button className={`btn-gold ${cls}`} disabled={pending} onClick={() => run(registerForGame)}>
          {pending ? "Signing you up…" : "I'm In"}
        </button>
      )}
      {error && <p role="alert" className="text-sm font-semibold text-birdie">{error}</p>}
    </div>
  );
}

export function OrganizeButton({ gameId }: { gameId: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  if (confirming) {
    return (
      <div className="rounded-xl bg-forest-50 p-3 text-sm">
        <p className="mb-2 font-semibold text-forest-900">Run this Sunday&apos;s game? You&apos;ll manage sign-ups, groups and final results.</p>
        <div className="flex gap-2">
          <button className="btn-primary min-h-11 px-4" disabled={pending}
            onClick={() => start(async () => { const r = await volunteerToOrganize(gameId); if (!r.ok) setError(r.error); setConfirming(false); })}>
            {pending ? "Saving…" : "Yes, I'll organize"}
          </button>
          <button className="btn-quiet min-h-11 px-4" onClick={() => setConfirming(false)}>Cancel</button>
        </div>
        {error && <p role="alert" className="mt-2 font-semibold text-birdie">{error}</p>}
      </div>
    );
  }
  return (
    <>
      <button className="text-sm font-semibold text-forest-700 underline underline-offset-4" onClick={() => setConfirming(true)}>
        Volunteer to organize
      </button>
      {error && <p role="alert" className="mt-1 text-sm font-semibold text-birdie">{error}</p>}
    </>
  );
}

/** After "I'm In": need a group, or already have one (and who with). */
export function GroupChoice({ gameId, ownGroup, note, open }: { gameId: string; ownGroup: boolean; note: string | null; open: boolean }) {
  const [own, setOwn] = useState(ownGroup);
  const [text, setText] = useState(note ?? "");
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const save = (nextOwn: boolean, nextNote: string) =>
    start(async () => {
      setMsg(null);
      const r = await setGroupPreference(gameId, nextOwn, nextNote);
      setMsg(r.ok ? { ok: true, text: "Saved" } : { ok: false, text: r.error });
    });

  if (!open) {
    return (
      <p className="rounded-xl bg-cream p-3 text-sm">
        {ownGroup ? <>You&apos;re playing in <b>your own group</b>{note ? `: ${note}` : ""}.</> : <>The organizer will <b>put you in a group</b>.</>}
      </p>
    );
  }
  const opt = (value: boolean, title: string, sub: string) => (
    <button type="button" role="radio" aria-checked={own === value} disabled={pending}
      onClick={() => { setOwn(value); if (!value) save(false, ""); }}
      className={`rounded-xl border-2 p-3 text-left ${own === value ? "border-forest-700 bg-forest-50" : "border-line bg-paper"}`}>
      <span className="block font-semibold text-forest-900">{own === value ? "● " : "○ "}{title}</span>
      <span className="block text-xs text-slate">{sub}</span>
    </button>
  );
  return (
    <div className="space-y-2">
      <p className="label">Your group</p>
      <div role="radiogroup" aria-label="Your group" className="grid grid-cols-2 gap-2">
        {opt(false, "Put me in a group", "The organizer groups you")}
        {opt(true, "I have my own group", "Just need to keep score")}
      </div>
      {own && (
        <div className="space-y-2">
          <label htmlFor="group_note" className="text-sm text-slate">Who are you playing with? (helps the organizer link you up)</label>
          <div className="flex gap-2">
            <input id="group_note" className="field min-w-0 flex-1" maxLength={120} placeholder="e.g. Joe Benson + 2 guests" value={text} onChange={(e) => setText(e.target.value)} />
            <button type="button" className="btn-primary shrink-0 px-4" disabled={pending} onClick={() => save(true, text)}>{pending ? "…" : "Save"}</button>
          </div>
          <p className="text-xs text-slate">At least one other golfer in the game must be in your group.</p>
        </div>
      )}
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm font-semibold ${msg.ok ? "text-forest-700" : "text-birdie"}`}>{msg.ok ? "✓ " : ""}{msg.text}</p>}
    </div>
  );
}
