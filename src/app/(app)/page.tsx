import { getUnits, hasFeature, type ClubFeature } from "@/lib/club";
import Link from "next/link";
import type { ReactNode } from "react";
import { getLatestResults, getSeries, getUpcomingGames, getViewer, type GameSummary } from "@/lib/data";
import { formatEastern, formatGameDate, fullName, todayEastern } from "@/lib/format";
import { ImInButton, OrganizeButton } from "@/components/RegistrationButtons";
import { FieldStatus } from "@/components/FieldStatus";
import { DayPicker, HomeGameButton } from "@/components/Days";
import { FormatPicker } from "@/components/FormatPicker";
import { formatOptions, usualFormat, type FormatOption } from "@/lib/formats";
import { AlertPrompt } from "@/components/AlertPrompt";
import { getActiveGameIds, getCardsToSign, getDemoGame } from "@/lib/gameDay";
import { getBetsWaitingOnMe, getMyBetTotal } from "@/lib/bets";
import { mainSeries } from "@/lib/club";
import { homeDecision } from "@/apps/member-game/adaptive/home";
import { CARD_TASKS, REASON_TEXTS, clubClock } from "@/apps/member-game/adaptive/context";
import { explain } from "@/platform/adaptive/explain";
import { CardMenu, IntroNote } from "@/components/adaptive/CardMenu";
import { seenIntro } from "@/app/(app)/customize/actions";
import { layout } from "@/platform/adaptive/engine";
import { TripHome } from "@/components/TripHome";
import { FallbackReporter, HomeTracker } from "@/components/adaptive/HomeTracker";

export default async function HomePage({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const u = await getUnits();
  const { day } = await searchParams;
  const [{ profile, isAdmin, userId, club, supabase }, series, games, demo, active, toSign, offers, betTotal] = await Promise.all([
    getViewer(), getSeries(), getUpcomingGames(), getDemoGame(), getActiveGameIds(), getCardsToSign(), getBetsWaitingOnMe(), getMyBetTotal(),
  ]);
  // A golf trip: its rounds on set dates, not weekly game days.
  if (club.settings.trip) {
    return <TripHome tripName={club.settings.trip.name} firstName={profile.first_name} rounds={games} live={active.some((g) => !g.is_demo)}
      offers={offers.map((b) => ({ id: b.id, fromName: b.fromName, summary: `${b.summary} · ${formatGameDate(b.gameDate)}` }))}
      toSign={toSign} needsProfile={profile.handicap_index == null || !profile.first_name} isAdmin={isAdmin} seasonOn={hasFeature(club, "season")} />;
  }
  if (series.length === 0) return <NewClub clubName={club.name} isAdmin={isAdmin} firstName={profile.first_name} />;
  // the club's main day (clubs.settings.primary_series_id) unless the golfer picked another
  const main = mainSeries(club, series) ?? series[series.length - 1];
  const home = series.find((s) => s.id === profile.home_series_id) ?? main;
  const current = series.find((s) => s.short_name.toLowerCase() === day?.toLowerCase()) ?? home;
  const nextOf = (id: string) => games.find((g) => g.seriesId === id);
  const next = nextOf(current.id);
  const latest = await getLatestResults(current.id);
  const liveReal = active.filter((g) => !g.is_demo);
  const needsProfile = profile.handicap_index == null || !profile.first_name;

  // Adaptive homepage: personalized when switched on for this golfer; otherwise (or on any error) the standard one.
  const hd = await homeDecision({
    supabase, userId, clubId: club.id, timeZone: club.timeZone, isAdmin, profileIncomplete: needsProfile,
    betOffersWaiting: offers.length, cardsToSign: toSign.length, activeGames: active,
    testGame: demo ? { id: demo.id, mine: demo.mine } : null,
    nextGame: next ? { id: next.id, game_date: next.game_date, registrationOpen: next.registrationOpen, registration_closes_at: next.registration_closes_at, myStatus: next.myStatus } : null,
    registeredUpcoming: games.filter((g) => g.myStatus === "registered").length,
    clubFeature: (k) => hasFeature(club, k as ClubFeature),
  });

  // Each homepage block, by its registry key. The standard homepage uses them in today's order, unchanged.
  const blocks: Record<string, () => ReactNode> = {
    complete_profile: () => needsProfile && (
        <Link href="/profile" className="card flex items-center justify-between border-gold-500 bg-gold-100 p-4">
          <span className="font-semibold text-forest-950">Add your name and Handicap Index</span>
          <span aria-hidden className="text-xl text-gold-600">→</span>
        </Link>
      ),
    bet_offer: () => offers.map((b) => (
        <Link key={b.id} href={`/bets/${b.id}`} className="card flex items-center justify-between border-gold-500 bg-gold-100 p-4">
          <span>
            <span className="block font-display text-xl text-forest-950">{b.vegas ? `🎲 ${b.fromName} wants a Vegas bet` : b.team ? `👥 ${b.fromName} wants a 2v2 bet` : `🤝 ${b.fromName} wants a bet`}</span>
            {b.team && <span className="block text-sm font-semibold text-forest-900">{b.matchup}</span>}
            <span className="text-sm text-forest-900">{b.summary} · {formatGameDate(b.gameDate)}. Accept, decline or suggest different amounts.</span>
          </span>
          <span aria-hidden className="text-2xl text-gold-600">→</span>
        </Link>
      )),
    sign_card: () => toSign.map((c) => (
        <Link key={c.gameId} href={`/games/${c.gameId}/card`} className="card flex items-center justify-between border-gold-500 bg-gold-100 p-4">
          <span>
            <span className="block font-display text-xl text-forest-950">✍ Sign your scorecard</span>
            <span className="text-sm text-forest-900">{c.is_demo ? "Test game" : "Your card is in"}: check it and sign to see the leaderboard</span>
          </span>
          <span aria-hidden className="text-2xl text-gold-600">→</span>
        </Link>
      )),
    game_day_live: () => liveReal.length > 0 && (
        <Link href="/live" className="card flex items-center justify-between border-forest-700 bg-forest-800 p-4 text-white">
          <span><span className="block font-display text-xl">Game day is on</span><span className="text-sm text-forest-100">Groups, scoring and the live leaderboard</span></span>
          <span aria-hidden className="text-2xl text-gold-500">→</span>
        </Link>
      ),
    test_game: () => demo && (demo.mine || isAdmin) && (
        <Link href={isAdmin ? `/games/${demo.id}/manage` : `/live?game=${demo.id}`} className="card flex items-center justify-between border-dashed border-gold-500 p-4">
          <span>
            <span className="block font-semibold text-forest-950">🧪 Test game</span>
            <span className="text-sm text-slate">Practice groups and scoring. Doesn&apos;t count for money or history.</span>
          </span>
          <span aria-hidden className="text-xl text-gold-600">→</span>
        </Link>
      ),
    // the demo account is shared: alerts would reach whoever turned them on last
    alerts_prompt: () => !club.isDemo && <AlertPrompt />,
    next_game: () => (
      <>
      <DayPicker
        selected={current.id}
        days={series.map((s) => {
          const g = nextOf(s.id);
          return { id: s.id, short: s.short_name, nextDate: g ? formatGameDate(g.game_date).replace(/^\w+, /, "") : null, isHome: s.id === home.id };
        })}
      />

      {next ? (
        next.format === "sunday_game"
          ? <GameCard game={next} timeZone={club.timeZone} short={current.short_name} options={formatOptions(club)} usual={usualFormat(club, next.dayOfWeek)} canManage={isAdmin || next.organizer?.id === userId} />
          : <DayPlaceholder game={next} short={current.short_name} options={formatOptions(club)} usual={usualFormat(club, next.dayOfWeek)} canManage={isAdmin || next.organizer?.id === userId} />
      ) : (
        <p className="card p-5">No upcoming {current.short_name} games yet.</p>
      )}
      {latest && latest.id !== next?.id && (
        <Link href={`/games/${latest.id}/results`} className="card flex items-center justify-between gap-3 p-4">
          <span className="min-w-0">
            <span className="eyebrow block">Latest results</span>
            <span className="block font-semibold text-forest-900">🏆 {formatGameDate(latest.game_date, "long")}</span>
            {latest.winners.length > 0 && (
              <span className="block truncate text-sm text-slate">Low net: {latest.winners.join(" & ")}</span>
            )}
          </span>
          <span aria-hidden className="text-xl text-slate">→</span>
        </Link>
      )}
      <HomeGameButton seriesId={current.id} short={current.short_name} isHome={current.id === home.id} />
      </>
    ),
    my_upcoming: () => (
        <Link href="/games" className="card p-4">
          <p className="eyebrow">Upcoming</p>
          <p className="mt-1 font-semibold">{games.filter((g) => g.myStatus === "registered").length} games signed up</p>
        </Link>
      ),
    bets_tile: () => (
        <Link href={betTotal.count ? "/my-game#bets" : "/bets"} className="card p-4">
          <p className="eyebrow">Bets</p>
          <p className="mt-1 font-semibold">{betTotal.count ? `${u.signed(betTotal.cents)} all-time` : "Make a bet"}</p>
        </Link>
      ),
    // ---- shown only on the personalized homepage
    enter_scores: () => hd.personalized && hd.ctx.keeperGroup && (
        <Link href={`/games/${hd.ctx.keeperGroup.gameId}/score/${hd.ctx.keeperGroup.groupId}`} className="card flex items-center justify-between border-gold-500 bg-gold-100 p-4">
          <span>
            <span className="block font-display text-xl text-forest-950">✎ Enter scores</span>
            <span className="text-sm text-forest-900">You&apos;re keeping score for {hd.ctx.keeperGroup.name}</span>
          </span>
          <span aria-hidden className="text-2xl text-gold-600">→</span>
        </Link>
      ),
    organizer_duty: () => hd.personalized && hd.ctx.duty && (
        <Link href={`/games/${hd.ctx.duty.gameId}/manage`} className="card flex items-center justify-between border-gold-500 bg-gold-100 p-4">
          <span>
            <span className="block font-display text-xl text-forest-950">{hd.ctx.duty.job === "finalize" ? "🏁 Results are ready to finalize" : "📋 Groups to publish"}</span>
            <span className="text-sm text-forest-900">{hd.ctx.duty.job === "finalize" ? "Check the results and make them official" : "Today's field is set: make the groups and publish them"} · {formatGameDate(hd.ctx.duty.game_date)}</span>
          </span>
          <span aria-hidden className="text-2xl text-gold-600">→</span>
        </Link>
      ),
    my_tee_time: () => hd.personalized && hd.facts.myGroup && (
        <Link href={hd.facts.myGroup.game_date === todayEastern(club.timeZone) ? "/live" : `/games/${hd.facts.myGroup.gameId}`} className="card flex items-center justify-between gap-3 p-4">
          <span className="min-w-0">
            <span className="eyebrow block">Your group · {formatGameDate(hd.facts.myGroup.game_date)}</span>
            <span className="block font-semibold text-forest-900">⛳ {hd.facts.myGroup.name}{hd.facts.myGroup.teeTime ? ` · ${teeTime(hd.facts.myGroup.teeTime)}` : ""}</span>
            {hd.facts.myGroup.startHole !== 1 && <span className="block text-sm text-slate">Starting on hole {hd.facts.myGroup.startHole}</span>}
          </span>
          <span aria-hidden className="text-xl text-slate">→</span>
        </Link>
      ),
    manage_game: () => (
        <Link href="/organize" className="card flex items-center justify-between gap-3 p-4">
          <span><span className="block font-semibold text-forest-900">🗂 Manage games</span><span className="block text-sm text-slate">Fields, groups, scoring and results</span></span>
          <span aria-hidden className="text-xl text-slate">→</span>
        </Link>
      ),
    season_standings: () => (
        <Link href="/season" className="card p-4">
          <p className="eyebrow">Season</p>
          <p className="mt-1 font-semibold">Standings</p>
        </Link>
      ),
    my_stats: () => (
        <Link href="/my-game" className="card p-4">
          <p className="eyebrow">My Game</p>
          <p className="mt-1 font-semibold">Your rounds and stats</p>
        </Link>
      ),
  };

  if (!hd.personalized) {
    return (
      // data-entry: screens opened from a homepage card are recorded as reached from the homepage (analytics/entry.ts)
      <div className="space-y-4" data-entry="home_default">
        <p className="text-slate">Hi {profile.first_name || "there"}.</p>

        {blocks.complete_profile()}
        {blocks.bet_offer()}
        {blocks.sign_card()}
        {blocks.game_day_live()}
        {blocks.test_game()}
        {blocks.alerts_prompt()}
        {blocks.next_game()}

        <section className="grid grid-cols-2 gap-3">
          {blocks.my_upcoming()}
          {blocks.bets_tile()}
        </section>
        {hd.reason === "user_off" && (
          <Link href="/customize" className="block text-center text-sm text-slate underline">Personalized homepage is off · change</Link>
        )}
        {(hd.reason === "user_off" || hd.reason === "engine_error" || hd.reason === "timeout") && <FallbackReporter reason={hd.reason} />}
      </div>
    );
  }

  // Personalized: the decided order. Obligations first, then pins, then ranked by what's happening now.
  const d = hd.decision;
  const pinned = new Set(hd.prefs.pinned);
  const { minutes: nowMin } = clubClock(new Date(), club.timeZone);
  // A short line under a card that moved up because of timing, so the golfer sees why without asking.
  const timing = (key: string, reasons: string[]): string | null => {
    const r = reasons[0];
    if (key === "next_game" && r === "closing_soon" && next) return `⏰ Sign-ups close ${formatEastern(next.registration_closes_at, false, club.timeZone)}`;
    if (key === "my_tee_time" && r === "tee_time_soon" && hd.facts.myGroup?.teeTime) {
      const mins = Number(hd.facts.myGroup.teeTime.slice(0, 2)) * 60 + Number(hd.facts.myGroup.teeTime.slice(3, 5)) - nowMin;
      return mins > 0 ? `⏰ Tee time in ${mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} hr ${mins % 60 ? `${mins % 60} min` : ""}`.trim()}` : "⏰ It's your tee time";
    }
    if (key === "my_tee_time" && r === "playing_today") return "You're playing today";
    if (key === "season_standings" && r === "new_results") return "New results are in";
    if (key === "my_stats" && r === "your_round") return "Your latest round is in";
    return null;
  };
  const wrap = (it: (typeof d.items)[number]) => {
    const r = hd.registry.get(it.key);
    // the ⋯ menu: on cards a golfer can keep at top or hide (not on obligations, or on the next-game block with its day picker)
    const menu = r && it.band !== "mandatory" && it.key !== "next_game" && (r.pinnable || r.dismissible);
    const line = it.band === "mandatory" ? null : timing(it.key, it.reasons) ?? (pinned.has(it.key) ? "📌 Kept at top" : null);
    return (
      // grid: children are laid out as blocks (a tile link is inline otherwise and its card box breaks); gap-4 = the
      // homepage's usual spacing between pieces. empty:hidden: a block that decides not to render leaves no gap.
      <div key={it.key} data-pz={it.key} data-pz-pos={it.position} data-pz-task={CARD_TASKS[it.key]} data-entry="home_personalized"
        className={`relative grid gap-4 empty:hidden ${menu ? "[&>a]:pr-12" : ""}`}>
        {blocks[it.key]?.()}
        {line && <p className="-mt-3 px-1 text-xs font-semibold text-gold-600">{line}</p>}
        {menu && <CardMenu cardKey={it.key} pinned={pinned.has(it.key)} canPin={r.pinnable} canHide={r.dismissible} why={explain(it.reasons, REASON_TEXTS)} />}
      </div>
    );
  };
  return (
    <div className="space-y-4" data-entry="home_default">
      <p className="text-slate">Hi {profile.first_name || "there"}.</p>
      {!("_intro" in hd.prefs.dismissed) && <IntroNote onDismiss={seenIntro} />}
      {layout(d.items).map((g) => Array.isArray(g)
        ? <section key={g.map((x) => x.key).join("+")} className="grid grid-cols-2 gap-3">{g.map(wrap)}</section>
        : wrap(g))}
      <HomeTracker decisionId={d.decisionId} configVersion={d.configVersion} />
    </div>
  );
}

/** "10:30:00" -> "10:30 AM" (a tee time is a wall-clock time at the club; no time zone shifting). */
function teeTime(t: string): string {
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function GameCard({ game, timeZone, short, options, usual, canManage }: { game: GameSummary; timeZone: string; short: string; options: FormatOption[]; usual: string | null; canManage: boolean }) {
  // "today" and closing times are the club's, not Eastern: a golfer at a club elsewhere sees its own clock
  const isGameDay = game.game_date === todayEastern(timeZone);
  return (
    <section className="card overflow-hidden" aria-labelledby="next-game">
      <div className="bg-forest-800 px-5 py-4 text-white">
        <p className="eyebrow !text-gold-500">{isGameDay ? "Today" : `Next ${short} game`}</p>
        <h1 id="next-game" className="font-display text-3xl">{formatGameDate(game.game_date, "long")}</h1>
        <p className="mt-1 text-sm text-forest-100">
          {game.state === "finalized" ? "Final results are in" : game.registrationOpen ? `Sign-ups close ${formatEastern(game.registration_closes_at, false, timeZone)}` : "Registration closed"}
        </p>
        {game.formatName && (
          <p className={`mt-2 inline-block rounded-full px-3 py-1 text-xs font-bold ${game.formatKey !== usual ? "bg-gold-500 text-forest-950" : "bg-forest-900 text-forest-100"}`}>
            {game.formatName}{game.formatKey !== usual ? " this week" : ""} · {game.formatSummary}
          </p>
        )}
      </div>
      <div className="space-y-4 p-5">
        <div className="flex items-center gap-2">
          <span className={`pill ${game.myStatus === "registered" ? "bg-forest-100 text-forest-800" : "bg-line text-slate"}`}>
            {game.myStatus === "registered" ? "✓ You're playing" : "Not signed up"}
          </span>
        </div>
        <ImInButton gameId={game.id} registered={game.myStatus === "registered"} open={game.registrationOpen} />
        <FieldStatus count={game.registered.length} min={game.min_players} />
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-xl bg-cream p-3">
            <dt className="text-slate">Organizer</dt>
            <dd className="font-semibold">{game.organizer ? fullName(game.organizer) : "Not yet"}</dd>
          </div>
          <div className="rounded-xl bg-cream p-3">
            <dt className="text-slate">Groups</dt>
            <dd className="font-semibold">{game.groupsPublished ? "Published" : "Not yet"}</dd>
          </div>
        </dl>
        {!game.organizer && game.state !== "finalized" && <OrganizeButton gameId={game.id} />}
        {canManage && !game.groupsPublished && game.state !== "finalized" && (
          <FormatPicker gameId={game.id} options={options} current={game.formatKey} usual={usual} chosen={game.formatChosen} short={short} />
        )}
        {game.state === "finalized" && (
          <Link href={`/games/${game.id}/results`} className="btn-primary w-full">🏆 See results</Link>
        )}
        <Link href={`/games/${game.id}`} className="btn-quiet w-full border border-line">See who&apos;s playing</Link>
      </div>
    </section>
  );
}

function DayPlaceholder({ game, short, options, usual, canManage }: { game: GameSummary; short: string; options: FormatOption[]; usual: string | null; canManage: boolean }) {
  return (
    <section className="card overflow-hidden">
      <div className="bg-forest-800 px-5 py-4 text-white">
        <p className="eyebrow !text-gold-500">Next {short} game</p>
        <h1 className="font-display text-3xl">{formatGameDate(game.game_date, "long")}</h1>
      </div>
      <div className="space-y-4 p-5">
        <div className="rounded-xl bg-cream p-4 text-center">
          <p className="text-2xl" aria-hidden>⛳</p>
          <p className="font-display text-xl text-forest-900">{short}&apos;s own game this week</p>
          <p className="mt-1 text-sm text-slate">This week isn&apos;t scored in the app. If the organizer picks one of the club&apos;s formats, sign-ups, groups, scoring and payouts all work here.</p>
        </div>
        <div className="flex items-center justify-between rounded-xl bg-cream p-3 text-sm">
          <span className="text-slate">Organizer</span>
          <span className="font-semibold">{game.organizer ? fullName(game.organizer) : "Not yet"}</span>
        </div>
        {!game.organizer && <OrganizeButton gameId={game.id} />}
        {canManage && <FormatPicker gameId={game.id} options={options} current={null} usual={usual} chosen={game.formatChosen} short={short} />}
      </div>
    </section>
  );
}

/** A club with no game days yet: the admin's setup steps, or a note for golfers. */
function NewClub({ clubName, isAdmin, firstName }: { clubName: string; isAdmin: boolean; firstName: string }) {
  const steps = [
    { href: "/admin/courses", title: "Add your course", text: "The 18 holes (par, stroke index) and your tees (rating, slope)." },
    { href: "/admin/club", title: "Add formats and game days", text: "The games you play and which days you play them. Publishing schedules the games." },
    { href: "/admin", title: "Invite golfers", text: "Paste their emails. They join when they sign up." },
  ];
  return (
    <div className="space-y-4">
      <p className="text-slate">Hi {firstName || "there"}.</p>
      <section className="card space-y-2 p-5">
        <p className="eyebrow">Welcome</p>
        <h1 className="font-display text-2xl text-forest-900">{clubName} is almost ready</h1>
        <p className="text-sm text-slate">{isAdmin ? "Three steps and golfers can start signing up for games." : "Your club hasn't scheduled any games yet. Check back soon."}</p>
      </section>
      {isAdmin && steps.map((st, i) => (
        <Link key={st.href} href={st.href} className="card flex items-center justify-between gap-3 p-4">
          <span><span className="block font-semibold text-forest-900">{i + 1}. {st.title}</span><span className="block text-sm text-slate">{st.text}</span></span>
          <span aria-hidden className="text-xl text-slate">→</span>
        </Link>
      ))}
    </div>
  );
}
