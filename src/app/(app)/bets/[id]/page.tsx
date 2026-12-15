import { getUnits } from "@/lib/club";
import Link from "next/link";
import { notFound } from "next/navigation";
import { betPlayers, betTerms, getBet, isLeo18, isTeamBet, matchup, netFor, sideName, sideOf, sidePlayers, waitingOn } from "@/lib/bets";
import { getGameDay } from "@/lib/gameDay";
import { exchangeOn } from "@/lib/exchange";
import { playingHandicapFor } from "@/lib/gameModel";
import { formatGameDate } from "@/lib/format";
import { formatHandicap } from "@/engine/handicap";
import { VenmoLink } from "@/components/VenmoLink";
import { PAID_BETWEEN_GOLFERS } from "@/lib/units";
import { BetActions } from "./BetActions";
import { StopRecurring } from "@/components/StopRecurring";
import { createClient } from "@/lib/supabase/server";
import { BetScorecard } from "./BetScorecard";
import { TeamScorecard } from "./TeamScorecard";
import { VegasScorecard } from "./VegasScorecard";

export const metadata = { title: "Bet" };

const STATUS: Record<string, string> = { offered: "Waiting for an answer", accepted: "On", declined: "Declined", cancelled: "Cancelled" };

export default async function BetPage({ params }: { params: Promise<{ id: string }> }) {
  const u = await getUnits();
  const { id } = await params;
  const bet = await getBet(id);
  if (!bet) notFound();
  const day = await getGameDay(bet.gameId);
  if (!day) notFound();
  const me = day.userId;
  const team = isTeamBet(bet);
  const standing = bet.standingBetId
    ? (await (await createClient()).from("standing_bets").select("id, status").eq("id", bet.standingBetId).maybeSingle()).data as { id: string; status: string } | null
    : null;
  const players = betPlayers(bet);
  const mySide = sideOf(bet, me);
  const mine = mySide != null;
  const myTurn = waitingOn(bet, me);
  const offeredBy = players.find((p) => p.id === bet.offeredById) ?? bet.proposer;

  // handicaps and strokes
  const phs = players.map((p) => ({ p, ...playingHandicapFor(day, p.id) }));
  const known = phs.every((x) => x.ph != null);
  const estimate = phs.some((x) => x.estimate);
  let strokeLine = team ? "Strokes off the low player of the four" : "Strokes: the difference in playing handicaps";
  if (known) {
    const low = Math.min(...phs.map((x) => x.ph!));
    const gets = phs.filter((x) => x.ph! > low).map((x) => `${x.p.first_name} ${x.ph! - low}`);
    const hi = phs.find((x) => x.ph! > low);
    const about = estimate ? " (about, until handicaps are locked)" : "";
    strokeLine = !hi ? "Same handicap: no strokes"
      : team ? `Strokes off the low player: ${gets.join(", ")}${about}`
      : `${hi.p.first_name} gets ${hi.ph! - low} stroke${hi.ph! - low === 1 ? "" : "s"}${about}`;
  }

  const vegas = bet.format === "vegas";
  const leo18 = isLeo18(bet);
  const exchange = bet.status === "accepted" && !["finalized", "cancelled"].includes(bet.gameState) && (await exchangeOn());
  const r = bet.result;
  const label = (side: "a" | "b" | "push" | "void") =>
    side === "a" ? `${sideName(bet, "a", false)} win${team ? "" : "s"}` : side === "b" ? `${sideName(bet, "b", false)} win${team ? "" : "s"}` : side === "push" ? "All square" : "No result (not finished)";
  const viewerNet = mine ? netFor(bet, me) : 0;
  const winSide = r ? (r.totalCents > 0 ? "a" : r.totalCents < 0 ? "b" : null) : null;
  const amount = r ? Math.abs(r.totalCents) / 100 : 0;
  // Who pays whom: proposer <-> opponent, partner <-> partner.
  const payments = winSide ? sidePlayers(bet, winSide === "a" ? "b" : "a").map((loser, i) => ({ loser, winner: sidePlayers(bet, winSide)[i] })) : [];

  return (
    <div className="space-y-4">
      <Link href="/bets" className="text-sm font-semibold text-forest-700">← Bets</Link>
      <header>
        <p className="eyebrow">{formatGameDate(bet.gameDate, "long")}{bet.isDemo ? " · Test game" : ""}{vegas ? " · Vegas (2v2)" : team ? " · 2v2 better ball" : ""}</p>
        <h1 className="font-display text-3xl text-forest-900">{matchup(bet)}</h1>
        {team && (
          <p className="text-sm text-slate">{sidePlayers(bet, "a").map((p) => p.first_name + " " + p.last_name).join(" & ")} vs {sidePlayers(bet, "b").map((p) => p.first_name + " " + p.last_name).join(" & ")}</p>
        )}
        <p className="mt-1">
          <span className={`pill ${bet.status === "accepted" ? "bg-forest-100 text-forest-800" : bet.status === "offered" ? "bg-gold-100 text-forest-950" : "bg-line text-slate"}`}>
            {r ? "Settled" : STATUS[bet.status]}
          </span>
          {bet.counters > 0 && bet.status === "offered" && <span className="ml-2 text-xs text-slate">Counter-offer #{bet.counters}</span>}
          {bet.recurring && <span className="pill ml-2 bg-gold-100 text-forest-950">🔁 Weekly</span>}
        </p>
      </header>

      <section className="card space-y-2 p-5">
        <p className="font-display text-2xl text-forest-900">{betTerms(bet, u)}</p>
        <p className="text-sm text-slate">
          {team && !vegas ? "Better ball: on each hole, each team's best score counts. " : ""}
          {vegas ? <>Vegas, gross. Each hole your two scores make a number, low score first (a 10 adds on: 4 and 10 = 50); the lower number wins the difference in points.
            A birdie flips the other team&apos;s number (high score first); two under on a hole flips and doubles it. Paid per point on the 18-hole total.</> : <>
          {leo18
            ? <>Leo 18: an 18-hole match, won on holes. When a match is closed out (up more holes than are left), a new one starts on the next hole and runs to the 18th; the last goes to whoever is up after 18, level pushes.{bet.birdieCents ? (team ? " Birdies: gross birdies by either partner, paid on the difference." : " Birdies: gross, paid on the difference.") : ""}</>
            : bet.pressCents != null
            ? <>Leo: a match on each nine (no 18), won on holes. Whenever anyone goes 2 down on a nine or a press, a new press starts on the next hole and runs to the end of that nine. A halved nine or press pushes.{bet.birdieCents ? (team ? " Birdies: gross birdies by either partner, paid on the difference." : " Birdies: gross, paid on the difference.") : ""}</>
            : <>Three match-play matches: front 9, back 9 and the 18, won on holes. A halved match pushes.{bet.birdieCents ? (team ? " Plus every gross birdie by either partner pays." : " Plus every gross birdie pays.") : ""}</>}</>}
          {team ? " Amounts are per person." : ""}
        </p>
        {bet.kind === "net" && <p className="text-sm font-semibold text-forest-800">{strokeLine}</p>}
        {known && !vegas && <p className="text-xs text-slate">{phs.map((x) => `${x.p.first_name} ${formatHandicap(x.ph!)}`).join(" · ")}</p>}
        {bet.note && <p className="rounded-xl bg-cream p-3 text-sm">“{bet.note}”</p>}
        {bet.recurring && bet.status === "offered" && (
          <p className="rounded-xl bg-gold-100 p-3 text-sm">🔁 <b>Weekly bet.</b> Accepting puts these terms on automatically every week you&apos;re both signed up. Either of you can stop it any time.</p>
        )}
        {standing && (
          <div className="space-y-2 rounded-xl bg-cream p-3 text-sm">
            <p>{standing.status === "active"
              ? <>🔁 <b>Weekly bet:</b> on automatically every week {bet.proposer.first_name} and {bet.opponent.first_name} are both signed up.</>
              : <>🔁 This weekly bet has been stopped. Bets already on still stand; no new weeks are set up.</>}</p>
            {standing.status === "active" && (me === bet.proposer.id || me === bet.opponent.id) && (
              <StopRecurring standingId={standing.id} otherFirst={(me === bet.proposer.id ? bet.opponent : bet.proposer).first_name} />
            )}
          </div>
        )}
        {bet.status === "offered" && !team && (
          <p className="text-sm text-slate">
            {myTurn ? `${offeredBy.first_name} ${bet.offeredById === bet.proposer.id ? "offered" : "suggested"} these amounts. Your move.` : `Waiting for ${bet.awaitingId === bet.proposer.id ? bet.proposer.first_name : bet.opponent.first_name} to answer.`}
          </p>
        )}
        {bet.status === "offered" && team && (
          <div className="space-y-1 rounded-xl bg-cream p-3 text-sm">
            <p>{offeredBy.id === me ? "You" : offeredBy.first_name} {bet.counters ? "suggested" : "offered"} these amounts. It&apos;s on once everyone accepts.</p>
            <ul className="grid grid-cols-2 gap-1">
              {players.map((p) => (
                <li key={p.id} className={bet.waitingOn.includes(p.id) ? "text-slate" : "font-semibold text-forest-800"}>
                  {bet.waitingOn.includes(p.id) ? "○ " : "✓ "}{p.id === me ? "You" : p.first_name}{bet.waitingOn.includes(p.id) ? " (waiting)" : ""}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {r?.format === "vegas" && (
        <section className="card overflow-hidden">
          <div className="space-y-1 p-4">
            <p className="text-sm text-slate">Total points</p>
            <p className="font-display text-3xl text-forest-900">
              {r.points === 0 ? "All square" : `${sideName(bet, r.points > 0 ? "a" : "b", false)} +${Math.abs(r.points)}`}
            </p>
            <p className="text-sm text-slate">{Math.abs(r.points)} points × {u.whole((bet.pointCents ?? 0) / 100, 2)} = <b>{u.whole(amount, 2)}</b> per person</p>
            {!r.complete && <p className="text-sm font-semibold text-bogey">Not every hole has all four scores, so there&apos;s no result: nobody owes anything.</p>}
          </div>
          <div className="space-y-1 border-t border-line bg-cream px-4 py-3">
            {payments.length ? payments.map(({ loser, winner }) => (
              <p key={loser.id} className="flex items-center justify-between gap-2 font-semibold">
                <span>{loser.first_name} owes {winner.first_name} <b className="font-display text-xl">{u.whole(amount, 2)}</b></span>
                {loser.id === me && !u.credits && <VenmoLink handle={winner.venmo_handle} />}
              </p>
            )) : <p className="font-semibold">{r.complete ? "All square: nobody owes anything." : "No result yet."}</p>}
            {mine && <p className="mt-1 text-sm">You: <b>{u.signed(viewerNet)}</b></p>}
            <p className="text-xs text-slate">{u.credits ? "Play credits: nothing to pay." : PAID_BETWEEN_GOLFERS}</p>
          </div>
        </section>
      )}
      {r?.format === "vegas" && <VegasScorecard holes={r.holes} names={players.map((p) => p.first_name)} aName={sideName(bet, "a", false)} bName={sideName(bet, "b", false)} />}
      {r && r.format !== "vegas" && (
        <section className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-forest-50 text-left text-xs text-slate">
              <tr><th className="py-2 pl-4 font-semibold">Match</th><th className="font-semibold">Result</th><th className="pr-4 text-right font-semibold">{u.column}{team ? " each" : ""}</th></tr>
            </thead>
            <tbody>
              {r.segments.map((s) => {
                const lastHole = (s.press?.nine ?? s.name) === "Front" ? 9 : 18;
                const early = s.decidedOnHole != null && s.decidedOnHole < lastHole;
                return (
                  <tr key={s.name} className="border-t border-line">
                    <td className={`py-2.5 pl-4 font-semibold ${s.press ? "pl-7 font-normal" : ""}`}>
                      {leo18 ? (s.press ? `New match from hole ${s.press.startHole}` : "First match (18)")
                        : s.name === "Overall" ? "Overall (18)" : s.press ? `Press from hole ${s.press.startHole}` : bet.pressCents != null ? `${s.name} 9` : s.name}
                    </td>
                    <td>
                      {label(s.outcome)}{s.outcome === "a" || s.outcome === "b" ? ` ${s.label}` : ""}
                      {early && <span className="block text-xs text-slate">decided on hole {s.decidedOnHole}</span>}
                    </td>
                    <td className="pr-4 text-right font-semibold">{s.cents ? u.short(Math.abs(s.cents)) : "–"}</td>
                  </tr>
                );
              })}
              <tr className="border-t border-line">
                <td className="py-2.5 pl-4 font-semibold">Birdies</td>
                <td>{sideName(bet, "a", false)} {r.birdies.a} · {sideName(bet, "b", false)} {r.birdies.b}</td>
                <td className="pr-4 text-right font-semibold">{r.birdies.cents ? `${sideName(bet, r.birdies.cents > 0 ? "a" : "b", false)} ${u.amount(Math.abs(r.birdies.cents))}` : "–"}</td>
              </tr>
            </tbody>
          </table>
          <div className="space-y-1 border-t border-line bg-cream px-4 py-3">
            {payments.length ? payments.map(({ loser, winner }) => (
              <p key={loser.id} className="flex items-center justify-between gap-2 font-semibold">
                <span>{loser.first_name} owes {winner.first_name} <b className="font-display text-xl">{u.whole(amount)}</b></span>
                {loser.id === me && !u.credits && <VenmoLink handle={winner.venmo_handle} />}
              </p>
            )) : <p className="font-semibold">All square: nobody owes anything.</p>}
            {bet.kind === "net" && r.format === "single" && r.strokes.count > 0 && <p className="text-xs text-slate">Net scores: {r.strokes.receiver === "a" ? bet.proposer.first_name : bet.opponent.first_name} got {r.strokes.count} strokes.</p>}
            {mine && <p className="mt-1 text-sm">You: <b>{u.signed(viewerNet)}</b></p>}
            <p className="text-xs text-slate">{u.credits ? "Play credits: nothing to pay." : PAID_BETWEEN_GOLFERS}</p>
          </div>
        </section>
      )}
      {r?.format === "single" && <BetScorecard holes={r.holes} aName={bet.proposer.first_name} bName={bet.opponent.first_name} net={bet.kind === "net"} leo={bet.pressCents != null ? (leo18 ? "leo18" : "leo") : undefined} />}
      {r?.format === "better_ball" && (
        <TeamScorecard holes={r.holes} names={players.map((p) => p.first_name)} aName={sideName(bet, "a", false)} bName={sideName(bet, "b", false)} net={bet.kind === "net"} leo={bet.pressCents != null ? (leo18 ? "leo18" : "leo") : undefined} />
      )}
      {bet.status === "accepted" && !r && (
        <p className="card p-4 text-sm text-slate">The bet settles automatically when the game&apos;s results are made official.</p>
      )}

      {(mine || day.canManage) && bet.status !== "declined" && bet.status !== "cancelled" && !r && (
        <BetActions betId={bet.id} myTurn={myTurn}
          canCancel={mine && bet.status === "offered"}
          canVoid={day.canManage && bet.status === "accepted"}
          current={{ kind: bet.kind, front: bet.frontCents / 100, back: bet.backCents / 100, overall: bet.overallCents / 100, birdie: bet.birdieCents / 100 }}
          leo={bet.pressCents != null ? { kind: bet.kind, nine: (leo18 ? bet.overallCents : bet.frontCents) / 100, press: bet.pressCents / 100, birdie: bet.birdieCents / 100, eighteen: leo18 } : undefined}
          vegasPoint={vegas ? (bet.pointCents ?? 0) / 100 : undefined}
          strokeNote={{ net: strokeLine, gross: "Straight up, no strokes" }}
          otherFirst={team ? "everyone" : (bet.proposer.id === me ? bet.opponent : bet.proposer).first_name}
          team={team} />
      )}
      {exchange && (
        <Link href={`/exchange/match/${bet.id}`} className="card flex items-center justify-between gap-3 p-4">
          <span>
            <span className="block font-semibold text-forest-900">📈 On the Betting Exchange</span>
            <span className="block text-sm text-slate">{mine ? "See play-credit offers on your match (you can't take part in them)" : "Create an exchange offer on this match (play credits)"}</span>
          </span>
          <span aria-hidden className="text-xl text-slate">→</span>
        </Link>
      )}
      {!["finalized", "cancelled"].includes(bet.gameState) && (
        <Link href={`/games/${bet.gameId}`} className="btn-outline flex w-full items-center justify-center gap-2">
          <span aria-hidden>👥</span> Who&apos;s playing: make another bet
        </Link>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Link href={`/bets?game=${bet.gameId}`} className="btn-quiet border border-line text-sm">All bets this game</Link>
        <Link href={mine ? "/my-game#bets" : `/bets/golfer/${bet.proposer.id}`} className="btn-quiet border border-line text-sm">{mine ? "My bets" : `${bet.proposer.first_name}'s bets`}</Link>
      </div>
    </div>
  );
}
