import Link from "next/link";
import { getUpcomingGames } from "@/lib/data";
import { formatEastern, formatGameDate, fullName } from "@/lib/format";
import { ImInButton } from "@/components/RegistrationButtons";

export const metadata = { title: "Upcoming games" };

export default async function GamesPage() {
  const games = await getUpcomingGames();
  return (
    <div className="space-y-3">
      <h1 className="font-display text-2xl text-forest-900">Upcoming Sundays</h1>
      <p className="text-sm text-slate">Sign up for as many Sundays as you like. Each one has its own list.</p>
      <ul className="space-y-3">
        {games.map((g) => {
          const met = g.registered.length >= g.min_players;
          return (
            <li key={g.id} className="card p-4">
              <div className="flex items-start justify-between gap-3">
                <Link href={`/games/${g.id}`} className="min-w-0">
                  <p className="font-display text-xl text-forest-900">{formatGameDate(g.game_date)}</p>
                  <p className="text-sm text-slate">
                    {g.registered.length} playing {met ? "· ✓ official" : `· need ${g.min_players - g.registered.length} more`}
                  </p>
                  <p className="text-sm text-slate">Organizer: {g.organizer ? fullName(g.organizer) : "needed"}</p>
                  {g.registrationOpen && <p className="text-xs text-slate">Closes {formatEastern(g.registration_closes_at, true)}</p>}
                </Link>
                <div className="w-32 shrink-0">
                  <ImInButton gameId={g.id} registered={g.myStatus === "registered"} open={g.registrationOpen} size="sm" />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
