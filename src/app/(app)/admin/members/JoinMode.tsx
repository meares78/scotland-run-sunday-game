"use client";

import { useState, useTransition } from "react";
import { setJoinMode } from "./actions";

/** Who can join: anyone signing up, or only the member list (others send a request). */
export function JoinMode({ mode, hasList }: { mode: "open" | "list"; hasList: boolean }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const pick = (m: "open" | "list") => start(async () => { setMsg(null); const r = await setJoinMode(m); setMsg(r.ok ? { ok: true, text: r.message ?? "" } : { ok: false, text: r.error }); });
  const opt = (m: "open" | "list", title: string, text: string) => (
    <button type="button" disabled={pending || (m === "list" && !hasList)} onClick={() => mode !== m && pick(m)}
      className={`w-full rounded-xl border p-3 text-left ${mode === m ? "border-forest-700 bg-forest-50" : "border-line"} disabled:opacity-50`}>
      <span className="flex items-center gap-2 font-semibold text-forest-900"><span aria-hidden>{mode === m ? "◉" : "○"}</span>{title}</span>
      <span className="mt-0.5 block text-sm text-slate">{text}</span>
    </button>
  );
  return (
    <section className="card space-y-2 p-4">
      <h2 className="font-semibold text-forest-900">Who can join</h2>
      {opt("list", "Members only", hasList ? "People whose email is on the member list join straight away. Anyone else sends a join request for you to approve." : "Upload the member list first.")}
      {opt("open", "Anyone who signs up", "Anyone who creates an account at this app's address joins the club.")}
      <p className="text-xs text-slate">Golfers already in the app keep their access either way. Email invites always let someone straight in.</p>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm font-semibold ${msg.ok ? "text-forest-700" : "text-birdie"}`}>{msg.ok ? "✓ " : ""}{msg.text}</p>}
    </section>
  );
}
