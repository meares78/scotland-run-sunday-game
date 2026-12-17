"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { joinOutside, leaveOutside } from "./outsideActions";

export interface OutsideDay {
  gameId: string;
  dateLabel: string;
  tees: { id: string; label: string }[];
  defaultTeeId: string | null;
  /** Already playing outside the game this day. */
  mine: { teeId: string; playingHandicap: number; started: boolean } | null;
  /** In the game itself (bets come from Who's playing). */
  inGame: boolean;
  closed: boolean;
}

/** On the Bets page: say you're playing a game day without entering the game, keep your own card, bet anyone playing. */
export function OutsideRound({ days, hasIndex }: { days: OutsideDay[]; hasIndex: boolean }) {
  return (
    <section className="card space-y-3 p-4">
      <div>
        <h2 className="font-semibold text-forest-900">Playing, but not in the game?</h2>
        <p className="text-sm text-slate">
          Say so for the day and you can bet anyone playing (1v1 or 2v2, in the game or not). You keep your own card; you
          won&apos;t be in the game&apos;s field, groups or results. Bets settle with the official results.
        </p>
      </div>
      {!hasIndex && <p className="rounded-xl bg-cream p-3 text-sm text-slate">Add your handicap index in <Link href="/profile" className="font-semibold text-forest-700">your profile</Link> first, so net bets get the right strokes.</p>}
      {days.map((d) => <Day key={d.gameId} d={d} disabled={!hasIndex} />)}
    </section>
  );
}

function Day({ d, disabled }: { d: OutsideDay; disabled: boolean }) {
  const [tee, setTee] = useState(d.mine?.teeId ?? d.defaultTeeId ?? d.tees[0]?.id ?? "");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) => start(async () => {
    setMsg(null);
    const r = await fn();
    if (!r.ok) setMsg(r.error ?? "Something went wrong.");
  });

  if (d.inGame) {
    return (
      <div className="rounded-xl border border-line p-3 text-sm">
        <b>{d.dateLabel}:</b> you&apos;re in the game. Bet from <Link href={`/games/${d.gameId}`} className="font-semibold text-forest-700">Who&apos;s playing</Link>.
      </div>
    );
  }
  if (d.mine) {
    const teeName = d.tees.find((t) => t.id === d.mine!.teeId)?.label ?? "";
    return (
      <div className="space-y-2 rounded-xl border-2 border-forest-700 p-3">
        <p className="text-sm"><b>{d.dateLabel}:</b> you&apos;re playing, not in the game · {teeName} · plays {d.mine.playingHandicap}</p>
        <div className="grid grid-cols-3 gap-2">
          <Link href={`/bets/new?game=${d.gameId}`} className="btn-primary min-h-11 px-2 text-sm">1v1 bet</Link>
          <Link href={`/bets/new-team?game=${d.gameId}`} className="btn-outline min-h-11 px-2 text-sm">2v2 bet</Link>
          <Link href={`/games/${d.gameId}/my-round`} className="btn-outline min-h-11 px-2 text-sm">My card</Link>
        </div>
        {!d.mine.started && !d.closed && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <select aria-label="Tee" className="field min-h-10 flex-1 py-1 text-sm" value={tee} onChange={(e) => setTee(e.target.value)}>
              {d.tees.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
            {tee !== d.mine.teeId && <button className="btn-outline min-h-10 px-3 text-sm" disabled={pending} onClick={() => run(() => joinOutside(d.gameId, tee))}>Change tee</button>}
            <button className="min-h-10 px-2 text-sm font-semibold text-slate underline" disabled={pending} onClick={() => run(() => leaveOutside(d.gameId))}>Not playing after all</button>
          </div>
        )}
        {msg && <p role="alert" className="text-sm text-bogey">{msg}</p>}
      </div>
    );
  }
  if (d.closed) return null;
  return (
    <div className="space-y-2 rounded-xl border border-line p-3">
      <p className="text-sm font-semibold">{d.dateLabel}</p>
      <div className="flex gap-2">
        <select aria-label={`Tee for ${d.dateLabel}`} className="field min-h-11 flex-1 py-1 text-sm" value={tee} onChange={(e) => setTee(e.target.value)}>
          {d.tees.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
        <button className="btn-primary min-h-11 px-3 text-sm" disabled={pending || disabled || !tee} onClick={() => run(() => joinOutside(d.gameId, tee))}>
          {pending ? "Saving…" : "I'm playing"}
        </button>
      </div>
      {msg && <p role="alert" className="text-sm text-bogey">{msg}</p>}
    </div>
  );
}
