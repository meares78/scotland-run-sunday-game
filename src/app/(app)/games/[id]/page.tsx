import Link from "next/link";
import { notFound } from "next/navigation";
import { gameTitle, getGame, getViewer } from "@/lib/data";
import { hasFeature } from "@/lib/club";
import { formatEastern, formatGameDate, fullName } from "@/lib/format";
import { GroupChoice, ImInButton, OrganizeButton } from "@/components/RegistrationButtons";
import { FieldStatus } from "@/components/FieldStatus";
import { Avatar } from "@/components/Avatar";
import { VenmoLink } from "@/components/VenmoLink";
import { PlayerRow, type BetOption } from "@/components/PlayerMenu";
import { FormatPicker } from "@/components/FormatPicker";
import { formatOptions, usualFormat } from "@/lib/formats";
import { PaidCheckbox } from "@/components/PaidCheckbox";
import { BringGuest, RemoveGuest } from "@/components/Guests";
import { getTeeNames } from "@/lib/data";

export const metadata = { title: "Who's playing" };

const STATE_LABEL: Record<string, string> = {
  registration_open: "Registration open", registration_closed: "Registration closed",
  groups_published: "Groups published", ready_to_play: "Ready to play", in_progress: "In progress",
  scoring_complete: "Scoring complete", pending_finalization: "Awaiting final review",
  finalized: "Final results", cancelled: "Cancelled",
};

export default async function WhosPlayingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ sort?: string }> }) {
  const { id } = await params;
  const bySignup = (await searchParams).sort === "signup";
  const [{ userId, isAdmin, supabase, club }, game] = await Promise.all([getViewer(), getGame(id)]);
  if (!game) notFound();
  const tees = await getTeeNames();
  const { data: marks } = await supabase.from("payment_marks").select("user_id").eq("game_id", id).not("entry_paid_at", "is", null);
  const entryPaid = new Set((marks ?? []).map((m) => m.user_id));
  const { data: myBets } = await supabase.from("bets").select("id, proposer_id, opponent_id, status")
    .eq("game_id", id).eq("format", "single").in("status", ["offered", "accepted"]).or(`proposer_id.eq.${userId},opponent_id.eq.${userId}`);
  const imIn = game.myStatus === "registered";
  // club feature switches (clubs.settings.features)
  const betsOn = hasFeature(club, "bets");
  const teamOn = betsOn && hasFeature(club, "team_bets");
  const vegasOn = betsOn && hasFeature(club, "vegas");
  const started = !["registration_open", "registration_closed", "groups_published"].includes(game.state);
  const guests = new Set(game.registered.filter((p) => p.is_guest).map((p) => p.id));
  const members = game.registered.filter((p) => !p.is_guest);
  const betFor = (golferId: string): BetOption => {
    if (guests.has(golferId)) return { kind: "unavailable", reason: "Guests play the main game only: no bets." };
    const existing = (myBets ?? []).find((b) => b.proposer_id === golferId || b.opponent_id === golferId);
    if (existing) return { kind: "existing", href: `/bets/${existing.id}`, label: existing.status === "accepted" ? "See your bet" : "See your bet offer" };
    if (!betsOn) return { kind: "unavailable", reason: "Bets aren't turned on for this club." };
    if (game.format !== "sunday_game") return { kind: "unavailable", reason: "Bets are for Sunday Game rounds for now." };
    if (!imIn) return { kind: "unavailable", reason: "Sign up for this game to bet other golfers." };
    if (started) return { kind: "unavailable", reason: "Bets close once the round starts." };
    return { kind: "bet", href: `/bets/new?game=${id}&opponent=${golferId}` };
  };
  const betsOpen = betsOn && game.format === "sunday_game" && imIn && !started && members.length >= 2;
  const teamOpen = betsOpen && members.length >= 4 && (teamOn || vegasOn);
  const teamHrefs = (golferId: string) => (teamOpen && teamOn && !guests.has(golferId)
    ? { partner: `/bets/new-team?game=${id}&partner=${golferId}`, against: `/bets/new-team?game=${id}&opponent=${golferId}` } : undefined);
  const canManage = isAdmin || game.organizer?.id === userId;
  const showBoard = game.groupsPublished || game.state === "finalized";
  return (
    <div className="space-y-4">
      <Link href="/games" className="text-sm font-semibold text-forest-700">← Upcoming</Link>
      <header>
        <p className="eyebrow">{gameTitle(game)} · Who&apos;s playing{game.isDemo ? " · 🧪 Test game" : ""}</p>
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

      {game.format === "day_format" && (
        <section className="card space-y-3 p-5">
          <p className="font-display text-xl text-forest-900">{game.seriesShort}&apos;s own game this week</p>
          <p className="text-sm text-slate">This week isn&apos;t scored in the app. You can still sign up. If the organizer picks one of the club&apos;s formats, groups, scoring and payouts all work here.</p>
          {canManage && <FormatPicker gameId={game.id} options={formatOptions(club)} current={null} usual={usualFormat(club, game.dayOfWeek)} chosen={game.formatChosen} short={game.seriesShort} />}
        </section>
      )}
      {game.format === "sunday_game" && (
        <section className="card space-y-2 p-4">
          <p className="text-sm"><span className="font-semibold text-forest-900">{game.formatName}</span>
            {game.formatKey !== usualFormat(club, game.dayOfWeek) && <span className="pill ml-2 bg-gold-500 text-forest-950">this week</span>}</p>
          <p className="text-xs text-slate">{game.formatSummary}</p>
          {game.holeSetup.length > 0 && <p className="text-xs text-slate">{game.holeSetup.map((h) => `${h.option}: ${h.choice}`).join(" · ")}</p>}
          {canManage && !game.groupsPublished && game.state !== "finalized" && (
            <FormatPicker gameId={game.id} options={formatOptions(club)} current={game.formatKey} usual={usualFormat(club, game.dayOfWeek)} chosen={game.formatChosen} short={game.seriesShort} compact />
          )}
        </section>
      )}

      <section className="card space-y-4 p-5">
        <FieldStatus count={game.registered.length} min={game.min_players} />
        <ImInButton gameId={game.id} registered={game.myStatus === "registered"} open={game.registrationOpen} />
        {imIn && (
          <p className={`rounded-xl px-3 py-2 text-sm font-semibold ${entryPaid.has(userId) ? "bg-forest-50 text-forest-800" : "bg-cream text-slate"}`}>
            {entryPaid.has(userId) ? "✓ Entry fee paid" : "Entry fee: not marked paid yet"}
          </p>
        )}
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
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h2 id="players" className="text-sm font-semibold uppercase tracking-wider text-slate">Registered golfers</h2>
          {entryPaid.size > 0 || canManage ? (
            <span className="text-xs font-semibold text-forest-700">
              <span className="mr-1 inline-block h-3 w-3 rounded-sm bg-forest-100 align-middle" /> Entry paid {[...entryPaid].filter((u) => game.registered.some((r) => r.id === u)).length}/{game.registered.length}
            </span>
          ) : null}
        </div>
        {canManage && game.registered.length > 0 && <p className="mb-2 text-xs text-slate">Organizer: tick the box when a golfer pays their entry fee. Everyone sees the shading; only you see the boxes.</p>}
        {betsOn && game.format === "sunday_game" && game.registered.length > 1 && (
          <p className="mb-2 text-xs text-slate">Press and hold a name (or right-click) to bet that golfer{teamOn ? ", or partner up for a 2v2" : ""}.</p>
        )}
        {betsOpen && (
          <>
          <div className={`mb-3 grid gap-2 ${["", "grid-cols-1", "grid-cols-2", "grid-cols-3"][1 + Number(teamOn) + Number(vegasOn)]}`}>
            <Link href={`/bets/new?game=${id}`} className="btn-outline px-2 text-sm">🤝 1v1</Link>
            {teamOn && (teamOpen ? <Link href={`/bets/new-team?game=${id}`} className="btn-outline px-2 text-sm">👥 2v2</Link>
              : <span className="btn-outline pointer-events-none px-2 text-sm opacity-50" aria-disabled="true">👥 2v2</span>)}
            {vegasOn && (teamOpen ? <Link href={`/bets/new-team?game=${id}&type=vegas`} className="btn-outline px-2 text-sm">🎲 Vegas</Link>
              : <span className="btn-outline pointer-events-none px-2 text-sm opacity-50" aria-disabled="true">🎲 Vegas</span>)}
          </div>
          {!teamOpen && (teamOn || vegasOn) && <p className="-mt-2 mb-3 text-xs text-slate">{teamOn && vegasOn ? "2v2 and Vegas need" : teamOn ? "2v2 needs" : "Vegas needs"} four golfers signed up.</p>}
          </>
        )}
        {game.registered.length === 0 ? (
          <p className="card p-4 text-slate">No one yet. Be the first.</p>
        ) : (
          <>
          <nav aria-label="Sort golfers" className="mb-2 flex items-center gap-2 text-xs">
            <span className="text-slate">Sort by</span>
            <Link href={`/games/${id}`} replace scroll={false} aria-current={!bySignup ? "true" : undefined}
              className={`pill min-h-8 px-3 ${!bySignup ? "bg-forest-700 text-white" : "bg-paper text-forest-900 ring-1 ring-line"}`}>Last name</Link>
            <Link href={`/games/${id}?sort=signup`} replace scroll={false} aria-current={bySignup ? "true" : undefined}
              className={`pill min-h-8 px-3 ${bySignup ? "bg-forest-700 text-white" : "bg-paper text-forest-900 ring-1 ring-line"}`}>Sign-up time</Link>
          </nav>
          <ol className="card divide-y divide-line">
            {(bySignup ? [...game.registered].sort((a, b) => a.registeredAt.localeCompare(b.registeredAt)) : game.registered).map((p, i) => (
              <PlayerRow key={p.id} name={fullName(p)} isMe={p.id === userId} bet={betFor(p.id)} team={teamHrefs(p.id)} betsHref={`/bets/golfer/${p.id}`} highlight={entryPaid.has(p.id)}>
                <span className="w-6 text-right text-sm text-slate">{i + 1}</span>
                <Avatar p={p} size={34} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{fullName(p)}{p.id === userId && <span className="ml-2 pill bg-forest-100 text-forest-800">You</span>}{p.is_guest && <span className="ml-2 pill bg-gold-100 text-gold-600">Guest</span>}</span>
                  <span className="block text-xs text-slate">Signed up {new Date(p.registeredAt).toLocaleString("en-US", { timeZone: club.timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
                  {p.is_guest ? <span className="block truncate text-xs text-slate">{p.groupNote}</span>
                    : p.ownGroup && <span className="block truncate text-xs text-slate">Own group{p.groupNote ? `: ${p.groupNote}` : ""}</span>}
                  {(entryPaid.has(p.id) || (canManage && p.venmo_handle)) && (
                    <span className="flex items-center gap-2 text-xs font-semibold text-forest-700">
                      {entryPaid.has(p.id) && "✓ Entry paid"}{canManage && <VenmoLink handle={p.venmo_handle} compact />}
                    </span>
                  )}
                </span>
                {!canManage && <VenmoLink handle={p.venmo_handle} />}
                {canManage && <PaidCheckbox gameId={id} golferId={p.id} name={fullName(p)} kind="entry" checked={entryPaid.has(p.id)} />}
                {p.is_guest && (canManage || (p.guest_of === userId && game.registrationOpen)) && game.state !== "finalized" && <RemoveGuest gameId={id} guestId={p.id} name={fullName(p)} />}
              </PlayerRow>
            ))}
          </ol>
          </>
        )}
        {((imIn && game.registrationOpen) || (canManage && game.state !== "finalized" && game.state !== "cancelled")) && (
          <BringGuest gameId={id} tees={tees} members={canManage ? members.map((m) => ({ id: m.id, name: fullName(m) })) : null} me={userId} />
        )}
      </section>
    </div>
  );
}
