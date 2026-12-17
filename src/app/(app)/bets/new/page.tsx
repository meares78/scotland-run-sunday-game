import Link from "next/link";
import { notFound } from "next/navigation";
import { getGameDay } from "@/lib/gameDay";
import { getViewer } from "@/lib/data";
import { hasFeature } from "@/lib/club";
import { bettableGolfers, isPlayingDay, nameOf, playingHandicapFor } from "@/lib/gameModel";
import { formatGameDate } from "@/lib/format";
import { formatHandicap } from "@/engine/handicap";
import { BetForm } from "../BetForm";

export const metadata = { title: "Make a bet" };

export default async function NewBetPage({ searchParams }: { searchParams: Promise<{ game?: string; opponent?: string }> }) {
  const { game, opponent } = await searchParams;
  if (!game) notFound();
  const { club } = await getViewer();
  if (!hasFeature(club, "bets")) notFound();
  const leoAllowed = hasFeature(club, "leo");
  const leo18Allowed = hasFeature(club, "leo18");
  const day = await getGameDay(game);
  if (!day) notFound();
  const meIn = isPlayingDay(day, day.userId);
  const back = <Link href={`/games/${game}`} className="text-sm font-semibold text-forest-700">← Who&apos;s playing</Link>;
  if (!meIn) {
    return <div className="space-y-3">{back}<p className="card p-5 text-slate">Sign up for this game first, or say you&apos;re playing that day outside the game on the <Link href="/bets" className="font-semibold text-forest-700">Bets</Link> page. Then you can bet anyone playing.</p></div>;
  }
  if (!opponent) return <PickOpponent gameId={game} day={day} back={back} />;
  const opp = bettableGolfers(day).find((r) => r.id === opponent);
  if (!opp || opp.id === day.userId) notFound();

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
          {leoAllowed || leo18Allowed
            ? `Nassau (front 9, back 9 and the 18)${leoAllowed ? ", Leo (two nines with automatic presses)" : ""}${leo18Allowed ? ", Leo 18 (a new match at each close-out)" : ""}, plus birdies.`
            : "Nassau: three match-play matches (front 9, back 9 and the 18), plus birdies."}
          {mine.ph != null && theirs.ph != null && ` You play ${formatHandicap(mine.ph)}, ${opp.first_name} plays ${formatHandicap(theirs.ph)}.`}
        </p>
      </header>
      <section className="card p-5">
        <BetForm mode="offer" gameId={game} opponentId={opp.id} opponentFirst={opp.first_name} leoAllowed={leoAllowed} leo18Allowed={leo18Allowed}
          strokeNote={{ net: netNote, gross: "Straight up, no strokes" }} />
      </section>
      <p className="text-xs text-slate">{opp.first_name} gets a notice to accept, decline or suggest different amounts. Bets close once either of you has a score entered.</p>
    </div>
  );
}

/** No opponent yet: pick who to bet. Golfers you already have a 1v1 with this week link to that bet. */
async function PickOpponent({ gameId, day, back }: { gameId: string; day: NonNullable<Awaited<ReturnType<typeof getGameDay>>>; back: React.ReactNode }) {
  const { supabase } = await getViewer();
  const { data: mine } = await supabase.from("bets").select("id, proposer_id, opponent_id")
    .eq("game_id", gameId).eq("format", "single").in("status", ["offered", "accepted"])
    .or(`proposer_id.eq.${day.userId},opponent_id.eq.${day.userId}`);
  const existing = new Map((mine ?? []).map((b) => [b.proposer_id === day.userId ? b.opponent_id : b.proposer_id, b.id]));
  const others = bettableGolfers(day).filter((r) => r.id !== day.userId).sort((a, b) => Number(a.outside) - Number(b.outside) || nameOf(a).localeCompare(nameOf(b)));
  return (
    <div className="space-y-4">
      {back}
      <header>
        <p className="eyebrow">{formatGameDate(day.game.game_date, "long")}{day.game.is_demo ? " · Test game" : ""}</p>
        <h1 className="font-display text-3xl text-forest-900">1v1 bet</h1>
        <p className="text-sm text-slate">Who do you want to bet? Everyone playing that day, in the game or not.</p>
      </header>
      <ul className="card divide-y divide-line">
        {others.map((r) => {
          const ph = playingHandicapFor(day, r.id).ph;
          const bet = existing.get(r.id);
          return (
            <li key={r.id}>
              <Link href={bet ? `/bets/${bet}` : `/bets/new?game=${gameId}&opponent=${r.id}`} className="flex min-h-14 items-center justify-between gap-3 px-4">
                <span>
                  <span className="font-semibold">{nameOf(r)}{ph != null && <span className="ml-2 text-sm font-normal text-slate">plays {formatHandicap(ph)}</span>}</span>
                  {r.outside && <span className="block text-xs text-slate">Playing, not in the game</span>}
                </span>
                <span className={`shrink-0 text-sm ${bet ? "text-slate" : "font-semibold text-forest-700"}`}>{bet ? "See your bet" : "Bet →"}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
