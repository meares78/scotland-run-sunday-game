"use client";

import { useUnits } from "@/components/Units";
import { useState } from "react";
import type { ClubRules, FormatSetting } from "@/lib/club";
import { GAME_TYPES, examplePayout, formatKeyFor, fullRules, gameTypeKey, type FullRules } from "@/lib/clubConfig";
import { formatSummary } from "@/lib/gameModel";


/** The club's formats: each a game type with its own pots and payout rules. */
export function FormatsEditor({ formats, usedBy, onChange }: {
  formats: FormatSetting[];
  /** format key -> the days that use it (a format in use can't be removed). */
  usedBy: Record<string, string[]>;
  onChange: (f: FormatSetting[]) => void;
}) {
  const [open, setOpen] = useState<string | null>(formats.length === 1 ? formats[0].key : null);
  const set = (key: string, patch: Partial<FormatSetting>) => onChange(formats.map((f) => (f.key === key ? { ...f, ...patch } : f)));
  const add = () => {
    const name = `New format ${formats.length + 1}`;
    const key = formatKeyFor(name, formats.map((f) => f.key));
    onChange([...formats, { key, name, rules: { ...fullRules(undefined) } }]);
    setOpen(key);
  };
  return (
    <div className="space-y-2">
      {formats.map((f) => (
        <div key={f.key} className="rounded-xl border border-line">
          <button type="button" className="flex w-full items-center justify-between gap-3 p-3 text-left" aria-expanded={open === f.key}
            onClick={() => setOpen(open === f.key ? null : f.key)}>
            <span className="min-w-0">
              <span className="block font-semibold">{f.name || "Untitled format"}</span>
              <span className="block text-xs text-slate">{formatSummary(fullRules(f.rules))}{usedBy[f.key]?.length ? ` · ${usedBy[f.key].join(", ")}` : ""}</span>
            </span>
            <span aria-hidden className="text-slate">{open === f.key ? "▾" : "▸"}</span>
          </button>
          {open === f.key && (
            <div className="space-y-4 border-t border-line p-3">
              <div>
                <label className="label" htmlFor={`fn-${f.key}`}>Name</label>
                <input id={`fn-${f.key}`} className="field" maxLength={40} value={f.name} onChange={(e) => set(f.key, { name: e.target.value })} />
              </div>
              <RulesEditor id={f.key} rules={fullRules(f.rules)} onChange={(rules) => set(f.key, { rules })} />
              {formats.length > 1 && (
                usedBy[f.key]?.length
                  ? <p className="text-xs text-slate">Used by {usedBy[f.key].join(", ")}: pick another format for {usedBy[f.key].length === 1 ? "that day" : "those days"} to remove it.</p>
                  : <button type="button" className="btn-quiet w-full border border-line text-sm" onClick={() => onChange(formats.filter((x) => x.key !== f.key))}>Remove this format</button>
              )}
            </div>
          )}
        </div>
      ))}
      {formats.length < 12 && <button type="button" className="btn-outline w-full" onClick={add}>+ Add a format</button>}
    </div>
  );
}

function RulesEditor({ id, rules, onChange }: { id: string; rules: FullRules; onChange: (r: ClubRules) => void }) {
  const set = <K extends keyof FullRules>(k: K, v: FullRules[K]) => onChange({ ...rules, [k]: v });
  const u = useUnits();
  const $ = u.amount;
  const [field, setField] = useState(12);
  const ex = examplePayout(rules, field);
  const kind = rules.format.kind;
  const bb = rules.format.kind === "better_ball" ? rules.format : null;
  const mainLabel = kind === "stableford" ? "Stableford" : kind === "better_ball" ? "Team pot" : "Low net";
  const num = (fid: string, label: string, value: number, setv: (n: number) => void, opts: { min: number; max: number; step?: number; prefix?: string; suffix?: string; help?: string; fill?: boolean }) => (
    <div>
      <label className="label" htmlFor={`${fid}-${id}`}>{label}</label>
      <div className="flex min-w-0 items-center gap-1.5">
        {opts.prefix && <span className="text-slate">{opts.prefix}</span>}
        <input id={`${fid}-${id}`} type="number" inputMode="numeric" className={`field ${opts.fill ? "w-full min-w-0 px-3" : "w-28"}`}
          min={opts.min} max={opts.max} step={opts.step ?? 1} aria-describedby={opts.help ? `${fid}-${id}-help` : undefined}
          value={Number.isFinite(value) ? value : ""} onChange={(e) => setv(e.target.value === "" ? NaN : Number(e.target.value))} />
        {opts.suffix && <span className="text-sm text-slate">{opts.suffix}</span>}
      </div>
      {opts.help && <p id={`${fid}-${id}-help`} className="mt-1 text-xs text-slate">{opts.help}</p>}
    </div>
  );
  const fee = (fid: string, label: string, k: "feeLowNetCents" | "feeLowGrossCents" | "feeSkinsCents" | "feeTwosCents") =>
    num(fid, label, rules[k] / 100, (n) => set(k, Math.round(n * 100)), { min: 0, max: 1000, prefix: u.prefix || undefined, suffix: u.suffix || undefined, fill: true });

  return (
    <div className="space-y-4">
      <div>
        <label className="label" htmlFor={`gt-${id}`}>Game</label>
        <select id={`gt-${id}`} className="field" value={gameTypeKey(rules.format)}
          onChange={(e) => {
            const spec = GAME_TYPES.find((g) => g.key === e.target.value)!.spec;
            onChange({ ...rules, format: spec, feeLowGrossCents: spec.kind === "stroke" ? rules.feeLowGrossCents : 0 });
          }}>
          {GAME_TYPES.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
        </select>
        {kind === "stableford" && <p className="mt-1 text-xs text-slate">5 double eagle, 4 eagle, 3 birdie, 2 par, 1 bogey, 0 double bogey or worse. Most points wins.</p>}
        {bb && <p className="mt-1 text-xs text-slate">{bb.teamSize === 4 ? "Each group is a team." : "The organizer pairs golfers within each group."} Teams are paid by places, split evenly between teammates.</p>}
      </div>
      {bb?.teamSize === 4 && (
        <div>
          <label className="label" htmlFor={`bc-${id}`}>Balls that count on each hole</label>
          <select id={`bc-${id}`} className="field w-28" value={bb.ballsCount} onChange={(e) => set("format", { ...bb, ballsCount: Number(e.target.value) })}>
            {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
      )}

      <div>
        <p className="label">Entry fees per golfer ($0 = not played)</p>
        <div className={`grid gap-3 ${kind === "stroke" ? "grid-cols-2" : "grid-cols-3"}`}>
          {fee("f-main", mainLabel, "feeLowNetCents")}
          {kind === "stroke" && fee("f-gross", "Low gross", "feeLowGrossCents")}
          {fee("f-skins", "Skins", "feeSkinsCents")}
          {fee("f-twos", "Twos", "feeTwosCents")}
        </div>
        {kind === "stroke" && rules.feeLowGrossCents > 0 && <p className="mt-1 text-xs text-slate">Nobody is paid in both low net and low gross: they keep the bigger payout and the next golfer gets the other.</p>}
      </div>

      {num("min", "Golfers needed for an official game", rules.minPlayers, (n) => set("minPlayers", n), { min: 2, max: 60, suffix: "golfers", help: "Below this, the round is played but nothing is paid out." })}
      {num("paid", bb ? "Teams paid" : "Places paid", Math.round(rules.paidFraction * 100), (n) => set("paidFraction", n / 100), { min: 5, max: 50, step: 5, suffix: bb ? "% of the teams" : "% of the field", help: "Rounded up: 25% of 10 pays 3 places." })}
      {num("curve", "Last paid place gets", Math.round(rules.payoutLastToFirst * 100), (n) => set("payoutLastToFirst", n / 100), { min: 5, max: 100, step: 5, suffix: "% of first place", help: "With 2 to 5 places paid, the standard splits are used (e.g. 50/30/20)." })}
      {rules.feeSkinsCents > 0 && (
        <fieldset>
          <legend className="label">Skins</legend>
          <div className="flex gap-6">
            {(["gross", "net"] as const).map((b) => (
              <label key={b} className="flex min-h-11 items-center gap-2"><input type="radio" name={`skinsBasis-${id}`} className="h-5 w-5 accent-forest-700"
                checked={rules.skinsBasis === b} onChange={() => set("skinsBasis", b)} />{b === "gross" ? "Gross" : "Net"}</label>
            ))}
          </div>
          <label className="flex min-h-11 items-center justify-between gap-3">
            <span>A skin needs a birdie or better</span>
            <input type="checkbox" role="switch" aria-label="A skin needs a birdie or better" className="h-6 w-6 accent-forest-700"
              checked={rules.skinsMaxToPar === -1} onChange={(e) => set("skinsMaxToPar", e.target.checked ? -1 : null)} />
          </label>
        </fieldset>
      )}
      {rules.feeTwosCents > 0 && (
        <label className="flex min-h-11 items-center justify-between gap-3">
          <span><span className="block">Twos count on par 3s only</span><span className="block text-xs text-slate">Off: a 2 on any hole counts.</span></span>
          <input type="checkbox" role="switch" aria-label="Twos count on par 3s only" className="h-6 w-6 accent-forest-700"
            checked={rules.twosParThreesOnly} onChange={(e) => set("twosParThreesOnly", e.target.checked)} />
        </label>
      )}
      {num("allow", "Handicap allowance", rules.allowancePct, (n) => set("allowancePct", n), { min: 50, max: 100, suffix: "% of course handicap", help: "100% = full handicap. Used when the organizer locks in handicaps." })}
      {num("group", "Golfers from the game in each group, at least", rules.minGolfersPerGroup, (n) => set("minGolfersPerGroup", n), { min: 1, max: 4, help: "Others in the group can be playing their own round." })}

      <div className="rounded-xl bg-cream p-3 text-sm">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={`ex-${id}`} className="font-semibold text-forest-900">Example: a field of</label>
          <input id={`ex-${id}`} type="number" className="field min-h-9 w-20 py-1" min={2} max={80} value={field}
            onChange={(e) => setField(Math.max(2, Math.min(80, Number(e.target.value) || 2)))} />
        </div>
        {ex.official ? (
          <ul className="mt-2 space-y-0.5">
            {rules.feeLowNetCents > 0 && <li><b>{mainLabel}</b> {$(ex.lowNet)}{ex.teams != null ? ` (${ex.teams} teams)` : ""}: {ex.places.map($).join(" · ")}{ex.teams != null ? ", per team" : ""}</li>}
            {rules.feeLowGrossCents > 0 && <li><b>Low gross</b> {$(ex.lowGross)}: {ex.grossPlaces.map($).join(" · ")}</li>}
            {rules.feeSkinsCents > 0 && <li><b>Skins</b> {$(ex.skins)}, split among the skins won</li>}
            {rules.feeTwosCents > 0 && <li><b>Twos</b> {$(ex.twos)}, split among the twos made</li>}
          </ul>
        ) : <p className="mt-2 text-slate">Below the {rules.minPlayers}-golfer minimum: no official payouts.</p>}
      </div>
    </div>
  );
}
