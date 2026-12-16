"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { formatHandicap } from "@/engine/handicap";
import type { Hole } from "@/engine/competition";
import { saveScores, submitGroupCards, type ScoreWrite } from "../../../../gameActions";
import { analytics } from "@/lib/analytics/client";

export interface ScorePlayer {
  id: string;
  name: string;
  ph: number;
  strokes: number[];
  cardId: string;
  status: "active" | "withdrawn" | "dnf" | "dq";
  /** gross 0 = picked up (X). */
  scores: ({ gross: number; version: number } | null)[];
  tee: string;
  /** Hole handicaps for this golfer's tees, index 0 = hole 1. */
  si?: number[];
  cardStatus: "in_progress" | "submitted";
  signed: boolean;
  disputeNote: string | null;
}

const toPar = (n: number) => (n === 0 ? "E" : n > 0 ? `+${n}` : `${n}`);
/** A saved or drafted score of 0 means the golfer picked up (X). */
const X = 0;

export function ScoreEntry({ gameId, groupId, holes, order, players, canEdit, submitted, isOrganizer = false }: {
  gameId: string; groupId: string; holes: Hole[]; order: number[]; players: ScorePlayer[]; canEdit: boolean; submitted: boolean; isOrganizer?: boolean;
}) {
  /** Scorekeepers can't change a card that's already submitted; the organizer can. */
  const editable = (p: ScorePlayer) => canEdit && (isOrganizer || p.cardStatus === "in_progress");
  const firstOpen = order.findIndex((h) => players.some((p) => p.status === "active" && !p.scores[h - 1]));
  const [pos, setPos] = useState(firstOpen === -1 ? 0 : firstOpen);
  const [drafts, setDrafts] = useState<Record<string, number>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const mutationIds = useRef<Record<string, string>>({});

  // keep the current hole's button in view in the hole strip as you move from hole to hole
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = strip.current;
    const btn = nav?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!nav || !btn) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    nav.scrollTo({ left: btn.offsetLeft - nav.clientWidth / 2 + btn.offsetWidth / 2, behavior: reduce ? "auto" : "smooth" });
  }, [pos]);

  const holeNo = order[pos];
  const hole = holes[holeNo - 1];
  const key = (u: string, h: number) => `${u}:${h}`;
  const saved = (p: ScorePlayer, h: number) => p.scores[h - 1]?.gross ?? null;
  const playing = (p: ScorePlayer) => p.status === "active";
  /** What the box shows: your unsaved change, else the saved score, else par for golfers still playing. */
  const shown = (p: ScorePlayer, h: number) => drafts[key(p.id, h)] ?? saved(p, h) ?? (playing(p) ? holes[h - 1].par : null);
  const holeDone = (h: number) => players.every((p) => !playing(p) || saved(p, h) != null);
  const allDone = order.every(holeDone);

  const totals = useMemo(() => players.map((p) => {
    let gross = 0, net = 0, par = 0, thru = 0, x = 0;
    p.scores.forEach((s, i) => {
      if (!s) return;
      thru++;
      if (s.gross === X) { x++; return; }
      gross += s.gross; net += s.gross - p.strokes[i]; par += holes[i].par;
    });
    return { id: p.id, gross, netToPar: net - par, thru, x };
  }), [players, holes]);

  const bump = (p: ScorePlayer, d: number) => {
    setMsg(null);
    const now = shown(p, holeNo);
    // from an X, the buttons start again at par
    const next = now == null || now === X ? hole.par : Math.min(20, Math.max(1, now + d));
    setDrafts((x) => ({ ...x, [key(p.id, holeNo)]: next }));
  };

  /** Picked up: X instead of a made-up score. Tap again to go back to a number. */
  const pickUp = (p: ScorePlayer) => {
    setMsg(null);
    setDrafts((x) => ({ ...x, [key(p.id, holeNo)]: shown(p, holeNo) === X ? hole.par : X }));
  };

  const save = (advance: boolean) => {
    const writes: ScoreWrite[] = [];
    for (const p of players) {
      if (!editable(p)) continue;
      const v = shown(p, holeNo);
      if (v == null || v === saved(p, holeNo)) continue;
      const k = `${key(p.id, holeNo)}=${v}`;
      mutationIds.current[k] ??= crypto.randomUUID();
      writes.push({ scorecardId: p.cardId, hole: holeNo, gross: v, baseVersion: p.scores[holeNo - 1]?.version ?? 0, mutationId: mutationIds.current[k] });
    }
    start(async () => {
      setMsg(null);
      if (writes.length) {
        let out;
        try {
          const t0 = performance.now();
          out = await saveScores(writes);
          analytics.track("score_save_timed", { latency_ms: performance.now() - t0, holes: writes.length });
        } catch {
          analytics.track("api_request_failed", { action: "save_scores" });
          setMsg({ ok: false, text: "Couldn't reach the server. Your scores are still here. Check your signal and tap Save again." });
          return;
        }
        const problems = out.filter((o) => o.status === "conflict" || o.status === "error");
        if (problems.length) {
          const who = (cardId: string) => players.find((p) => p.cardId === cardId)?.name ?? "a golfer";
          setMsg({
            ok: false,
            text: problems.map((o) => o.status === "conflict"
              ? `${who(o.scorecardId)}'s score on hole ${o.hole} was changed by someone else (now ${o.gross === X ? "X" : o.gross}). Check it and save again.`
              : `${who(o.scorecardId)}: ${o.error}`).join(" "),
          });
          setDrafts((x) => {
            const y = { ...x };
            for (const o of out) if (o.status !== "error") delete y[key(players.find((p) => p.cardId === o.scorecardId)!.id, o.hole)];
            return y;
          });
          return;
        }
        setDrafts((x) => {
          const y = { ...x };
          for (const p of players) delete y[key(p.id, holeNo)];
          return y;
        });
      }
      if (advance && pos < order.length - 1) setPos(pos + 1);
      else setMsg({ ok: true, text: `Hole ${holeNo} saved.` });
    });
  };

  const submit = () =>
    start(async () => {
      setMsg(null);
      const r = await submitGroupCards(gameId, groupId);
      setMsg(r.ok ? { ok: true, text: r.message ?? "Submitted" } : { ok: false, text: r.error });
    });

  const unsavedHere = players.some((p) => drafts[key(p.id, holeNo)] != null) || (canEdit && !holeDone(holeNo));

  const flagged = players.filter((p) => p.disputeNote && p.cardStatus === "in_progress");

  return (
    <div className="space-y-4">
      {flagged.map((p) => (
        <p key={p.id} role="alert" className="rounded-xl border border-birdie/40 bg-birdie/10 p-3 text-sm text-charcoal">
          <b>{p.name} flagged their card:</b> “{p.disputeNote}”. Fix the hole below, then submit the cards again.
        </p>
      ))}
      <nav ref={strip} aria-label="Holes" className="relative -mx-4 overflow-x-auto px-4">
        <ol className="flex gap-1.5">
          {order.map((h, i) => (
            <li key={h}>
              <button onClick={() => { setMsg(null); setPos(i); }} aria-current={i === pos ? "step" : undefined}
                className={`flex h-11 w-11 flex-col items-center justify-center rounded-xl text-sm font-bold ${i === pos ? "bg-forest-800 text-white" : holeDone(h) ? "bg-forest-100 text-forest-800" : "bg-paper text-slate border border-line"}`}>
                {h}
                {holeDone(h) && i !== pos && <span className="-mt-1 text-[9px]">✓</span>}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <section className="card overflow-hidden">
        <div className="flex items-end justify-between bg-forest-800 px-5 py-3 text-white">
          <div>
            <p className="eyebrow !text-gold-500">Hole {holeNo}</p>
            <p className="font-display text-3xl">Par {hole.par}</p>
          </div>
          {(() => {
            // golfers on tees with their own hole handicaps can differ on a hole: show it only when the group agrees
            const sis = new Set(players.map((p) => p.si?.[holeNo - 1] ?? hole.strokeIndex));
            return sis.size === 1 ? <p className="text-sm text-forest-100">Stroke index {[...sis][0]}</p> : <p className="text-sm text-forest-100">Stroke index by tee</p>;
          })()}
        </div>
        <ul className="divide-y divide-line">
          {players.map((p) => {
            const v = shown(p, holeNo);
            const isDraft = drafts[key(p.id, holeNo)] != null;
            const isSaved = saved(p, holeNo) != null && !isDraft;
            const st = p.strokes[holeNo - 1];
            const isX = v === X;
            const diff = v == null || isX ? 0 : v - hole.par;
            return (
              <li key={p.id} className={`flex items-center gap-3 px-4 py-3 ${playing(p) ? "" : "opacity-50"}`}>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{p.name}</p>
                  <p className="text-xs text-slate">
                    {p.tee ? `${p.tee} · ` : ""}plays {formatHandicap(p.ph)}
                    {st > 0 && <span className="ml-1 font-bold text-forest-700">{"●".repeat(st)} gets {st}</span>}
                    {st < 0 && <span className="ml-1 font-bold text-birdie">gives {-st}</span>}
                    {!playing(p) && <span className="ml-1 font-bold uppercase">{p.status}</span>}
                  </p>
                </div>
                {editable(p) ? (
                  <div className="flex items-center gap-1">
                    <button className="h-12 w-12 rounded-xl border border-line text-2xl font-bold text-forest-800 active:bg-forest-50" aria-label={`One less for ${p.name}`} onClick={() => bump(p, -1)}>−</button>
                    <span aria-live="polite" className={`w-12 text-center font-display text-3xl ${v == null ? "text-slate/50" : isSaved || isDraft ? (isX ? "text-bogey" : diff < 0 ? "text-birdie" : diff > 0 ? "text-bogey" : "text-charcoal") : "text-slate/50"}`}>
                      {v == null ? "–" : isX ? "X" : v}
                    </span>
                    <button className="h-12 w-12 rounded-xl border border-line text-2xl font-bold text-forest-800 active:bg-forest-50" aria-label={`One more for ${p.name}`} onClick={() => bump(p, 1)}>+</button>
                    <button aria-pressed={isX} aria-label={isX ? `Undo pick-up for ${p.name}` : `${p.name} picked up (X)`} onClick={() => pickUp(p)}
                      className={`ml-1 h-12 w-10 rounded-xl border text-base font-bold ${isX ? "border-bogey bg-bogey text-white" : "border-line text-slate active:bg-forest-50"}`}>X</button>
                  </div>
                ) : (
                  <span className="w-12 text-center font-display text-3xl">{saved(p, holeNo) === X ? "X" : saved(p, holeNo) ?? "–"}</span>
                )}
              </li>
            );
          })}
        </ul>
        {canEdit && (
          <div className="space-y-2 border-t border-line p-4">
            <button className="btn-primary min-h-14 w-full text-lg" disabled={pending} onClick={() => save(true)}>
              {pending ? "Saving…" : pos < order.length - 1 ? `Save · next hole →` : "Save hole"}
            </button>
            {!unsavedHere && <p className="text-center text-xs text-slate">✓ Saved. Grey numbers are par: tap Save to record par.</p>}
            <p className="text-center text-xs text-slate">Picked up? Tap <b>X</b> instead of making up a score. An X means no low net (DNF), but the golfer&apos;s other holes still count for skins and twos.</p>
          </div>
        )}
      </section>

      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm font-semibold ${msg.ok ? "text-forest-700" : "text-birdie"}`}>{msg.ok ? "✓ " : ""}{msg.text}</p>}

      <section className="card p-4">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-slate">Group so far</h2>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate"><th className="py-1 font-semibold">Golfer</th><th className="text-right font-semibold">Thru</th><th className="text-right font-semibold">Gross</th><th className="text-right font-semibold">Net</th></tr></thead>
          <tbody>
            {players.map((p) => {
              const t = totals.find((x) => x.id === p.id)!;
              return (
                <tr key={p.id} className="border-t border-line">
                  <td className="py-2 font-semibold">{p.name}</td>
                  <td className="text-right">{t.thru}</td>
                  <td className="text-right">{t.thru ? t.gross : "–"}</td>
                  <td className="text-right font-semibold">{t.thru ? <>{toPar(t.netToPar)}{t.x > 0 && <span className="ml-1 text-xs font-bold text-bogey" title={`Picked up on ${t.x} hole${t.x > 1 ? "s" : ""}`}>X</span>}</> : "–"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {canEdit && !submitted && (
        <section className="card space-y-2 p-4">
          <p className="text-sm text-slate">{allDone ? "All 18 holes are in. Check the totals with your group, then submit." : "When all 18 holes are saved, submit the cards here."}</p>
          <button className="btn-gold w-full" disabled={pending || !allDone} onClick={submit}>Submit cards</button>
        </section>
      )}
      {submitted && (
        <div className="card p-4">
          <p className="text-center font-semibold text-forest-800">✓ Cards submitted</p>
          <ul className="mt-2 text-sm">
            {players.map((p) => (
              <li key={p.id} className="flex justify-between border-t border-line py-1.5">
                <span>{p.name}</span>
                <span className={p.signed ? "font-semibold text-forest-700" : "text-slate"}>{p.signed ? "✓ Signed" : "Waiting to sign"}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
