"use client";

import { useState } from "react";
import { BetForm } from "../BetForm";

export type Pick = { id: string; name: string; first: string; ph: number | null; estimate: boolean };

/** Pick a partner and two opponents, then set the Nassau amounts. */
export function TeamBetBuilder({ gameId, me, players, initialPartner, initialOpponent }: {
  gameId: string; me: Pick; players: Pick[]; initialPartner?: string; initialOpponent?: string;
}) {
  const [partner, setPartner] = useState(initialPartner ?? "");
  const [opp1, setOpp1] = useState(initialOpponent ?? "");
  const [opp2, setOpp2] = useState("");
  const byId = new Map([me, ...players].map((p) => [p.id, p]));
  const taken = (except: string) => new Set([partner, opp1, opp2].filter((x) => x && x !== except));

  const select = (label: string, value: string, set: (v: string) => void, id: string) => (
    <label className="block" htmlFor={id}>
      <span className="label">{label}</span>
      <select id={id} className="field" value={value} onChange={(e) => set(e.target.value)}>
        <option value="">Choose a golfer…</option>
        {players.filter((p) => !taken(value).has(p.id)).map((p) => (
          <option key={p.id} value={p.id}>{p.name}{p.ph != null ? ` (${p.ph < 0 ? `+${-p.ph}` : p.ph})` : ""}</option>
        ))}
      </select>
    </label>
  );

  // Net strokes come off the low player of the four.
  const four = [me.id, partner, opp1, opp2].map((id) => byId.get(id));
  let netNote = "Strokes off the low player of the four";
  if (four.every((p) => p && p.ph != null)) {
    const low = Math.min(...four.map((p) => p!.ph!));
    const gets = four.filter((p) => p!.ph! > low).map((p) => `${p!.id === me.id ? "you" : p!.first} ${p!.ph! - low}`);
    netNote = gets.length ? `Off the low player: ${gets.join(", ")}${four.some((p) => p!.estimate) ? " (about)" : ""}` : "Same handicaps: no strokes";
  }
  const ready = partner && opp1 && opp2;

  return (
    <div className="space-y-4">
      <section className="card space-y-3 p-5">
        <h2 className="font-semibold text-forest-900">Your team</h2>
        <p className="rounded-xl bg-forest-50 px-4 py-3 font-semibold">{me.name} (you)</p>
        {select("Partner", partner, setPartner, "partner")}
        <h2 className="pt-2 font-semibold text-forest-900">Playing against</h2>
        {select("Opponent", opp1, setOpp1, "opp1")}
        {select("Their partner", opp2, setOpp2, "opp2")}
      </section>
      <section className={`card p-5 ${ready ? "" : "opacity-60"}`}>
        <BetForm mode="offer" gameId={gameId} team={{ partnerId: partner, opponentIds: [opp1, opp2] }} opponentFirst="them"
          strokeNote={{ net: netNote, gross: "Straight up, no strokes" }} />
        {!ready && <p className="mt-2 text-center text-sm text-slate">Pick your partner and both opponents to send it.</p>}
      </section>
    </div>
  );
}
