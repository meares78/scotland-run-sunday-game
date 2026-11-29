import Link from "next/link";
import { getUpcomingGames, getViewer } from "@/lib/data";
import { formatEastern, formatGameDate, fullName, todayEastern } from "@/lib/format";
import { ImInButton, OrganizeButton } from "@/components/RegistrationButtons";
import { FieldStatus } from "@/components/FieldStatus";
import { getActiveGameIds, getCardsToSign, getDemoGame } from "@/lib/gameDay";

export default async function HomePage() {
  const [{ profile, isAdmin }, games, demo, active, toSign] = await Promise.all([getViewer(), getUpcomingGames(), getDemoGame(), getActiveGameIds(), getCardsToSign()]);
  const liveReal = active.filter((g) => !g.is_demo);
  const next = games[0];
  const isGameDay = next?.game_date === todayEastern();
  const needsProfile = profile.handicap_index == null || !profile.first_name;

  return (
    <div className="space-y-4">
      <p className="text-slate">Hi {profile.first_name || "there"}.</p>

      {needsProfile && (
        <Link href="/profile" className="card flex items-center justify-between border-gold-500 bg-gold-100 p-4">
          <span className="font-semibold text-forest-950">Add your name and Handicap Index</span>
          <span aria-hidden className="text-xl text-gold-600">→</span>
        </Link>
      )}

      {toSign.map((c) => (
        <Link key={c.gameId} href={`/games/${c.gameId}/card`} className="card flex items-center justify-between border-gold-500 bg-gold-100 p-4">
          <span>
            <span className="block font-display text-xl text-forest-950">✍ Sign your scorecard</span>
            <span className="text-sm text-forest-900">{c.is_demo ? "Test game" : "Your card is in"}: check it and sign to see the leaderboard</span>
          </span>
          <span aria-hidden className="text-2xl text-gold-600">→</span>
        </Link>
      ))}

      {liveReal.length > 0 && (
        <Link href="/live" className="card flex items-center justify-between border-forest-700 bg-forest-800 p-4 text-white">
          <span><span className="block font-display text-xl">Game day is on</span><span className="text-sm text-forest-100">Groups, scoring and the live leaderboard</span></span>
          <span aria-hidden className="text-2xl text-gold-500">→</span>
        </Link>
      )}

      {demo && (demo.mine || isAdmin) && (
        <Link href={isAdmin ? `/games/${demo.id}/manage` : `/live?game=${demo.id}`} className="card flex items-center justify-between border-dashed border-gold-500 p-4">
          <span>
            <span className="block font-semibold text-forest-950">🧪 Test game</span>
            <span className="text-sm text-slate">Practice groups and scoring. Doesn&apos;t count for money or history.</span>
          </span>
          <span aria-hidden className="text-xl text-gold-600">→</span>
        </Link>
      )}

      {next ? (
        <section className="card overflow-hidden" aria-labelledby="next-game">
          <div className="bg-forest-800 px-5 py-4 text-white">
            <p className="eyebrow !text-gold-500">{isGameDay ? "Today" : "Next Sunday game"}</p>
            <h1 id="next-game" className="font-display text-3xl">{formatGameDate(next.game_date, "long")}</h1>
            <p className="mt-1 text-sm text-forest-100">
              {next.registrationOpen ? `Sign-ups close ${formatEastern(next.registration_closes_at)}` : "Registration closed"}
            </p>
          </div>
          <div className="space-y-4 p-5">
            <div className="flex items-center gap-2">
              <span className={`pill ${next.myStatus === "registered" ? "bg-forest-100 text-forest-800" : "bg-line text-slate"}`}>
                {next.myStatus === "registered" ? "✓ You're playing" : "Not signed up"}
              </span>
            </div>
            <ImInButton gameId={next.id} registered={next.myStatus === "registered"} open={next.registrationOpen} />
            <FieldStatus count={next.registered.length} min={next.min_players} />
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl bg-cream p-3">
                <dt className="text-slate">Organizer</dt>
                <dd className="font-semibold">{next.organizer ? fullName(next.organizer) : "Not yet"}</dd>
              </div>
              <div className="rounded-xl bg-cream p-3">
                <dt className="text-slate">Groups</dt>
                <dd className="font-semibold">{next.groupsPublished ? "Published" : "Not yet"}</dd>
              </div>
            </dl>
            {!next.organizer && next.state !== "finalized" && <OrganizeButton gameId={next.id} />}
            <Link href={`/games/${next.id}`} className="btn-quiet w-full border border-line">See who&apos;s playing</Link>
          </div>
        </section>
      ) : (
        <p className="card p-5">No upcoming games yet.</p>
      )}

      <section className="grid grid-cols-2 gap-3">
        <Link href="/games" className="card p-4">
          <p className="eyebrow">Upcoming</p>
          <p className="mt-1 font-semibold">{games.filter((g) => g.myStatus === "registered").length} Sundays signed up</p>
        </Link>
        <Link href="/my-game" className="card p-4">
          <p className="eyebrow">This year</p>
          <p className="mt-1 font-semibold">Winnings coming soon</p>
        </Link>
      </section>
    </div>
  );
}
