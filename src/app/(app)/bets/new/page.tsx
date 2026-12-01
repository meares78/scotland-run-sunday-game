import Link from "next/link";
import { notFound } from "next/navigation";
import { getGameDay } from "@/lib/gameDay";
import { nameOf, playingHandicapFor } from "@/lib/gameModel";
import { formatGameDate } from "@/lib/format";
import { formatHandicap } from "@/engine/handicap";
import { BetForm } from "../BetForm";

export const metadata = { title: "Make a bet" };

export default async function NewBetPage({ searchParams }: { searchParams: Promise<{ game?: string; opponent?: string }> }) {
  const { game, opponent } = await searchParams;
  if (!game || !opponent) notFound();
  const day = await getGameDay(game);
  if (!day) notFound();
  const opp = day.registered.find((r) => r.id === opponent);
  const meIn = day.registered.some((r) => r.id === day.userId);
  const back = <Link href={`/games/${game}`} className="text-sm font-semibold text-forest-700">← Who&apos;s playing</Link>;
  if (!opp || opp.id === day.userId) notFound();
  if (!meIn) {
    return <div className="space-y-3">{back}<p className="card p-5 text-slate">Sign up for this game first, then you can bet other golfers in it.</p></div>;
  }

  const mine = playingHandicapFor(day, day.userId), theirs = playingHandicapFor(day, opp.id);
  let netNote = "Strokes: the difference in playing handicaps";
  if (mine.ph != null && theirs.ph != null) {
    const diff = Math.abs(mine.ph - theirs.ph);
    const who = mine.ph > theirs.ph ? "You get" : `${opp.first_name} gets`;
    netNote = diff === 0 ? "Same handicap: no strokes" : `${who} ${diff} stroke${diff === 1 ? "" : "s"}${mine.estimate || theirs.estimate ? " (about, until handicaps are locked)" : ""}`;
  }

  return (
    <div className="space-y-4">
      {back}
      <header>
        <p className="eyebrow">{formatGameDate(day.game.game_date, "long")}{day.game.is_demo ? " · Test game" : ""}</p>
        <h1 className="font-display text-3xl text-forest-900">Bet {nameOf(opp)}</h1>
        <p className="text-sm text-slate">
          Nassau: three match-play matches (front 9, back 9 and the 18), plus birdies.
          {mine.ph != null && theirs.ph != null && ` You play ${formatHandicap(mine.ph)}, ${opp.first_name} plays ${formatHandicap(theirs.ph)}.`}
        </p>
      </header>
      <section className="card p-5">
        <BetForm mode="offer" gameId={game} opponentId={opp.id} opponentFirst={opp.first_name}
          strokeNote={{ net: netNote, gross: "Straight up, no strokes" }} />
      </section>
      <p className="text-xs text-slate">{opp.first_name} gets a notice to accept, decline or suggest different amounts. Bets close once either of you has a score entered.</p>
    </div>
  );
}
