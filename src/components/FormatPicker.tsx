"use client";

import { useState, useTransition } from "react";
import { setGameFormat } from "@/app/(app)/actions";
import type { FormatOption } from "@/lib/formats";

/**
 * Organizer/admin: which format this week's game is played as. Any of the club's formats, or the day's own
 * game (not scored in the app). Locked once groups are out.
 */
export function FormatPicker({ gameId, options, current, usual, chosen, short, compact = false }: {
  gameId: string; options: FormatOption[]; current: string | null; usual: string | null; chosen: boolean; short: string; compact?: boolean;
}) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const name = (k: string | null) => (k ? options.find((o) => o.key === k)?.name ?? k : `${short}'s own game`);
  const pick = (v: string) => start(async () => {
    setErr(null);
    const r = v === "__usual" ? await setGameFormat(gameId, null, true) : await setGameFormat(gameId, v === "__own" ? null : v);
    if (!r.ok) setErr(r.error);
  });
  return (
    <div className="space-y-1">
      <label className={compact ? "sr-only" : "label"} htmlFor={`fmt-${gameId}`}>This week&apos;s format</label>
      <select id={`fmt-${gameId}`} className="field min-h-11 py-1 text-sm" disabled={pending} value={current ?? "__own"} onChange={(e) => pick(e.target.value)}>
        {options.map((o) => <option key={o.key} value={o.key}>{o.name} ({o.summary}){o.key === usual ? " · usual" : ""}</option>)}
        <option value="__own">{short}&apos;s own game (not scored in the app){usual === null ? " · usual" : ""}</option>
        {chosen && <option value="__usual">↩ Back to the usual ({name(usual)})</option>}
      </select>
      {pending && <p className="text-xs text-slate">Switching…</p>}
      {err && <p role="alert" className="text-sm font-semibold text-birdie">{err}</p>}
    </div>
  );
}
