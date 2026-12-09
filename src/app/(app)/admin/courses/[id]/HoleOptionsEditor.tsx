"use client";

import { useState } from "react";
import type { HoleChoice, HoleOption } from "@/lib/courseEdit";

type Row = { hole: string; si: string; yards: string; shorter: boolean };
type ChoiceRows = { key: string; name: string; rows: Row[] };
type OptionRows = { key: string; name: string; default: string; choices: ChoiceRows[] };

const newKey = () => Math.random().toString(36).slice(2, 10);
const small = "w-full min-h-11 rounded-lg border border-line bg-paper px-1 text-center text-base focus:border-forest-700 focus:outline-none";

function toRows(o: HoleOption): OptionRows {
  return {
    key: o.key, name: o.name, default: o.default,
    choices: o.choices.map((c) => {
      const holes = [...new Set([...Object.keys(c.si), ...Object.keys(c.yards)])].sort((a, b) => +a - +b);
      return { key: c.key, name: c.name, rows: holes.map((h) => ({ hole: h, si: c.si[h] != null ? String(c.si[h]) : "", yards: c.yards[h] ? String(Math.abs(c.yards[h])) : "", shorter: (c.yards[h] ?? 0) < 0 })) };
    }),
  };
}

function fromRows(o: OptionRows): HoleOption {
  return {
    key: o.key, name: o.name, default: o.default,
    choices: o.choices.map((c): HoleChoice => {
      const si: Record<string, number> = {}, yards: Record<string, number> = {};
      for (const r of c.rows) {
        if (!r.hole.trim()) continue;
        if (r.si.trim()) si[String(Number(r.hole))] = Number(r.si);
        if (r.yards.trim() && Number(r.yards) !== 0) yards[String(Number(r.hole))] = (r.shorter ? -1 : 1) * Number(r.yards);
      }
      return { key: c.key, name: c.name, si, yards };
    }),
  };
}

/** Holes that can be set up more than one way (two greens on a hole). The organizer picks one way for each game. */
export function HoleOptionsEditor({ value, onChange }: { value: HoleOption[]; onChange: (v: HoleOption[]) => void }) {
  const [opts, setOpts] = useState<OptionRows[]>(() => value.map(toRows));
  const set = (next: OptionRows[]) => { setOpts(next); onChange(next.map(fromRows)); };
  const setOpt = (i: number, o: Partial<OptionRows>) => set(opts.map((x, j) => (j === i ? { ...x, ...o } : x)));
  const setChoice = (i: number, k: number, c: Partial<ChoiceRows>) =>
    setOpt(i, { choices: opts[i].choices.map((x, j) => (j === k ? { ...x, ...c } : x)) });
  const setRow = (i: number, k: number, r: number, v: Partial<Row>) =>
    setChoice(i, k, { rows: opts[i].choices[k].rows.map((x, j) => (j === r ? { ...x, ...v } : x)) });

  return (
    <section className="card space-y-3 p-4">
      <h2 className="font-semibold text-forest-900">Holes that can be set up different ways</h2>
      <p className="text-sm text-slate">For a hole with two greens (or a temporary green): list each way it can be played and what changes. The organizer picks one for each game; new games use the default.</p>
      {opts.map((o, i) => (
        <div key={o.key} className="space-y-3 rounded-xl border border-line p-3">
          <label className="block"><span className="label">Name</span>
            <input className="field" maxLength={40} placeholder="Hole 2 green" value={o.name} onChange={(e) => setOpt(i, { name: e.target.value })} /></label>
          {o.choices.map((c, k) => (
            <div key={c.key} className="space-y-2 rounded-lg bg-forest-50 p-3">
              <div className="flex items-end gap-2">
                <label className="block flex-1"><span className="label">Way {k + 1}</span>
                  <input className="field" maxLength={40} placeholder={k === 0 ? "Right green" : "Left green"} value={c.name} onChange={(e) => setChoice(i, k, { name: e.target.value })} /></label>
                <label className="flex min-h-12 items-center gap-1.5 text-sm">
                  <input type="radio" className="size-5" name={`default-${o.key}`} checked={o.default === c.key} onChange={() => setOpt(i, { default: c.key })} /> Default
                </label>
              </div>
              {c.rows.length > 0 && (
                <div className="grid grid-cols-[3rem_1fr_1fr_5.5rem_1.5rem] gap-1.5 text-center text-xs text-slate">
                  <span>Hole</span><span>Stroke index</span><span>Yards</span><span /><span />
                  {c.rows.map((r, n) => (
                    <div key={n} className="contents">
                      <input aria-label="Hole" className={small} inputMode="numeric" value={r.hole} onChange={(e) => setRow(i, k, n, { hole: e.target.value })} />
                      <input aria-label="Stroke index" className={small} inputMode="numeric" placeholder="same" value={r.si} onChange={(e) => setRow(i, k, n, { si: e.target.value })} />
                      <input aria-label="Yards change" className={small} inputMode="numeric" placeholder="0" value={r.yards} onChange={(e) => setRow(i, k, n, { yards: e.target.value })} />
                      <select aria-label="Shorter or longer" className={small} value={r.shorter ? "s" : "l"} onChange={(e) => setRow(i, k, n, { shorter: e.target.value === "s" })}>
                        <option value="s">shorter</option><option value="l">longer</option>
                      </select>
                      <button type="button" aria-label="Remove" className="text-lg text-birdie" onClick={() => setChoice(i, k, { rows: c.rows.filter((_, j) => j !== n) })}>×</button>
                    </div>
                  ))}
                </div>
              )}
              <p className="text-xs text-slate">{c.rows.length ? "Yards are compared with the scorecard and apply to every set of tees. Leave stroke index blank if it doesn't change." : "Same as the scorecard."}</p>
              <div className="flex gap-3 text-sm">
                <button type="button" className="font-semibold text-forest-700" onClick={() => setChoice(i, k, { rows: [...c.rows, { hole: "", si: "", yards: "", shorter: true }] })}>+ A hole that changes</button>
                {o.choices.length > 2 && <button type="button" className="ml-auto text-birdie" onClick={() => setOpt(i, { choices: o.choices.filter((_, j) => j !== k), default: o.default === c.key ? o.choices[0].key : o.default })}>Remove this way</button>}
              </div>
            </div>
          ))}
          <div className="flex gap-3 text-sm">
            {o.choices.length < 4 && <button type="button" className="font-semibold text-forest-700" onClick={() => setOpt(i, { choices: [...o.choices, { key: newKey(), name: "", rows: [] }] })}>+ Another way</button>}
            <button type="button" className="ml-auto text-birdie" onClick={() => set(opts.filter((_, j) => j !== i))}>Remove</button>
          </div>
        </div>
      ))}
      <button type="button" className="btn-outline w-full" onClick={() => {
        const a = newKey(), b = newKey();
        set([...opts, { key: newKey(), name: "", default: a, choices: [{ key: a, name: "", rows: [{ hole: "", si: "", yards: "", shorter: true }] }, { key: b, name: "", rows: [] }] }]);
      }}>+ Add a hole that can change</button>
    </section>
  );
}
