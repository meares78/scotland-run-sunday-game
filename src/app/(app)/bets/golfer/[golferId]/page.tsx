import Link from "next/link";
import { notFound } from "next/navigation";
import { getViewer } from "@/lib/data";
import { betTerms, getGolferBets, netFor, otherSide } from "@/lib/bets";
import { formatGameDate, fullName, money } from "@/lib/format";

export const metadata = { title: "Bets" };

export default async function GolferBetsPage({ params }: { params: Promise<{ golferId: string }> }) {
  const { golferId } = await params;
  const { supabase, userId } = await getViewer();
  const { data: golfer } = await supabase.from("profiles").select("id, first_name, last_name, email").eq("id", golferId).maybeSingle();
  if (!golfer) notFound();
  const me = golferId === userId;
  const bets = await getGolferBets(golferId);
  const real = bets.filter((b) => !b.isDemo);
  const settled = real.filter((b) => b.settled);
  const total = settled.reduce((s, b) => s + netFor(b, golferId), 0);
  const won = settled.filter((b) => netFor(b, golferId) > 0).length;
  const lost = settled.filter((b) => netFor(b, golferId) < 0).length;
  const halved = settled.length - won - lost;
  const open = bets.filter((b) => !b.settled && b.status === "accepted");
  const offers = bets.filter((b) => b.status === "offered");

  // by opponent
  const vs = new Map<string, { name: string; cents: number; n: number }>();
  for (const b of settled) {
    const o = otherSide(b, golferId);
    const v = vs.get(o.id) ?? { name: fullName(o), cents: 0, n: 0 };
    v.cents += netFor(b, golferId); v.n += 1;
    vs.set(o.id, v);
  }
  // by week
  const weeks = new Map<string, typeof settled>();
  for (const b of settled) weeks.set(b.gameDate, [...(weeks.get(b.gameDate) ?? []), b]);

  return (
    <div className="space-y-5">
      <Link href="/bets" className="text-sm font-semibold text-forest-700">← All bets</Link>
      <header>
        <p className="eyebrow">{me ? "My bets" : "Bets"}</p>
        <h1 className="font-display text-3xl text-forest-900">{fullName(golfer)}</h1>
      </header>

      <section className="grid grid-cols-2 gap-3">
        <div className="card p-4">
          <p className="eyebrow">Running total</p>
          <p className={`mt-1 font-display text-3xl ${total > 0 ? "text-forest-700" : total < 0 ? "text-birdie" : "text-forest-900"}`}>{money(total)}</p>
        </div>
        <div className="card p-4">
          <p className="eyebrow">Record</p>
          <p className="mt-1 font-display text-3xl text-forest-900">{won}–{lost}{halved ? `–${halved}` : ""}</p>
          <p className="text-xs text-slate">won–lost{halved ? "–square" : ""}</p>
        </div>
      </section>

      {offers.length > 0 && me && (
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-slate">Open offers</h2>
          <ul className="card divide-y divide-line">
            {offers.map((b) => (
              <li key={b.id}><Link href={`/bets/${b.id}`} className="flex min-h-12 items-center justify-between px-4 text-sm">
                <span>vs <b>{fullName(otherSide(b, golferId))}</b> · {formatGameDate(b.gameDate)}</span>
                <span className={b.awaitingId === golferId ? "font-bold text-gold-600" : "text-slate"}>{b.awaitingId === golferId ? "Answer →" : "Pending"}</span>
              </Link></li>
            ))}
          </ul>
        </section>
      )}

      {open.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-slate">Coming up</h2>
          <ul className="card divide-y divide-line">
            {open.map((b) => (
              <li key={b.id}><Link href={`/bets/${b.id}`} className="flex min-h-12 items-center justify-between gap-2 px-4 text-sm">
                <span className="min-w-0 truncate">vs <b>{fullName(otherSide(b, golferId))}</b> · {formatGameDate(b.gameDate)}{b.isDemo ? " · test" : ""}</span>
                <span className="shrink-0 text-slate">{betTerms(b)}</span>
              </Link></li>
            ))}
          </ul>
        </section>
      )}

      {vs.size > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-slate">Against each golfer</h2>
          <ul className="card divide-y divide-line">
            {[...vs.entries()].sort((a, b) => b[1].cents - a[1].cents).map(([id, v]) => (
              <li key={id} className="flex min-h-12 items-center justify-between px-4 text-sm">
                <span><b>{v.name}</b> <span className="text-slate">· {v.n} bet{v.n === 1 ? "" : "s"}</span></span>
                <span className={`font-bold ${v.cents > 0 ? "text-forest-700" : v.cents < 0 ? "text-birdie" : ""}`}>{money(v.cents)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-slate">History</h2>
        {weeks.size === 0 ? <p className="card p-4 text-sm text-slate">No settled bets yet. Results appear here after each game is made official.</p> : (
          <div className="space-y-3">
            {[...weeks.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([date, list]) => {
              const wk = list.reduce((s, b) => s + netFor(b, golferId), 0);
              return (
                <div key={date} className="card overflow-hidden">
                  <div className="flex items-center justify-between bg-forest-50 px-4 py-2 text-sm">
                    <span className="font-semibold">{formatGameDate(date, "long")}</span>
                    <span className="font-bold">{money(wk)}</span>
                  </div>
                  <ul className="divide-y divide-line">
                    {list.map((b) => (
                      <li key={b.id}><Link href={`/bets/${b.id}`} className="flex min-h-12 items-center justify-between gap-2 px-4 text-sm">
                        <span className="min-w-0 truncate">vs <b>{fullName(otherSide(b, golferId))}</b> <span className="text-slate">· {betTerms(b)}</span></span>
                        <span className={`shrink-0 font-semibold ${netFor(b, golferId) > 0 ? "text-forest-700" : netFor(b, golferId) < 0 ? "text-birdie" : ""}`}>{money(netFor(b, golferId))}</span>
                      </Link></li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        )}
      </section>
      {bets.some((b) => b.isDemo) && <p className="text-xs text-slate">Bets in test games are shown but never count toward totals.</p>}
    </div>
  );
}
