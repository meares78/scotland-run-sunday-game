import Link from "next/link";
import { notFound } from "next/navigation";
import { getGame, getViewer } from "@/lib/data";
import { formatEastern, formatGameDate, fullName } from "@/lib/format";
import { GroupChoice, ImInButton, OrganizeButton } from "@/components/RegistrationButtons";
import { FieldStatus } from "@/components/FieldStatus";
import { Avatar } from "@/components/Avatar";
import { VenmoLink } from "@/components/VenmoLink";

export const metadata = { title: "Who's playing" };

const STATE_LABEL: Record<string, string> = {
  registration_open: "Registration open", registration_closed: "Registration closed",
  groups_published: "Groups published", ready_to_play: "Ready to play", in_progress: "In progress",
  scoring_complete: "Scoring complete", pending_finalization: "Awaiting final review",
  finalized: "Final results", cancelled: "Cancelled",
};

export default async function WhosPlayingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [{ userId, isAdmin }, game] = await Promise.all([getViewer(), getGame(id)]);
  if (!game) notFound();
  const canManage = isAdmin || game.organizer?.id === userId;
  const showBoard = game.groupsPublished || game.state === "finalized";
  return (
    <div className="space-y-4">
      <Link href="/games" className="text-sm font-semibold text-forest-700">← Upcoming</Link>
      <header>
        <p className="eyebrow">Who&apos;s playing{game.isDemo ? " · 🧪 Test game" : ""}</p>
        <h1 className="font-display text-3xl text-forest-900">{formatGameDate(game.game_date, "long")}</h1>
        <p className="text-sm text-slate">
          {STATE_LABEL[game.state]}
          {game.registrationOpen && ` · closes ${formatEastern(game.registration_closes_at, true)}`}
        </p>
      </header>

      {(canManage || showBoard) && (
        <div className="grid gap-2">
          {showBoard && (
            <Link href={`/games/${game.id}/results`} className="btn-primary w-full">
              {game.state === "finalized" ? "Final results" : "Groups & live leaderboard"}
            </Link>
          )}
          {canManage && <Link href={`/games/${game.id}/manage`} className="btn-outline w-full">Organizer tools</Link>}
        </div>
      )}

      <section className="card space-y-4 p-5">
        <FieldStatus count={game.registered.length} min={game.min_players} />
        <ImInButton gameId={game.id} registered={game.myStatus === "registered"} open={game.registrationOpen} />
        {game.myStatus === "registered" && !game.groupsPublished && (
          <GroupChoice key={`${game.myOwnGroup}${game.myGroupNote}`} gameId={game.id} ownGroup={game.myOwnGroup} note={game.myGroupNote} open={game.registrationOpen} />
        )}
        <div className="flex items-center justify-between rounded-xl bg-cream p-3 text-sm">
          <span className="text-slate">Organizer</span>
          <span className="flex items-center gap-2 font-semibold">{game.organizer ? fullName(game.organizer) : "Not yet"}{game.organizer && <VenmoLink handle={game.organizer.venmo_handle} compact />}</span>
        </div>
        {!game.organizer && <OrganizeButton gameId={game.id} />}
        <p className="text-sm text-slate">Groups: {game.groupsPublished ? "published" : "not created yet"} · Tee times: set by the organizer</p>
      </section>

      <section aria-labelledby="players">
        <h2 id="players" className="mb-2 text-sm font-semibold uppercase tracking-wider text-slate">Registered golfers</h2>
        {game.registered.length === 0 ? (
          <p className="card p-4 text-slate">No one yet. Be the first.</p>
        ) : (
          <ol className="card divide-y divide-line">
            {game.registered.map((p, i) => (
              <li key={p.id} className="flex min-h-14 items-center gap-3 px-4">
                <span className="w-6 text-right text-sm text-slate">{i + 1}</span>
                <Avatar p={p} size={34} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{fullName(p)}{p.id === userId && <span className="ml-2 pill bg-forest-100 text-forest-800">You</span>}</span>
                  {p.ownGroup && <span className="block truncate text-xs text-slate">Own group{p.groupNote ? `: ${p.groupNote}` : ""}</span>}
                </span>
                <VenmoLink handle={p.venmo_handle} />
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
