"use client";

import { useUnits } from "@/components/Units";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { counterBet, proposeBet, proposeTeamBet, type BetAmounts } from "./actions";

/** Gross/net + Nassau amounts. Used to offer a bet and to suggest different amounts. */
export function BetForm({ mode, gameId, opponentId, team, betId, initial, strokeNote, opponentFirst, onKindChange }: {
  mode: "offer" | "counter";
  /** 2v2 offer: partner and both opponents (all must be picked to send). */
  team?: { partnerId: string; opponentIds: [string, string] };
  onKindChange?: (k: "gross" | "net") => void;
  gameId?: string;
  opponentId?: string;
  betId?: string;
  initial?: BetAmounts;
  strokeNote: { net: string; gross: string };
  opponentFirst: string;
}) {
  const router = useRouter();
  const [a, setA] = useState<BetAmounts>(initial ?? { kind: "net", front: 5, back: 5, overall: 5, birdie: 1 });
  const [note, setNote] = useState("");
  const [weekly, setWeekly] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const u = useUnits();
  const field = (k: "front" | "back" | "overall" | "birdie", label: string, hint: string) => (
    <label className="block">
      <span className="label">{label}</span>
      <span className="relative block">
        {u.prefix && <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate">{u.prefix}</span>}
        {u.suffix && <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-slate">{u.suffix}</span>}
        <input className={`field ${u.prefix ? "pl-8" : ""}`} type="number" inputMode="decimal" min={0} step={1} value={a[k]}
          onChange={(e) => setA({ ...a, [k]: e.target.value === "" ? 0 : Number(e.target.value) })} aria-describedby={`${k}-hint`} />
      </span>
      <span id={`${k}-hint`} className="mt-0.5 block text-xs text-slate">{hint}</span>
    </label>
  );
  const submit = () =>
    start(async () => {
      setErr(null);
      const r = mode === "counter" ? await counterBet(betId!, a)
        : team ? await proposeTeamBet(gameId!, team.partnerId, team.opponentIds, a, note)
        : await proposeBet(gameId!, opponentId!, a, note, weekly);
      if (!r.ok) setErr(r.error);
      else router.push(`/bets/${r.id ?? betId}`);
    });
  const max = a.front + a.back + a.overall;

  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-label="Bet type" className="grid grid-cols-2 gap-2">
        {(["net", "gross"] as const).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={a.kind === k} onClick={() => { setA({ ...a, kind: k }); onKindChange?.(k); }}
            className={`rounded-xl border-2 p-3 text-left ${a.kind === k ? "border-forest-700 bg-forest-50" : "border-line bg-paper"}`}>
            <span className="block font-semibold text-forest-900">{a.kind === k ? "● " : "○ "}{k === "net" ? "Net" : "Gross"}</span>
            <span className="block text-xs text-slate">{k === "net" ? strokeNote.net : strokeNote.gross}</span>
          </button>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2">
        {field("front", "Front 9", "Match, holes 1–9")}
        {field("back", "Back 9", "Match, holes 10–18")}
        {field("overall", "Overall", "18-hole match")}
      </div>
      {field("birdie", "Per birdie", team ? "Every gross birdie by either partner pays this; eagles count twice" : "Each real (gross) birdie pays this; eagles count twice")}
      {mode === "offer" && (
        <label className="block">
          <span className="label">Note (optional)</span>
          <input className="field" maxLength={200} placeholder="e.g. Loser buys lunch too" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      )}
      {mode === "offer" && !team && (
        <label className={`flex cursor-pointer items-start gap-3 rounded-xl border-2 p-3 ${weekly ? "border-forest-700 bg-forest-50" : "border-line bg-paper"}`}>
          <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-forest-700" checked={weekly} onChange={(e) => setWeekly(e.target.checked)} />
          <span>
            <span className="block font-semibold text-forest-900">🔁 Every week we both play</span>
            <span className="block text-xs text-slate">
              {opponentFirst} accepts once. After that the same bet is on automatically every week you&apos;re both signed up{a.kind === "net" ? ", with that week's strokes" : ""}. Either of you can stop it any time.
            </span>
          </span>
        </label>
      )}
      <p className="rounded-xl bg-cream p-3 text-sm text-slate">
        Most you can win or lose on the Nassau: <b className="text-charcoal">{u.whole(max)}</b>{team ? " each" : ""}{a.birdie ? `, plus ${u.whole(a.birdie)} a birdie` : ""}. Each match is won on holes; a halved match pushes.
        {team && ` Amounts are per person: each player on the losing side ${u.credits ? "gives" : "pays"} one player on the winning side.`}
      </p>
      <button className="btn-primary min-h-14 w-full text-lg" disabled={pending || (team && (!team.partnerId || !team.opponentIds[0] || !team.opponentIds[1]))} onClick={submit}>
        {pending ? "Sending…" : mode === "offer" ? (team ? `Send 2v2 bet` : weekly ? `Bet ${opponentFirst} every week` : `Bet ${opponentFirst}`) : `Suggest these amounts to ${opponentFirst}`}
      </button>
      {err && <p role="alert" className="text-sm font-semibold text-birdie">{err}</p>}
    </div>
  );
}
