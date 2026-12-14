import Link from "next/link";
import { notFound } from "next/navigation";
import { getGameDay } from "@/lib/gameDay";
import { liveCompetition, phase, teesByGolfer, venmoByGolfer } from "@/lib/gameModel";
import { formatGameDate } from "@/lib/format";
import { Leaderboard } from "@/components/Leaderboard";
import { AutoRefresh } from "@/components/AutoRefresh";
import { GroupsList } from "@/components/GroupsList";
import { LeaderboardLocked } from "@/components/LeaderboardLocked";

export const metadata = { title: "Leaderboard" };

export default async function ResultsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const day = await getGameDay(id);
  if (!day) notFound();
  const p = phase(day);
  const final = p === "final" && day.official;
  const underway = p === "playing" || p === "signing" || p === "review";
  let result = final ? day.official : underway && day.canSeeAll ? liveCompetition(day) : null;
  // results made official before skins recorded who tied: fill that in from the same scores (display only)
  if (final && result && result.skins.some((s) => s.status === "tied" && !s.lowIds)) {
    const again = liveCompetition(day);
    if (again) result = { ...result, skins: result.skins.map((s) => ({ ...s, lowIds: s.lowIds ?? again.skins.find((x) => x.hole === s.hole)?.lowIds })) };
  }

  return (
    <div className="space-y-4">
      <Link href={`/games/${id}`} className="text-sm font-semibold text-forest-700">← Who&apos;s playing</Link>
      <header>
        <p className="eyebrow">{final ? "Final results" : "Live leaderboard"}{day.game.is_demo ? " · Test game" : ""}</p>
        <h1 className="font-display text-3xl text-forest-900">{formatGameDate(day.game.game_date, "long")}</h1>
        {!final && result && <p className="text-sm text-slate">Unofficial until every card is signed. Updates every 30 seconds; money is what it would pay if play ended now.</p>}
      </header>
      {!final && result && <AutoRefresh seconds={30} />}
      {result ? (
        <Leaderboard result={result} final={Boolean(final)} meId={day.userId} tees={teesByGolfer(day)} gameId={id} venmo={venmoByGolfer(day)}
          paidOut={Object.entries(day.payments).filter(([, m]) => m.paidOut).map(([u]) => u)} canMarkPaid={Boolean(final) && day.canManage} />
      ) : underway ? (
        <LeaderboardLocked day={day} />
      ) : (
        <p className="card p-5 text-slate">The leaderboard appears once the organizer publishes the groups.</p>
      )}
      {(final || result) && (
        <Link href={`/bets?game=${id}`} className="card flex items-center justify-between p-4">
          <span><span className="block font-semibold text-forest-900">🤝 Bets for this game</span>
            <span className="text-sm text-slate">Every side bet, who won each match and who owes whom</span></span>
          <span aria-hidden className="text-xl text-slate">→</span>
        </Link>
      )}
      {day.groups.some((g) => g.published) && (
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-slate">{day.canSeeAll ? "Groups" : "Your group"}</h2>
          <GroupsList day={day} />
        </section>
      )}
    </div>
  );
}
