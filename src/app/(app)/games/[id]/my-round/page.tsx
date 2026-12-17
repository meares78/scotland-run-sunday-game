import Link from "next/link";
import { notFound } from "next/navigation";
import { getGameDay } from "@/lib/gameDay";
import { formatGameDate } from "@/lib/format";
import { formatHandicap } from "@/engine/handicap";
import { OutsideCard } from "./OutsideCard";

export const metadata = { title: "My card" };

/** The card of a golfer playing this day outside the game: only they enter it, until the results are official. */
export default async function MyRoundPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const day = await getGameDay(id);
  if (!day) notFound();
  const me = day.outside.find((o) => o.id === day.userId);
  const back = <Link href="/bets" className="text-sm font-semibold text-forest-700">← Bets</Link>;
  if (!me) return <div className="space-y-3">{back}<p className="card p-5 text-slate">You&apos;re not playing this day outside the game. You can say you are on the Bets page.</p></div>;
  const tee = day.tees.find((t) => t.id === me.teeId);
  const closed = day.game.state === "finalized" || day.game.state === "cancelled";
  return (
    <div className="space-y-4">
      {back}
      <header>
        <p className="eyebrow">{formatGameDate(day.game.game_date, "long")} · Not in the game</p>
        <h1 className="font-display text-3xl text-forest-900">My card</h1>
        <p className="text-sm text-slate">{tee?.label ?? ""} · plays {formatHandicap(me.playingHandicap)}. Only you can enter this card, until the results are official. It counts for your bets only.</p>
      </header>
      <OutsideCard gameId={id} holes={day.holes} strokes={me.strokes} initial={me.scores} closed={closed} />
    </div>
  );
}
