import { getUnits } from "@/lib/club";
import Link from "next/link";
import { getViewer } from "@/lib/data";
import { exchangeOn } from "@/lib/exchange";
import { getStandingBets, betPlayers, betTerms, getAllBets, getGolferBets, matchup, moneyMoved, netFor, sideName, waitingOn, type BetView } from "@/lib/bets";
import { formatGameDate, fullName } from "@/lib/format";
import { StopRecurring } from "@/components/StopRecurring";
import { hasFeature } from "@/lib/club";
import { getUpcomingGames } from "@/lib/data";
import { OutsideRound, type OutsideDay } from "./OutsideRound";

export const metadata = { title: "Bets" };

export default async function BetsPage({ searchParams }: { searchParams: Promise<{ game?: string }> }) {
  const u = await getUnits();
  const { game } = await searchParams;
  const { userId } = await getViewer();
  const [all, mine, weekly] = await Promise.all([getAllBets(), getGolferBets(userId), getStandingBets(userId)]);
  if (game) return <GameBets gameId={game} bets={all.filter((b) => b.gameId === game)} me={userId} />;
  const [exchange, outside] = await Promise.all([exchangeOn(), outsideDays()]);
  const waiting = mine.filter((b) => waitingOn(b, userId));
  const sent = mine.filter((b) => b.status === "offered" && !waitingOn(b, userId));
  const upcoming = all.filter((b) => !b.settled && b.gameState !== "cancelled");
  const settled = all.filter((b) => b.settled);

  // standings: everyone's running total from settled bets (test games excluded)
  const totals = new Map<string, { name: string; cents: number; bets: number }>();
  for (const b of settled.filter((x) => !x.isDemo)) {
    for (const p of betPlayers(b)) {
      const t = totals.get(p.id) ?? { name: fullName(p), cents: 0, bets: 0 };
      t.cents += netFor(b, p.id); t.bets += 1;
      totals.set(p.id, t);
    }
  }
  const standings = [...totals.entries()].sort((a, b) => b[1].cents - a[1].cents);

  return (
    <div className="space-y-5">
      <header className="flex items-end justify-between gap-2">
        <div>
          <p className="eyebrow">Side bets</p>
          <h1 className="font-display text-3xl text-forest-900">Bets</h1>
        </div>
        <Link href="/my-game#bets" className="btn-outline min-h-11 px-4 text-sm">My bets</Link>
      </header>
      {exchange && (
        <Link href="/exchange" className="card flex items-center justify-between gap-3 p-4">
          <span>
            <span className="block font-semibold text-forest-900">📈 Betting Exchange</span>
            <span className="block text-sm text-slate">Back a golfer or team in accepted matches, with play credits. No money.</span>
          </span>
          <span aria-hidden className="text-xl text-slate">→</span>
        </Link>
      )}
      {outside && <OutsideRound days={outside.days} hasIndex={outside.hasIndex} />}
      <p className="rounded-xl bg-cream p-3 text-sm text-slate">
        To bet someone, open a game&apos;s <b>Who&apos;s playing</b> list, then press and hold their name (right-click on a computer) and pick <b>Bet this player</b> (1v1) or <b>Partner up</b> (2v2 better ball).
      </p>

      {waiting.length > 0 && <BetList title="Waiting on you" bets={waiting} me={userId} highlight />}
      {sent.length > 0 && <BetList title="Your offers" bets={sent} me={userId} />}
      {weekly.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-slate">Your weekly bets</h2>
          <ul className="card divide-y divide-line">
            {weekly.map((w) => (
              <li key={w.id} className="space-y-1 px-4 py-3 text-sm">
                <span className="flex items-center justify-between gap-2">
                  <span>🔁 vs <b>{fullName(w.other)}</b></span>
                  <StopRecurring standingId={w.id} otherFirst={w.other.first_name} compact />
                </span>
                <span className="block text-slate">{w.pressCents != null ? `${betTerms({ ...w, format: "single" }, u)} · on every week you're both signed up` : <>{w.kind === "net" ? "Net" : "Gross"} {[w.frontCents, w.backCents, w.overallCents].map((c) => u.short(c)).join("/")}{w.birdieCents ? ` · birdies ${u.short(w.birdieCents)}` : ""} · on every week you&apos;re both signed up</>}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <BetList title="This week" bets={upcoming} me={userId} empty="No bets on yet for the coming games." />

      {standings.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-slate">Running totals</h2>
          <ol className="card divide-y divide-line">
            {standings.map(([id, t]) => (
              <li key={id}>
                <Link href={id === userId ? "/my-game#bets" : `/bets/golfer/${id}`} className={`flex min-h-12 items-center justify-between px-4 ${id === userId ? "bg-gold-100" : ""}`}>
                  <span className="font-semibold">{t.name} <span className="text-xs font-normal text-slate">· {t.bets} bet{t.bets === 1 ? "" : "s"}</span></span>
                  <span className={`font-bold ${t.cents > 0 ? "text-forest-700" : t.cents < 0 ? "text-birdie" : ""}`}>{u.signed(t.cents)}</span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      )}

      <BetList title="Results" bets={settled.slice(0, 40)} me={userId} empty="Settled bets show here once a game's results are official." />
    </div>
  );
}

async function BetList({ title, bets, me, empty, highlight }: { title: string; bets: BetView[]; me: string; empty?: string; highlight?: boolean }) {
  const u = await getUnits();
  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-slate">{title}</h2>
      {bets.length === 0 ? <p className="card p-4 text-sm text-slate">{empty}</p> : (
        <ul className="card divide-y divide-line">
          {bets.map((b) => {
            const r = b.result;
            const winSide = r ? (r.totalCents > 0 ? "a" : r.totalCents < 0 ? "b" : null) : null;
            return (
              <li key={b.id}>
                <Link href={`/bets/${b.id}`} className={`flex min-h-14 items-center justify-between gap-3 px-4 py-2 ${highlight ? "bg-gold-100" : ""}`}>
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{matchup(b)}</span>
                    <span className="block truncate text-xs text-slate">{formatGameDate(b.gameDate)}{b.isDemo ? " · test" : ""} · {betTerms(b, u)}</span>
                  </span>
                  <span className="shrink-0 text-right text-sm">
                    {r ? (winSide ? <><b>{sideName(b, winSide, false)}</b> +${Math.abs(r.totalCents) / 100}{b.format !== "single" ? " each" : ""}</> : "Square")
                      : b.status === "offered" ? (waitingOn(b, me) ? <b className="text-gold-600">Answer →</b> : "Pending") : "On"}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Every bet in one game, e.g. from the results page. */
async function GameBets({ gameId, bets, me }: { gameId: string; bets: BetView[]; me: string }) {
  const u = await getUnits();
  const date = bets[0]?.gameDate;
  const settled = bets.filter((b) => b.settled);
  const moved = settled.reduce((s, b) => s + moneyMoved(b), 0);
  return (
    <div className="space-y-4">
      <div className="flex justify-between text-sm font-semibold">
        <Link href={`/games/${gameId}/results`} className="text-forest-700">← Results</Link>
        <Link href="/bets" className="text-forest-700">All bets →</Link>
      </div>
      <header>
        <p className="eyebrow">Bets{bets[0]?.isDemo ? " · Test game" : ""}</p>
        <h1 className="font-display text-3xl text-forest-900">{date ? formatGameDate(date, "long") : "This game"}</h1>
        {bets.length > 0 && (
          <p className="text-sm text-slate">
            {bets.length} bet{bets.length === 1 ? "" : "s"}{settled.length ? ` · ${u.amount(moved)} ${u.credits ? "won and lost" : "changing hands"}` : ""}
          </p>
        )}
      </header>
      <BetList title={settled.length === bets.length && bets.length ? "Results" : "Bets"} bets={bets} me={me} empty="No bets were made for this game." />
    </div>
  );
}

/** The next two game days, for saying you're playing outside the game. Null when the club has it off. */
async function outsideDays(): Promise<{ days: OutsideDay[]; hasIndex: boolean } | null> {
  const { supabase, userId, club } = await getViewer();
  if (!hasFeature(club, "bets") || !hasFeature(club, "side_rounds")) return null;
  const games = (await getUpcomingGames()).filter((g) => g.format === "sunday_game" && g.state !== "finalized").slice(0, 2);
  if (!games.length) return null;
  const ids = games.map((g) => g.id);
  const [gv, mine, me] = await Promise.all([
    supabase.from("games").select("id, course_version_id").in("id", ids),
    supabase.from("side_rounds").select("game_id, tee_set_id, playing_handicap, side_hole_scores ( hole_number )").eq("user_id", userId).eq("status", "playing").in("game_id", ids),
    supabase.from("profiles").select("handicap_index, preferred_tee_name").eq("id", userId).single(),
  ]);
  const cvs = [...new Set((gv.data ?? []).map((g) => g.course_version_id))];
  const { data: tees } = await supabase.from("tee_sets").select("id, name, gender, course_version_id, sort_order").in("course_version_id", cvs).order("sort_order");
  const days: OutsideDay[] = games.map((g) => {
    const cv = gv.data?.find((x) => x.id === g.id)?.course_version_id;
    const t = (tees ?? []).filter((x) => x.course_version_id === cv).map((x) => ({ id: x.id, label: x.gender === "F" ? `${x.name} (W)` : x.name, name: x.name }));
    const m = (mine.data ?? []).find((x) => x.game_id === g.id);
    return {
      gameId: g.id, dateLabel: formatGameDate(g.game_date, "long"),
      tees: t.map(({ id, label }) => ({ id, label })),
      defaultTeeId: t.find((x) => x.name === me.data?.preferred_tee_name)?.id ?? t.find((x) => x.name === "White")?.id ?? t[0]?.id ?? null,
      mine: m ? { teeId: m.tee_set_id, playingHandicap: m.playing_handicap, started: (m.side_hole_scores ?? []).length > 0 } : null,
      inGame: g.myStatus === "registered",
      closed: g.state === "cancelled",
    };
  });
  return { days, hasIndex: me.data?.handicap_index != null };
}
