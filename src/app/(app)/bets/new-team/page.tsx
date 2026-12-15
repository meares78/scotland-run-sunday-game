import Link from "next/link";
import { notFound } from "next/navigation";
import { getGameDay } from "@/lib/gameDay";
import { nameOf, playingHandicapFor } from "@/lib/gameModel";
import { formatGameDate } from "@/lib/format";
import { getViewer } from "@/lib/data";
import { hasFeature } from "@/lib/club";
import { TeamBetBuilder, type Pick } from "./TeamBetBuilder";

export const metadata = { title: "2v2 bet" };

export default async function NewTeamBetPage({ searchParams }: { searchParams: Promise<{ game?: string; partner?: string; opponent?: string; type?: string }> }) {
  const { game, partner, opponent, type } = await searchParams;
  if (!game) notFound();
  const { club } = await getViewer();
  const nassauAllowed = hasFeature(club, "bets") && hasFeature(club, "team_bets");
  const vegasAllowed = hasFeature(club, "bets") && hasFeature(club, "vegas");
  if (type === "vegas" ? !vegasAllowed : !nassauAllowed && !vegasAllowed) notFound();
  const day = await getGameDay(game);
  if (!day) notFound();
  const back = <Link href={`/games/${game}`} className="text-sm font-semibold text-forest-700">← Who&apos;s playing</Link>;
  const meReg = day.registered.find((r) => r.id === day.userId);
  if (!meReg) {
    return <div className="space-y-3">{back}<p className="card p-5 text-slate">Sign up for this game first, then you can set up a 2v2 bet.</p></div>;
  }
  const pick = (r: (typeof day.registered)[number]): Pick => {
    const h = playingHandicapFor(day, r.id);
    return { id: r.id, name: nameOf(r), first: r.first_name, ph: h.ph, estimate: h.estimate };
  };
  const others = day.registered.filter((r) => r.id !== day.userId && !r.is_guest).map(pick).sort((a, b) => a.name.localeCompare(b.name));
  if (others.length < 3) {
    return <div className="space-y-3">{back}<p className="card p-5 text-slate">A 2v2 bet needs at least four golfers signed up.</p></div>;
  }
  const valid = (id?: string) => (id && others.some((o) => o.id === id) ? id : undefined);

  return (
    <div className="space-y-4">
      {back}
      <header>
        <p className="eyebrow">{formatGameDate(day.game.game_date, "long")}{day.game.is_demo ? " · Test game" : ""}</p>
        <h1 className="font-display text-3xl text-forest-900">{type === "vegas" ? "Vegas" : "2v2 bet"}</h1>
        <p className="text-sm text-slate">
          Pick a partner and two opponents, then the game: better ball Nassau (your team&apos;s best score each hole; front, back and 18
          as match play, plus birdies) or Vegas (both scores make a number; points per hole).
        </p>
      </header>
      <TeamBetBuilder gameId={game} me={pick(meReg)} players={others} initialPartner={valid(partner)} initialOpponent={valid(opponent)} initialGame={type === "vegas" ? "vegas" : "nassau"}
        vegasAllowed={vegasAllowed} nassauAllowed={nassauAllowed} leoAllowed={nassauAllowed && hasFeature(club, "leo")} leo18Allowed={nassauAllowed && hasFeature(club, "leo18")} />
      <p className="text-xs text-slate">Your partner and both opponents each get a notice. The bet is on once all three accept; anyone can suggest different amounts, and then everyone accepts again. Bets close once any of the four has a score entered.</p>
    </div>
  );
}
