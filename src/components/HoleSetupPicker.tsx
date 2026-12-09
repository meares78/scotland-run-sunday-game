"use client";

import { useState, useTransition } from "react";
import { setHoleChoice } from "@/app/(app)/actions";
import { choiceFor, describeChoice, type HoleOption } from "@/lib/courseEdit";

/** Organizer/admin: which way each changeable hole is set up for this game. Strokes follow the pick. */
export function HoleSetupPicker({ gameId, options, picks, locked }: { gameId: string; options: HoleOption[]; picks: Record<string, string>; locked: boolean }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  if (!options.length) return null;
  return (
    <div className="space-y-2">
      {options.map((o) => {
        const now = choiceFor(o, picks);
        return (
          <div key={o.key} className="space-y-1">
            <label className="label" htmlFor={`hole-${gameId}-${o.key}`}>{o.name}</label>
            <select id={`hole-${gameId}-${o.key}`} className="field min-h-11 py-1 text-sm" disabled={pending || locked} value={now.key}
              onChange={(e) => start(async () => { setErr(null); const r = await setHoleChoice(gameId, o.key, e.target.value); if (!r.ok) setErr(r.error); })}>
              {o.choices.map((c) => <option key={c.key} value={c.key}>{c.name}{c.key === o.default ? " (usual)" : ""}</option>)}
            </select>
            <p className="text-xs text-slate">{describeChoice(now)}</p>
          </div>
        );
      })}
      {pending && <p className="text-xs text-slate">Updating strokes…</p>}
      {err && <p role="alert" className="text-sm font-semibold text-birdie">{err}</p>}
    </div>
  );
}
