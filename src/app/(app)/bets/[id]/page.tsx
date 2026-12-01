import Link from "next/link";
import { notFound } from "next/navigation";
import { betTerms, getBet, netFor } from "@/lib/bets";
import { getGameDay } from "@/lib/gameDay";
import { playingHandicapFor } from "@/lib/gameModel";
import { formatGameDate, fullName, money } from "@/lib/format";
import { formatHandicap } from "@/engine/handicap";
import { VenmoLink } from "@/components/VenmoLink";
import { BetActions } from "./BetActions";
import { BetScorecard } from "./BetScorecard";

export const metadata = { title: "Bet" };

const STATUS: Record<string, string> = { offered: "Waiting for an answer", accepted: "On", declined: "Declined", cancelled: "Cancelled" };

export default async function BetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const bet = await getBet(id);
  if (!bet) notFound();
  const day = await getGameDay(bet.gameId);
  if (!day) notFound();
  const me = day.userId;
  const mine = bet.proposer.id === me || bet.opponent.id === me;
  const other = bet.proposer.id === me ? bet.opponent : bet.proposer;
  const myTurn = bet.status === "offered" && bet.awaitingId === me;
  const p = playingHandicapFor(day, bet.proposer.id), o = playingHandicapFor(day, bet.opponent.id);
  const diff = p.ph != null && o.ph != null ? Math.abs(p.ph - o.ph) : null;
  const receiver = p.ph != null && o.ph != null && diff ? (p.ph > o.ph ? bet.proposer : bet.opponent) : null;
  const strokeLine = diff == null ? "Strokes: the difference in playing handicaps" : diff === 0 ? "Same handicap: no strokes"
    : `${receiver!.first_name} gets ${diff} stroke${diff === 1 ? "" : "s"}${p.estimate || o.estimate ? " (about, until handicaps are locked)" : ""}`;
  const r = bet.result;
  const label = (side: "a" | "b" | "push" | "void") =>
    side === "a" ? `${bet.proposer.first_name} wins` : side === "b" ? `${bet.opponent.first_name} wins` : side === "push" ? "All square" : "No result (not finished)";
  const viewerNet = mine ? netFor(bet, me) : 0;
  const winner = r ? (r.totalCents > 0 ? bet.proposer : r.totalCents < 0 ? bet.opponent : null) : null;
  const loser = winner ? (winner.id === bet.proposer.id ? bet.opponent : bet.proposer) : null;

  return (
    <div className="space-y-4">
      <Link href="/bets" className="text-sm font-semibold text-forest-700">← Bets</Link>
      <header>
        <p className="eyebrow">{formatGameDate(bet.gameDate, "long")}{bet.isDemo ? " · Test game" : ""}</p>
        <h1 className="font-display text-3xl text-forest-900">{fullName(bet.proposer)} vs {fullName(bet.opponent)}</h1>
        <p className="mt-1">
          <span className={`pill ${bet.status === "accepted" ? "bg-forest-100 text-forest-800" : bet.status === "offered" ? "bg-gold-100 text-forest-950" : "bg-line text-slate"}`}>
            {r ? "Settled" : STATUS[bet.status]}
          </span>
          {bet.counters > 0 && bet.status === "offered" && <span className="ml-2 text-xs text-slate">Counter-offer #{bet.counters}</span>}
        </p>
      </header>

      <section className="card space-y-2 p-5">
        <p className="font-display text-2xl text-forest-900">{betTerms(bet)}</p>
        <p className="text-sm text-slate">Three match-play matches: front 9, back 9 and the 18, won on holes. A halved match pushes.{bet.birdieCents ? " Plus every gross birdie pays." : ""}</p>
        {bet.kind === "net" && <p className="text-sm font-semibold text-forest-800">{strokeLine}</p>}
        {p.ph != null && o.ph != null && (
          <p className="text-xs text-slate">{bet.proposer.first_name} plays {formatHandicap(p.ph)} · {bet.opponent.first_name} plays {formatHandicap(o.ph)}</p>
        )}
        {bet.note && <p className="rounded-xl bg-cream p-3 text-sm">“{bet.note}”</p>}
        {bet.status === "offered" && (
          <p className="text-sm text-slate">
            {myTurn ? `${other.first_name} ${bet.offeredById === bet.proposer.id ? "offered" : "suggested"} these amounts. Your move.` : `Waiting for ${bet.awaitingId === bet.proposer.id ? bet.proposer.first_name : bet.opponent.first_name} to answer.`}
          </p>
        )}
      </section>

      {r && (
        <section className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-forest-50 text-left text-xs text-slate">
              <tr><th className="py-2 pl-4 font-semibold">Match</th><th className="font-semibold">Result</th><th className="pr-4 text-right font-semibold">$</th></tr>
            </thead>
            <tbody>
              {r.segments.map((s) => {
                const lastHole = s.name === "Front" ? 9 : 18;
                const early = s.decidedOnHole != null && s.decidedOnHole < lastHole;
                return (
                  <tr key={s.name} className="border-t border-line">
                    <td className="py-2.5 pl-4 font-semibold">{s.name === "Overall" ? "Overall (18)" : s.name}</td>
                    <td>
                      {label(s.outcome)}{s.outcome === "a" || s.outcome === "b" ? ` ${s.label}` : ""}
                      {early && <span className="block text-xs text-slate">decided on hole {s.decidedOnHole}</span>}
                    </td>
                    <td className="pr-4 text-right font-semibold">{s.cents ? `$${Math.abs(s.cents) / 100}` : "–"}</td>
                  </tr>
                );
              })}
              <tr className="border-t border-line">
                <td className="py-2.5 pl-4 font-semibold">Birdies</td>
                <td>{bet.proposer.first_name} {r.birdies.a} · {bet.opponent.first_name} {r.birdies.b}</td>
                <td className="pr-4 text-right font-semibold">{r.birdies.cents ? `${(r.birdies.cents > 0 ? bet.proposer : bet.opponent).first_name} $${Math.abs(r.birdies.cents) / 100}` : "–"}</td>
              </tr>
            </tbody>
          </table>
          <div className="border-t border-line bg-cream px-4 py-3">
            {winner ? (
              <p className="flex items-center justify-between gap-2 font-semibold">
                <span>{loser!.first_name} owes {winner.first_name} <b className="font-display text-xl">${Math.abs(r.totalCents) / 100}</b></span>
                {loser!.id === me && <VenmoLink handle={winner.venmo_handle} />}
              </p>
            ) : <p className="font-semibold">All square: nobody owes anything.</p>}
            {bet.kind === "net" && r.strokes.count > 0 && <p className="text-xs text-slate">Net scores: {r.strokes.receiver === "a" ? bet.proposer.first_name : bet.opponent.first_name} got {r.strokes.count} strokes.</p>}
            {mine && <p className="mt-1 text-sm">You: <b>{money(viewerNet)}</b></p>}
          </div>
        </section>
      )}
      {r && <BetScorecard holes={r.holes} aName={bet.proposer.first_name} bName={bet.opponent.first_name} net={bet.kind === "net"} />}
      {bet.status === "accepted" && !r && (
        <p className="card p-4 text-sm text-slate">The bet settles automatically when the game&apos;s results are made official.</p>
      )}

      {(mine || day.canManage) && bet.status !== "declined" && bet.status !== "cancelled" && !r && (
        <BetActions betId={bet.id} myTurn={myTurn}
          canCancel={mine && bet.status === "offered"}
          canVoid={day.canManage && bet.status === "accepted"}
          current={{ kind: bet.kind, front: bet.frontCents / 100, back: bet.backCents / 100, overall: bet.overallCents / 100, birdie: bet.birdieCents / 100 }}
          strokeNote={{ net: strokeLine, gross: "Straight up, no strokes" }} otherFirst={other.first_name} />
      )}
      <div className="grid grid-cols-2 gap-2">
        <Link href={`/bets?game=${bet.gameId}`} className="btn-quiet border border-line text-sm">All bets this game</Link>
        <Link href={mine ? "/my-game#bets" : `/bets/golfer/${bet.proposer.id}`} className="btn-quiet border border-line text-sm">{mine ? "My bets" : `${bet.proposer.first_name}'s bets`}</Link>
      </div>
    </div>
  );
}
