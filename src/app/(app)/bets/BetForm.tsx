"use client";

import { useUnits } from "@/components/Units";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { counterBet, counterLeoBet, proposeBet, proposeLeoBet, proposeTeamBet, type BetAmounts, type LeoAmounts } from "./actions";

/** Gross/net + Nassau amounts. Used to offer a bet and to suggest different amounts. */
export function BetForm({ mode, gameId, opponentId, team, betId, initial, initialLeo, leoAllowed = false, leo18Allowed = false, strokeNote, opponentFirst, onKindChange }: {
  mode: "offer" | "counter";
  /** 2v2 offer: partner and both opponents (all must be picked to send). */
  team?: { partnerId: string; opponentIds: [string, string] };
  onKindChange?: (k: "gross" | "net") => void;
  gameId?: string;
  opponentId?: string;
  betId?: string;
  initial?: BetAmounts;
  /** Countering a Leo: its current amounts (the counter stays a Leo). */
  initialLeo?: LeoAmounts;
  /** The club has Leo bets on: offer a choice of Nassau or Leo. */
  leoAllowed?: boolean;
  /** The club has Leo 18 bets on. */
  leo18Allowed?: boolean;
  strokeNote: { net: string; gross: string };
  opponentFirst: string;
}) {
  const router = useRouter();
  const [a, setA] = useState<BetAmounts>(initial ?? { kind: "net", front: 5, back: 5, overall: 5, birdie: 1 });
  const [style, setStyleRaw] = useState<"nassau" | "leo" | "leo18">(initialLeo ? (initialLeo.eighteen ? "leo18" : "leo") : "nassau");
  const [leo, setLeo] = useState<LeoAmounts>(initialLeo ?? { kind: initial?.kind ?? "net", nine: 4, press: 2, birdie: 1 });
  // each style starts from its usual game: 4/2/1 for a Leo, 10/5/1 for a Leo 18
  const setStyle = (k: "nassau" | "leo" | "leo18") => {
    if (k !== style && !initialLeo && (k === "leo" || k === "leo18")) setLeo({ ...leo, ...(k === "leo" ? { nine: 4, press: 2 } : { nine: 10, press: 5 }), birdie: 1 });
    setStyleRaw(k);
  };
  const styles = ([["nassau", "Nassau", "Front, back and 18"], ["leo", "Leo", "Two nines, auto presses"], ["leo18", "Leo 18", "New match at each close-out"]] as const)
    .filter(([k]) => k === "nassau" || (k === "leo" ? leoAllowed : leo18Allowed));
  const [note, setNote] = useState("");
  const [weekly, setWeekly] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const u = useUnits();
  const isLeo = style !== "nassau";
  const eighteen = style === "leo18";
  const kind = isLeo ? leo.kind : a.kind;
  const setKind = (k: "gross" | "net") => { setA({ ...a, kind: k }); setLeo({ ...leo, kind: k }); onKindChange?.(k); };
  const input = (id: string, label: string, hint: string, value: number, set: (v: number) => void) => (
    <label className="block">
      <span className="label">{label}</span>
      <span className="relative block">
        {u.prefix && <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate">{u.prefix}</span>}
        {u.suffix && <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-slate">{u.suffix}</span>}
        <input className={`field ${u.prefix ? "pl-8" : ""}`} type="number" inputMode="decimal" min={0} step={1} value={value}
          onChange={(e) => set(e.target.value === "" ? 0 : Number(e.target.value))} aria-describedby={`${id}-hint`} />
      </span>
      <span id={`${id}-hint`} className="mt-0.5 block text-xs text-slate">{hint}</span>
    </label>
  );
  const field = (k: "front" | "back" | "overall" | "birdie", label: string, hint: string) => input(k, label, hint, a[k], (v) => setA({ ...a, [k]: v }));
  const leoField = (k: "nine" | "press" | "birdie", label: string, hint: string) => input(`leo-${k}`, label, hint, leo[k], (v) => setLeo({ ...leo, [k]: v }));
  const submit = () =>
    start(async () => {
      setErr(null);
      const r = isLeo
        ? (mode === "counter" ? await counterLeoBet(betId!, { ...leo, eighteen }) : await proposeLeoBet(gameId!, opponentId ?? "", { ...leo, eighteen }, note, { recurring: weekly, team }))
        : mode === "counter" ? await counterBet(betId!, a)
        : team ? await proposeTeamBet(gameId!, team.partnerId, team.opponentIds, a, note)
        : await proposeBet(gameId!, opponentId!, a, note, weekly);
      if (!r.ok) setErr(r.error);
      else router.push(`/bets/${r.id ?? betId}`);
    });
  const max = a.front + a.back + a.overall;

  return (
    <div className="space-y-4">
      {styles.length > 1 && mode === "offer" && (
        <div role="radiogroup" aria-label="Game" className={`grid gap-2 ${styles.length > 2 ? "grid-cols-3" : "grid-cols-2"}`}>
          {styles.map(([k, l, h]) => (
            <button key={k} type="button" role="radio" aria-checked={style === k} onClick={() => setStyle(k)}
              className={`rounded-xl border-2 p-3 text-left ${style === k ? "border-forest-700 bg-forest-50" : "border-line bg-paper"}`}>
              <span className="block font-semibold text-forest-900">{style === k ? "● " : "○ "}{l}</span>
              <span className="block text-xs text-slate">{h}</span>
            </button>
          ))}
        </div>
      )}
      <div role="radiogroup" aria-label="Bet type" className="grid grid-cols-2 gap-2">
        {(["net", "gross"] as const).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}
            className={`rounded-xl border-2 p-3 text-left ${kind === k ? "border-forest-700 bg-forest-50" : "border-line bg-paper"}`}>
            <span className="block font-semibold text-forest-900">{kind === k ? "● " : "○ "}{k === "net" ? "Net" : "Gross"}</span>
            <span className="block text-xs text-slate">{k === "net" ? strokeNote.net : strokeNote.gross}</span>
          </button>
        ))}
      </div>
      {isLeo ? (
        <div className="grid grid-cols-3 gap-2">
          {eighteen ? leoField("nine", "First match", "18 holes") : leoField("nine", "Each nine", "Front & back")}
          {eighteen ? leoField("press", "New match", "After a close-out") : leoField("press", "Each press", "Auto at 2 down")}
          {leoField("birdie", "Per birdie", "Gross, difference")}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2">
            {field("front", "Front 9", "Match, holes 1–9")}
            {field("back", "Back 9", "Match, holes 10–18")}
            {field("overall", "Overall", "18-hole match")}
          </div>
          {field("birdie", "Per birdie", team ? "Every gross birdie by either partner pays this; eagles count twice" : "Each real (gross) birdie pays this; eagles count twice")}
        </>
      )}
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
              {opponentFirst} accepts once. After that the same bet is on automatically every week you&apos;re both signed up{kind === "net" ? ", with that week's strokes" : ""}. Either of you can stop it any time.
            </span>
          </span>
        </label>
      )}
      {isLeo ? (
        <p className="rounded-xl bg-cream p-3 text-sm text-slate">
          <b className="text-charcoal">{u.credits ? `${leo.nine}/${leo.press}/${leo.birdie}` : `$${leo.nine}/${leo.press}/${leo.birdie}`}</b>: {eighteen
            ? <>{u.whole(leo.nine)} on an 18-hole match. When a match is closed out (up more holes than are left), a new {u.whole(leo.press)} match starts on the next hole and runs to the 18th, and so on. The last one goes to whoever is up after 18; level pushes{leo.birdie ? `. Birdies: ${u.whole(leo.birdie)} for each one more than the other side` : ""}.</>
            : <>{u.whole(leo.nine)} on each nine (no 18). Whenever anyone goes 2 down on a nine, or on a press, a new {u.whole(leo.press)} press starts on the next hole and runs to the end of that nine{leo.birdie ? `. Birdies: ${u.whole(leo.birdie)} for each one more than the other side` : ""}. A halved nine or press pushes.</>}
          {team && ` Amounts are per person: each player on the losing side ${u.credits ? "gives" : "pays"} one player on the winning side.`}
        </p>
      ) : (
      <p className="rounded-xl bg-cream p-3 text-sm text-slate">
        Most you can win or lose on the Nassau: <b className="text-charcoal">{u.whole(max)}</b>{team ? " each" : ""}{a.birdie ? `, plus ${u.whole(a.birdie)} a birdie` : ""}. Each match is won on holes; a halved match pushes.
        {team && ` Amounts are per person: each player on the losing side ${u.credits ? "gives" : "pays"} one player on the winning side.`}
      </p>
      )}
      <button className="btn-primary min-h-14 w-full text-lg" disabled={pending || (team && (!team.partnerId || !team.opponentIds[0] || !team.opponentIds[1]))} onClick={submit}>
        {pending ? "Sending…" : mode === "offer" ? (team ? `Send 2v2 ${eighteen ? "Leo 18" : isLeo ? "Leo" : "bet"}` : weekly ? `Bet ${opponentFirst} every week` : `Bet ${opponentFirst}`) : `Suggest these amounts to ${opponentFirst}`}
      </button>
      {err && <p role="alert" className="text-sm font-semibold text-birdie">{err}</p>}
    </div>
  );
}
