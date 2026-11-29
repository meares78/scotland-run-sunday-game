import Link from "next/link";
import type { GameDay } from "@/lib/gameModel";

/** Shown instead of the leaderboard until the viewer has signed their own card. */
export function LeaderboardLocked({ day }: { day: GameDay }) {
  const card = day.cards[day.userId];
  const ready = card?.status === "submitted";
  return (
    <div className="card space-y-3 p-5 text-center">
      <p className="text-3xl" aria-hidden>🔒</p>
      <p className="font-display text-xl text-forest-900">The leaderboard opens when you sign your card</p>
      <p className="text-sm text-slate">
        {!card ? "Only golfers who've signed their card can see everyone's scores."
          : ready ? "Your scorekeeper has submitted your card. Check it and sign to see how everyone's doing."
          : "Finish your round. Once your scorekeeper submits the cards, you'll check and sign yours."}
      </p>
      {ready && <Link href={`/games/${day.game.id}/card`} className="btn-primary w-full">Check &amp; sign my card</Link>}
    </div>
  );
}
