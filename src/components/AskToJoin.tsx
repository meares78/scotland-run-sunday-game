"use client";

import { useState, useTransition } from "react";
import { requestToJoin } from "@/app/(app)/admin/members/actions";

export function AskToJoin() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="space-y-2">
      <button className="btn-primary w-full" disabled={pending} onClick={() => start(async () => {
        const r = await requestToJoin(); setMsg(r.ok ? { ok: true, text: r.message ?? "" } : { ok: false, text: r.error });
      })}>{pending ? "Sending…" : "Ask to join"}</button>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm font-semibold ${msg.ok ? "text-forest-700" : "text-birdie"}`}>{msg.ok ? "✓ " : ""}{msg.text}</p>}
    </div>
  );
}
