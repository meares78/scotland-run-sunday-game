import Link from "next/link";
import { getActiveGameIds, getGameDay } from "@/lib/gameDay";
import { isSigned, liveCompetition, nameOf, phase, teesByGolfer } from "@/lib/gameModel";
import { LeaderboardLocked } from "@/components/LeaderboardLocked";
import { formatGameDate } from "@/lib/format";
import { gameTitle } from "@/lib/data";
import { Leaderboard } from "@/components/Leaderboard";
import { AutoRefresh } from "@/components/AutoRefresh";
import { GroupsList } from "@/components/GroupsList";

export const metadata = { title: "Live Game" };

export default async function LivePage({ searchParams }: { searchParams: Promise<{ game?: string }> }) {
  const { game: pick } = await searchParams;
  const games = await getActiveGameIds();
  if (games.length === 0) {
    return (
      <div className="space-y-3">
        <h1 className="font-display text-2xl text-forest-900">Live Game</h1>
        <p className="card p-5 text-slate">Nothing live right now. Groups, scoring and the leaderboard show up here once the organizer locks the field on game day.</p>
      </div>
    );
  }
  const current = games.find((g) => g.id === pick) ?? games[0];
  const day = (await getGameDay(current.id))!;
  const p = phase(day);
  const keeping = day.groups.filter((g) => g.published && g.scorekeeperId === day.userId);
  // in a group someone else keeps: check your own scores as they go in
  const myGroup = day.groups.find((g) => g.published && g.members.includes(day.userId) && g.scorekeeperId !== day.userId);
  const underway = p === "playing" || p === "signing" || p === "review";
  const result = underway && day.canSeeAll ? liveCompetition(day) : null;
  const myCard = day.cards[day.userId];

  return (
    <div className="space-y-4">
      {games.length > 1 && (
        <nav className="flex gap-2 overflow-x-auto" aria-label="Games">
          {games.map((g) => (
            <Link key={g.id} href={`/live?game=${g.id}`} aria-current={g.id === current.id ? "page" : undefined}
              className={`pill whitespace-nowrap px-3 py-2 text-sm ${g.id === current.id ? "bg-forest-800 text-white" : "bg-line text-slate"}`}>
              {g.is_demo ? "🧪 Test game" : `${formatGameDate(g.game_date)}${g.label ? ` · ${gameTitle({ label: g.label, teeTime: g.tee_time?.slice(0, 5), seriesShort: "" })}` : ""}`}
            </Link>
          ))}
        </nav>
      )}
      <header>
        <p className="eyebrow">Live{day.game.is_demo ? " · Test game" : day.game.label ? ` · ${gameTitle(day.game)}` : ""}</p>
        <h1 className="font-display text-3xl text-forest-900">{formatGameDate(day.game.game_date, "long")}</h1>
      </header>
      {result && <AutoRefresh seconds={30} />}

      {p === "setup" && (
        <p className="card p-5 text-slate">
          The field is locked. {day.organizer ? nameOf(day.organizer) : "The organizer"} is setting handicaps and groups. They&apos;ll show up here when published.
        </p>
      )}

      {myCard?.status === "submitted" && !isSigned(myCard) && (
        <Link href={`/games/${day.game.id}/card`} className="card flex items-center justify-between gap-3 border-forest-700 bg-forest-800 p-4 text-white">
          <span>
            <span className="block font-display text-xl">✍ Sign your scorecard</span>
            <span className="text-sm text-forest-100">Check your hole-by-hole scores, then sign</span>
          </span>
          <span aria-hidden className="text-2xl text-gold-500">→</span>
        </Link>
      )}
      {myCard && myCard.status === "in_progress" && myCard.disputeNote && (
        <p className="rounded-xl bg-gold-100 p-3 text-sm text-forest-950">Your card went back to the scorekeeper: “{myCard.disputeNote}”. You&apos;ll be asked to sign again once it&apos;s fixed.</p>
      )}

      {keeping.map((g) => {
        const done = g.members.every((u) => day.cards[u]?.status === "submitted");
        return (
          <Link key={g.id} href={`/games/${day.game.id}/score/${g.id}`} className="card flex items-center justify-between gap-3 border-gold-500 bg-gold-100 p-4">
            <span>
              <span className="block font-display text-xl text-forest-950">{done ? `${g.name} cards submitted` : `Keep score for ${g.name}`}</span>
              <span className="text-sm text-forest-900">{done ? "Tap to review" : "You're the scorekeeper"}</span>
            </span>
            <span aria-hidden className="text-2xl text-gold-600">→</span>
          </Link>
        );
      })}

      {myGroup && underway && (
        <Link href={`/games/${day.game.id}/score/${myGroup.id}`} className="card flex items-center justify-between gap-3 p-4">
          <span>
            <span className="block font-display text-xl text-forest-900">Check your scores</span>
            <span className="text-sm text-slate">{myGroup.name}&apos;s card, every hole as it&apos;s entered</span>
          </span>
          <span aria-hidden className="text-2xl text-forest-700">→</span>
        </Link>
      )}

      {day.canManage && (
        <Link href={`/games/${day.game.id}/manage`} className="btn-outline w-full">Organizer tools</Link>
      )}

      {result && (
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-slate">Leaderboard</h2>
          <Leaderboard result={result} final={false} meId={day.userId} tees={teesByGolfer(day)} gameId={day.game.id} />
        </section>
      )}
      {underway && !result && <LeaderboardLocked day={day} />}

      {day.groups.some((g) => g.published) && (
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-slate">{day.canSeeAll ? "Groups" : "Your group"}</h2>
          <GroupsList day={day} />
        </section>
      )}
    </div>
  );
}
