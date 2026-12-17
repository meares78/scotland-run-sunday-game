"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { saveOutsideScore } from "@/app/(app)/bets/outsideActions";

const X = 0; // picked up
const toPar = (n: number) => (n === 0 ? "E" : n > 0 ? `+${n}` : `${n}`);

/** One hole at a time: − / score / + / X, then save and move on. Grey numbers are par until saved. */
export function OutsideCard({ gameId, holes, strokes, initial, closed }: {
  gameId: string; holes: { number: number; par: number; strokeIndex: number }[]; strokes: number[]; initial: (number | null)[]; closed: boolean;
}) {
  const [saved, setSaved] = useState<(number | null)[]>(initial);
  const first = Math.max(0, saved.findIndex((s) => s == null));
  const [pos, setPos] = useState(saved.every((s) => s != null) ? 0 : first);
  const [draft, setDraft] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const hole = holes[pos];
  const shown = draft ?? saved[pos];
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = strip.current, btn = nav?.querySelector<HTMLElement>('[aria-current="step"]');
    if (nav && btn) nav.scrollTo({ left: btn.offsetLeft - nav.clientWidth / 2 + btn.offsetWidth / 2, behavior: "smooth" });
  }, [pos]);

  const go = (i: number) => { setPos(i); setDraft(null); setMsg(null); };
  const bump = (d: number) => setDraft(shown == null || shown === X ? hole.par : Math.min(20, Math.max(1, shown + d)));
  const save = () => {
    const value = shown ?? hole.par;
    start(async () => {
      const r = await saveOutsideScore(gameId, hole.number, value);
      if (!r.ok) { setMsg(r.error); return; }
      setSaved((s) => s.map((v, i) => (i === pos ? value : v)));
      setDraft(null);
      if (pos < holes.length - 1) setPos(pos + 1);
    });
  };

  let gross = 0, net = 0, par = 0, thru = 0, xs = 0;
  saved.forEach((s, i) => {
    if (s == null) return;
    thru++;
    if (s === X) { xs++; return; }
    gross += s; net += s - (strokes[i] ?? 0); par += holes[i].par;
  });

  return (
    <div className="space-y-4">
      <nav ref={strip} aria-label="Holes" className="relative -mx-4 overflow-x-auto px-4">
        <ol className="flex gap-1.5 pb-1">
          {holes.map((h, i) => (
            <li key={h.number}>
              <button onClick={() => go(i)} aria-current={i === pos ? "step" : undefined}
                className={`h-12 w-11 rounded-xl text-sm font-semibold ${i === pos ? "bg-forest-800 text-white" : saved[i] != null ? "bg-forest-50 text-forest-800" : "border border-line bg-paper text-slate"}`}>
                {h.number}{saved[i] != null && <span className="block text-[10px] leading-none">{saved[i] === X ? "X" : "✓"}</span>}
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <section className="card overflow-hidden">
        <div className="flex items-end justify-between bg-forest-900 px-4 py-3 text-cream">
          <div><p className="text-xs uppercase tracking-wider text-gold-300">Hole {hole.number}</p><p className="font-display text-3xl">Par {hole.par}</p></div>
          <p className="text-sm">{strokes[pos] ? `You get ${strokes[pos]} stroke${strokes[pos] > 1 ? "s" : ""}` : ""}</p>
        </div>
        {closed ? (
          <p className="p-4 text-center font-display text-4xl">{shown === X ? "X" : shown ?? "–"}</p>
        ) : (
          <div className="space-y-3 p-4">
            <div className="flex items-center justify-center gap-2">
              <button className="h-14 w-14 rounded-xl border border-line text-2xl font-bold" aria-label="One less" onClick={() => bump(-1)}>−</button>
              <span aria-live="polite" className={`w-16 text-center font-display text-4xl ${draft == null && saved[pos] == null ? "text-slate/50" : shown === X ? "text-bogey" : ""}`}>
                {shown === X ? "X" : shown ?? hole.par}
              </span>
              <button className="h-14 w-14 rounded-xl border border-line text-2xl font-bold" aria-label="One more" onClick={() => bump(1)}>+</button>
              <button aria-pressed={shown === X} aria-label={shown === X ? "Undo pick-up" : "Picked up (X)"} onClick={() => setDraft(shown === X ? hole.par : X)}
                className={`ml-1 h-14 w-12 rounded-xl border text-base font-bold ${shown === X ? "border-bogey bg-bogey text-white" : "border-line text-slate"}`}>X</button>
            </div>
            <button className="btn-primary w-full" disabled={pending} onClick={save}>{pending ? "Saving…" : pos < holes.length - 1 ? "Save · next hole →" : "Save"}</button>
            <p className="text-center text-xs text-slate">Grey number is par: tap Save to record it. Picked up? Tap X: in a match it loses the hole.</p>
            {msg && <p role="alert" className="text-center text-sm text-bogey">{msg}</p>}
          </div>
        )}
      </section>
      <section className="card flex justify-between p-4 text-sm">
        <span>Thru <b>{thru}</b></span>
        <span>Gross <b>{xs ? "X" : thru ? gross : "–"}</b></span>
        <span>Net <b>{thru && !xs ? toPar(net - par) : xs ? "X" : "–"}</b></span>
      </section>
    </div>
  );
}
