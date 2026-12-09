import { getUnits } from "@/lib/club";
import Link from "next/link";
import { getViewer } from "@/lib/data";
import { getSeason, getSeasonYears } from "@/lib/season";
import { hasFeature, seasonRankBy } from "@/lib/club";
import { notFound } from "next/navigation";
import { formatGameDate } from "@/lib/format";

export const metadata = { title: "Season Leaderboard" };

const toPar = (n: number | null) => (n == null ? "–" : n === 0 ? "E" : n > 0 ? `+${n}` : `${n}`);

export default async function SeasonPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const u = await getUnits();
  const { year: y } = await searchParams;
  const { club } = await getViewer();
  if (!hasFeature(club, "season")) notFound();
  const [{ userId }, years] = await Promise.all([getViewer(), getSeasonYears()]);
  const year = years.includes(Number(y)) ? Number(y) : years[0];
  const { rows, games, paidOut } = await getSeason(year);
  const rankLabel = seasonRankBy(club) === "net" ? "net after entry fees" : "total winnings";

  return (
    <div className="space-y-4">
      <Link href="/more" className="text-sm font-semibold text-forest-700">← More</Link>
      <header className="flex items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Season {year}</p>
          <h1 className="font-display text-3xl text-forest-900">Leaderboard</h1>
        </div>
        {years.length > 1 && (
          <nav aria-label="Season" className="flex gap-1">
            {years.map((yy) => (
              <Link key={yy} href={`/season?year=${yy}`} aria-current={yy === year ? "page" : undefined}
                className={`pill px-3 py-1.5 text-sm ${yy === year ? "bg-forest-800 text-white" : "bg-line text-slate"}`}>{yy}</Link>
            ))}
          </nav>
        )}
      </header>

      <section className="grid grid-cols-3 gap-2 text-center">
        <div className="card p-3"><p className="font-display text-2xl text-forest-900">{games.length}</p><p className="text-xs text-slate">Games</p></div>
        <div className="card p-3"><p className="font-display text-2xl text-forest-900">{rows.length}</p><p className="text-xs text-slate">Golfers</p></div>
        <div className="card p-3"><p className="font-display text-2xl text-forest-900">{u.amount(paidOut)}</p><p className="text-xs text-slate">{u.credits ? "Won" : "Paid out"}</p></div>
      </section>

      {rows.length === 0 ? (
        <p className="card p-5 text-slate">No official results yet in {year}. The leaderboard fills in as each game&apos;s results are made official.</p>
      ) : (
        <section className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-forest-50 text-left text-xs text-slate">
              <tr>
                <th className="py-2 pl-3 font-semibold">#</th>
                <th className="font-semibold">Golfer</th>
                <th className="text-center font-semibold">Rds</th>
                <th className="text-right font-semibold">Won</th>
                <th className="pr-3 text-right font-semibold">Net</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={`border-t border-line ${r.id === userId ? "bg-gold-100" : ""}`}>
                  <td className="py-2.5 pl-3 align-top font-semibold">{r.tied ? "T" : ""}{r.rank}</td>
                  <td className="py-2.5 pr-2">
                    <span className="block font-semibold leading-tight">{r.name}</span>
                    <span className="block text-xs text-slate">
                      {[r.wins && `${r.wins} win${r.wins === 1 ? "" : "s"}`, r.top3 && `${r.top3} top-3`, r.skins && `${r.skins} skin${r.skins === 1 ? "" : "s"}`,
                        r.twos && `${r.twos} two${r.twos === 1 ? "" : "s"}`, r.avgNetToPar != null && `avg ${toPar(r.avgNetToPar)}`].filter(Boolean).join(" · ") || "—"}
                    </span>
                  </td>
                  <td className="py-2.5 text-center align-top">{r.rounds}</td>
                  <td className="py-2.5 text-right align-top font-semibold">{u.amount(r.winningsCents)}</td>
                  <td className={`py-2.5 pr-3 text-right align-top text-xs ${r.netCents > 0 ? "font-semibold text-forest-700" : "text-slate"}`}>{u.signed(r.netCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-line px-3 py-2 text-xs text-slate">
            Ranked by {rankLabel} from official results (test games don&apos;t count). Won = low net, skins and twos.
            Net = after entry fees. Avg = average net score to par. Side bets aren&apos;t included.
          </p>
        </section>
      )}

      {games.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate">Games this season</h2>
          <ul className="card divide-y divide-line">
            {[...games].reverse().map((g) => (
              <li key={g.id}><Link href={`/games/${g.id}/results`} className="flex min-h-12 items-center justify-between px-4 text-sm font-semibold">{formatGameDate(g.game_date, "long")}<span aria-hidden className="text-slate">›</span></Link></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
