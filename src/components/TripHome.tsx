import Link from "next/link";
import { gameTitle, type GameSummary } from "@/lib/data";
import { formatGameDate } from "@/lib/format";
import { ImInButton } from "@/components/RegistrationButtons";

type Offer = { id: string; fromName: string; summary: string };

/** Home for a golf trip: what's live, what needs you, then every round in order. */
export function TripHome({ tripName, firstName, rounds, live, offers, toSign, needsProfile, isAdmin, seasonOn }: {
  tripName: string; firstName: string; rounds: GameSummary[]; live: boolean; offers: Offer[];
  toSign: { gameId: string }[]; needsProfile: boolean; isAdmin: boolean; seasonOn: boolean;
}) {
  const mine = rounds.filter((r) => r.myStatus === "registered").length;
  return (
    <div className="space-y-4">
      <header>
        <p className="eyebrow">{firstName ? `Welcome, ${firstName}` : "Welcome"}</p>
        <h1 className="font-display text-3xl text-forest-900">{tripName}</h1>
        <p className="text-sm text-slate">{rounds.length === 0 ? "No rounds left on the schedule." : `${rounds.length} round${rounds.length === 1 ? "" : "s"} to go · you're in ${mine}.`}</p>
      </header>
      {needsProfile && (
        <Link href="/profile" className="card flex items-center justify-between border-gold-500 bg-gold-100 p-4">
          <span className="font-semibold text-forest-950">Add your name and Handicap Index</span>
          <span aria-hidden className="text-xl text-gold-600">→</span>
        </Link>
      )}
      {live && (
        <Link href="/live" className="card flex items-center justify-between border-forest-700 bg-forest-800 p-4 text-white">
          <span><span className="block font-display text-xl">A round is on</span><span className="text-sm text-forest-100">Groups, scoring and the live leaderboard</span></span>
          <span aria-hidden className="text-2xl text-gold-500">→</span>
        </Link>
      )}
      {offers.map((b) => (
        <Link key={b.id} href={`/bets/${b.id}`} className="card flex items-center justify-between border-gold-500 bg-gold-100 p-4">
          <span><span className="block font-semibold text-forest-950">🤝 {b.fromName} wants a bet</span><span className="text-sm text-forest-900">{b.summary}</span></span>
          <span aria-hidden className="text-xl text-gold-600">→</span>
        </Link>
      ))}
      {toSign.map((c) => (
        <Link key={c.gameId} href={`/games/${c.gameId}/card`} className="card flex items-center justify-between border-gold-500 bg-gold-100 p-4">
          <span className="font-semibold text-forest-950">✍️ Check and sign your card</span>
          <span aria-hidden className="text-xl text-gold-600">→</span>
        </Link>
      ))}
      <section className="space-y-2" aria-labelledby="trip-rounds">
        <h2 id="trip-rounds" className="text-sm font-semibold uppercase tracking-wider text-slate">The rounds</h2>
        {rounds.length === 0 && isAdmin && <p className="card p-4 text-sm text-slate"><Link href="/admin/schedule" className="font-semibold text-forest-700">Schedule a round</Link> to get started.</p>}
        <ul className="space-y-2">
          {rounds.map((g) => (
            <li key={g.id} className="card flex items-center justify-between gap-3 p-4">
              <Link href={`/games/${g.id}`} className="min-w-0">
                <span className="block font-display text-lg text-forest-900">{gameTitle(g)}</span>
                <span className="block text-sm text-slate">{formatGameDate(g.game_date)} · {g.registered.length} playing</span>
              </Link>
              <div className="w-28 shrink-0"><ImInButton gameId={g.id} registered={g.myStatus === "registered"} open={g.registrationOpen} size="sm" /></div>
            </li>
          ))}
        </ul>
      </section>
      <nav className="grid grid-cols-2 gap-2" aria-label="Trip">
        {seasonOn && <Link href="/season" className="card p-4 text-center font-semibold text-forest-900">🏆 Trip standings</Link>}
        <Link href="/bets" className="card p-4 text-center font-semibold text-forest-900">🤝 Bets</Link>
      </nav>
    </div>
  );
}
