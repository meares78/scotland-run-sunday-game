"use client";

import { useMemo, useState, useTransition } from "react";
import { HandicapInput } from "@/components/HandicapInput";
import { formatHandicap, parseHandicapIndex } from "@/engine/handicap";
import type { Hole } from "@/engine/competition";
import { buildSnapshot, type Tee } from "@/lib/gameModel";
import { addGolfer, moveGolfer, saveHandicaps, setGolferStatus, setTeam, updateGroup, type Result } from "../../../gameActions";

function useRunner() {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<Result>, after?: (r: Result) => void) =>
    start(async () => {
      setError(null);
      const r = await fn();
      if (!r.ok) setError(r.error);
      after?.(r);
    });
  return { pending, error, run };
}

const Err = ({ error }: { error: string | null }) =>
  error ? <p role="alert" className="text-sm font-semibold text-birdie">{error}</p> : null;

// ---------------------------------------------------------------- handicaps

export interface HcpRow {
  id: string;
  name: string;
  index: string; // display form: "12.4", "+1.2", ""
  teeId: string;
  saved: { index: string; teeId: string } | null;
}

export function HandicapTable({ gameId, rows: initial, tees, holes, allowancePct = 100 }: { gameId: string; rows: HcpRow[]; tees: Tee[]; holes: Hole[]; allowancePct?: number }) {
  const [rows, setRows] = useState(initial);
  const [done, setDone] = useState<string | null>(null);
  const { pending, error, run } = useRunner();
  const set = (id: string, patch: Partial<HcpRow>) => { setDone(null); setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r))); };
  const preview = (r: HcpRow) => {
    const tee = tees.find((t) => t.id === r.teeId);
    if (!tee || !r.index.trim()) return null;
    try {
      return buildSnapshot(parseHandicapIndex(r.index), tee, holes, allowancePct).playing_handicap;
    } catch {
      return null;
    }
  };
  const unsaved = rows.filter((r) => !r.saved || r.saved.index !== r.index.trim() || r.saved.teeId !== r.teeId).length;

  return (
    <div className="space-y-3">
      <ul className="divide-y divide-line">
        {rows.map((r) => {
          const ph = preview(r);
          return (
            <li key={r.id} className="space-y-2 py-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{r.name}</span>
                <span className="text-sm text-slate">
                  Plays <b className="text-charcoal">{ph == null ? "–" : formatHandicap(ph)}</b>
                </span>
              </div>
              <div className="grid grid-cols-[1fr_8rem] gap-2">
                <HandicapInput compact value={r.index} onChange={(v) => set(r.id, { index: v })} placeholder="Index" />
                <select className="field !min-h-11 px-2" aria-label={`Tee for ${r.name}`} value={r.teeId} onChange={(e) => set(r.id, { teeId: e.target.value })}>
                  {tees.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>
              </div>
              {!r.index.trim() && <p className="text-xs font-semibold text-birdie">No Handicap Index on their profile. Enter one.</p>}
            </li>
          );
        })}
      </ul>
      <button className="btn-primary w-full" disabled={pending}
        onClick={() => run(() => saveHandicaps(gameId, rows.map((r) => ({ userId: r.id, index: r.index, teeId: r.teeId }))), (res) => {
          if (res.ok) {
            setRows((rs) => rs.map((r) => ({ ...r, saved: { index: r.index.trim(), teeId: r.teeId } })));
            setDone(res.message ?? "Saved");
          }
        })}>
        {pending ? "Saving…" : unsaved ? `Save handicaps (${unsaved} changed)` : "Save handicaps"}
      </button>
      {done && <p role="status" className="text-sm font-semibold text-forest-700">✓ {done}</p>}
      <Err error={error} />
    </div>
  );
}

// ---------------------------------------------------------------- field

export function AddGolfer({ gameId, options }: { gameId: string; options: { id: string; name: string }[] }) {
  const [pick, setPick] = useState("");
  const { pending, error, run } = useRunner();
  if (options.length === 0) return null;
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <select className="field min-w-0 flex-1" aria-label="Golfer to add" value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">Add a golfer…</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        <button className="btn-outline shrink-0" disabled={!pick || pending} onClick={() => run(() => addGolfer(gameId, pick), () => setPick(""))}>
          {pending ? "…" : "Add"}
        </button>
      </div>
      <Err error={error} />
    </div>
  );
}

export function StatusSelect({ gameId, userId, status, choices }: {
  gameId: string; userId: string; status: string; choices: { value: "active" | "withdrawn" | "dnf" | "dq"; label: string }[];
}) {
  const { pending, error, run } = useRunner();
  return (
    <span className="inline-flex flex-col items-end">
      <select className="rounded-lg border border-line bg-paper px-2 py-1.5 text-sm" aria-label="Status" disabled={pending} value={status}
        onChange={(e) => run(() => setGolferStatus(gameId, userId, e.target.value as never))}>
        {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
      </select>
      <Err error={error} />
    </span>
  );
}

// ---------------------------------------------------------------- groups

export interface GroupEdit {
  id: string;
  name: string;
  teeTime: string;
  startHole: number;
  keeperId: string | null;
  members: { id: string; name: string; ph: number | null; ownGroup: boolean; team?: number | null; guest?: boolean }[];
}

export function GroupsEditor({ gameId, groups, ungrouped, pairs = false }: {
  gameId: string; groups: GroupEdit[]; ungrouped: { id: string; name: string; ownGroup: boolean; note: string | null }[];
  /** 2-man better ball: pick each golfer's pair within the group. */
  pairs?: boolean;
}) {
  const { pending, error, run } = useRunner();
  const names = useMemo(() => groups.map((g) => ({ id: g.id, name: g.name })), [groups]);
  return (
    <div className={`space-y-3 ${pending ? "opacity-60" : ""}`}>
      <Err error={error} />
      {ungrouped.length > 0 && (
        <div className="rounded-xl border border-gold-500 bg-gold-100 p-3">
          <p className="mb-2 text-sm font-semibold text-forest-950">Not in a group yet</p>
          <ul className="space-y-2">
            {ungrouped.map((u) => (
              <li key={u.id} className="flex items-center justify-between gap-2">
                <span className="min-w-0">
                  <span className="block font-semibold">{u.name}</span>
                  {u.ownGroup && <span className="block text-xs text-forest-900">Own group{u.note ? `: ${u.note}` : ""}</span>}
                </span>
                <select className="rounded-lg border border-line bg-paper px-2 py-1.5 text-sm" aria-label={`Group for ${u.name}`} value="" disabled={pending}
                  onChange={(e) => e.target.value && run(() => moveGolfer(gameId, u.id, e.target.value))}>
                  <option value="">Put in…</option>
                  {names.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
                  <option value="new">+ New group</option>
                </select>
              </li>
            ))}
          </ul>
        </div>
      )}
      {groups.map((g) => (
        <div key={g.id} className="rounded-xl border border-line p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="font-display text-lg text-forest-900">{g.name}</h3>
            <span className="text-xs text-slate">{g.members.length} golfers</span>
          </div>
          <div className="mb-3 grid grid-cols-2 gap-2">
            <label className="text-xs font-semibold text-slate">Tee time
              <input type="time" className="field !min-h-11 mt-1 px-2" defaultValue={g.teeTime} disabled={pending}
                onBlur={(e) => e.target.value !== g.teeTime && run(() => updateGroup(gameId, g.id, { teeTime: e.target.value }))} />
            </label>
            <label className="text-xs font-semibold text-slate">Starts on hole
              <select className="field !min-h-11 mt-1 px-2" value={g.startHole} disabled={pending}
                onChange={(e) => run(() => updateGroup(gameId, g.id, { startHole: Number(e.target.value) }))}>
                {Array.from({ length: 18 }, (_, i) => i + 1).map((h) => <option key={h} value={h}>{h}</option>)}
              </select>
            </label>
          </div>
          {g.members.length === 1 && (
            <p className="mb-1 text-xs font-semibold text-birdie">Needs at least one more golfer from the game.</p>
          )}
          {pairs && (() => {
            // 2-man better ball: flag a golfer left on their own (they'd play alone against pairs)
            const sizes = [1, 2].map((t) => g.members.filter((m) => m.team === t).length);
            const solo = sizes.map((n, i) => (n === 1 ? (i === 0 ? "Team A" : "Team B") : null)).filter(Boolean);
            return solo.length > 0 && g.members.length > 1
              ? <p className="mb-1 text-xs font-semibold text-birdie">{solo.join(" and ")} {solo.length === 1 ? "has" : "have"} one golfer, playing alone against pairs. Make a team of 3, or move someone.</p>
              : null;
          })()}
          {g.members.length === 0 ? (
            <p className="text-sm text-slate">Empty. Move golfers here, or leave it and it&apos;s removed when you publish.</p>
          ) : (
            <ul className="divide-y divide-line">
              {g.members.map((m) => (
                <li key={m.id} className="flex min-h-12 items-center justify-between gap-2">
                  <span className="min-w-0 truncate">
                    <span className="font-semibold">{m.name}</span>
                    <span className="ml-2 text-sm text-slate">{m.ph == null ? "" : formatHandicap(m.ph)}</span>
                    {m.ownGroup && <span className="ml-2 pill bg-gold-100 text-forest-950">own group</span>}
                  </span>
                  {pairs && (
                    <select className={`shrink-0 rounded-lg border px-2 py-1.5 text-sm ${m.team ? "border-line bg-paper" : "border-birdie bg-gold-100"}`}
                      aria-label={`Team for ${m.name}`} value={m.team ?? ""} disabled={pending}
                      onChange={(e) => e.target.value && run(() => setTeam(gameId, m.id, Number(e.target.value)))}>
                      {!m.team && <option value="">Pair?</option>}
                      {[1, 2].map((t) => <option key={t} value={t}>{t === 1 ? "Team A" : "Team B"}</option>)}
                    </select>
                  )}
                  <select className="shrink-0 rounded-lg border border-line bg-paper px-2 py-1.5 text-sm" aria-label={`Move ${m.name}`} value={g.id} disabled={pending}
                    onChange={(e) => run(() => moveGolfer(gameId, m.id, e.target.value))}>
                    {names.map((n) => <option key={n.id} value={n.id}>{n.id === g.id ? n.name : `→ ${n.name}`}</option>)}
                    <option value="new">→ New group</option>
                  </select>
                </li>
              ))}
            </ul>
          )}
          {g.members.length > 0 && (
            <label className="mt-2 block text-xs font-semibold text-slate">Scorekeeper
              <select className="field !min-h-11 mt-1 px-2" value={g.keeperId ?? ""} disabled={pending}
                onChange={(e) => run(() => updateGroup(gameId, g.id, { scorekeeperId: e.target.value }))}>
                {!g.keeperId && <option value="">Choose…</option>}
                {g.members.filter((m) => !m.guest).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </label>
          )}
        </div>
      ))}
    </div>
  );
}
