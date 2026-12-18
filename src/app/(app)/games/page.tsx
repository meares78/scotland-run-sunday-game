import Link from "next/link";
import { gameTitle, getSeries, getUpcomingGames, getViewer } from "@/lib/data";
import { formatEastern, formatGameDate, fullName, todayEastern } from "@/lib/format";
import { ImInButton } from "@/components/RegistrationButtons";

export const metadata = { title: "Upcoming games" };

export default async function GamesPage({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const { day } = await searchParams;
  const [series, { club }] = await Promise.all([getSeries(), getViewer()]);
  const current = series.find((s) => s.short_name.toLowerCase() === day?.toLowerCase());
  const games = await getUpcomingGames(current?.id);
  const [y, m, d] = todayEastern().split("-").map(Number);
  const cutoff = new Date(Date.UTC(y, m - 1, d + 20)).toISOString().slice(0, 10);
  // A trip's rounds are all worth seeing, however far off.
  const shown = current || club.settings.trip ? games : games.filter((g) => g.game_date <= cutoff);
  const chip = (href: string, label: string, on: boolean) => (
    <Link key={label} href={href} aria-current={on ? "page" : undefined}
      className={`pill whitespace-nowrap px-3 py-2 text-sm ${on ? "bg-forest-800 text-white" : "bg-line text-slate"}`}>{label}</Link>
  );
  return (
    <div className="space-y-3">
      <h1 className="font-display text-2xl text-forest-900">Upcoming games</h1>
      <nav aria-label="Filter by day" className="flex gap-2 overflow-x-auto">
        {chip("/games", "All days", !current)}
        {series.map((s) => chip(`/games?day=${s.short_name.toLowerCase()}`, s.short_name, current?.id === s.id))}
      </nav>
      <p className="text-sm text-slate">{current ? `The next 8 ${current.short_name}s.` : "The next three weeks."} Sign up for as many as you like. Each game has its own list.</p>
      <ul className="space-y-3">
        {shown.map((g) => {
          const met = g.registered.length >= g.min_players;
          const own = g.format === "day_format";
          return (
            <li key={g.id} className="card p-4">
              <div className="flex items-start justify-between gap-3">
                <Link href={`/games/${g.id}`} className="min-w-0">
                  <p className="eyebrow">{gameTitle(g)}{!g.label && g.format === "sunday_game" && g.seriesShort !== "Sunday" ? " · Sunday rules" : ""}</p>
                  <p className="font-display text-xl text-forest-900">{formatGameDate(g.game_date)}</p>
                  {own ? (
                    <p className="text-sm text-slate">{g.seriesShort} format coming soon · {g.registered.length} signed up</p>
                  ) : (
                    <p className="text-sm text-slate">
                      {g.registered.length} playing {met ? "· ✓ official" : `· need ${g.min_players - g.registered.length} more`}
                    </p>
                  )}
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
