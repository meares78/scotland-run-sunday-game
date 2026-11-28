import Link from "next/link";
import { getUpcomingGames, getViewer } from "@/lib/data";
import { getDemoGame } from "@/lib/gameDay";
import { formatGameDate, fullName } from "@/lib/format";
import { ActionButton } from "@/components/ActionButton";
import { resetTestGame } from "../gameActions";

export const metadata = { title: "Organizer dashboard" };

export default async function OrganizePage() {
  const [{ userId, isAdmin }, games, demo] = await Promise.all([getViewer(), getUpcomingGames(), getDemoGame()]);
  const mine = games.filter((g) => isAdmin || g.organizer?.id === userId);
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-forest-900">Organizer dashboard</h1>
      {mine.length === 0 ? (
        <p className="card p-5 text-slate">You aren&apos;t organizing any upcoming Sundays. Volunteer from a game&apos;s Who&apos;s Playing page.</p>
      ) : (
        <ul className="space-y-2">
          {mine.map((g) => (
            <li key={g.id}>
              <Link href={`/games/${g.id}/manage`} className="card flex items-center justify-between gap-3 p-4">
                <span>
                  <span className="block font-semibold">{formatGameDate(g.game_date)}</span>
                  <span className="text-sm text-slate">{g.registered.length} signed up · organizer {g.organizer ? fullName(g.organizer) : "needed"}</span>
                </span>
                <span aria-hidden className="text-slate">›</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {isAdmin && (
        <section className="card space-y-3 border-dashed p-5">
          <h2 className="font-semibold text-forest-900">🧪 Test game</h2>
          <p className="text-sm text-slate">A practice copy of the next real Sunday&apos;s sign-ups for trying groups, scoring and payouts. It never shows in real lists, history or money.</p>
          {demo && <Link href={`/games/${demo.id}/manage`} className="btn-primary w-full">Open test game ({formatGameDate(demo.game_date)})</Link>}
          <ActionButton action={resetTestGame} label={demo ? "Start a fresh test game" : "Create a test game"} className="btn-outline w-full"
            confirm={demo ? "Delete the current test game and start a fresh one?" : undefined} confirmLabel="Start fresh" pendingLabel="Setting up…" />
        </section>
      )}
    </div>
  );
}
