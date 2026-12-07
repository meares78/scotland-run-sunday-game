import Link from "next/link";
import { notFound } from "next/navigation";
import { getViewer } from "@/lib/data";
import { isTeamBet, sidePlayers, sideName, sideOf } from "@/lib/bets";
import { formatEastern, formatGameDate, fullName } from "@/lib/format";
import { MARKETS, RULES, getMatch, getOffersForBet, getSettings, refreshExchange, type Market } from "@/lib/exchange";
import { OfferList, PlayCreditsNote, Rules } from "@/components/exchange/OfferCard";

export const metadata = { title: "Exchange match" };

export default async function ExchangeMatchPage({ params }: { params: Promise<{ betId: string }> }) {
  const { betId } = await params;
  const [{ userId }, settings] = await Promise.all([getViewer(), getSettings()]);
  if (!settings?.enabled) notFound();
  await refreshExchange();
  const m = await getMatch(betId);
  if (!m || m.bet.status !== "accepted") notFound();
  const { bet, lockAt, locked } = m;
  const offers = await getOffersForBet(betId);
  const playing = sideOf(bet, userId) != null;
  const markets = (Object.keys(MARKETS) as Market[]).filter((k) => settings.markets[k]);
  const status = ["finalized"].includes(bet.gameState) ? "Final" : locked ? "Under way: closed to offers" : "Open to offers";

  return (
    <div className="space-y-4">
      <Link href="/exchange" className="text-sm font-semibold text-forest-700">← Exchange</Link>
      <header>
        <p className="eyebrow">{formatGameDate(bet.gameDate, "long")}{bet.isDemo ? " · Test game" : ""}</p>
        <h1 className="font-display text-3xl text-forest-900">{sideName(bet, "a", false)} vs {sideName(bet, "b", false)}</h1>
      </header>
      <section className="card space-y-1 p-4 text-sm">
        <p><b>{sidePlayers(bet, "a").map(fullName).join(" & ")}</b> vs <b>{sidePlayers(bet, "b").map(fullName).join(" & ")}</b></p>
        <p>{bet.kind === "net" ? "Net" : "Gross"} · {isTeamBet(bet) ? "2v2 better ball" : "1v1"} · Nassau match play</p>
        <p>Status: <b>{status}</b></p>
        <p>{locked ? "Offers closed" : <>Offers close <b>{lockAt ? formatEastern(lockAt, true) : "—"}</b></>} <span className="text-slate">(first score, their tee time or 7:00 AM, whichever is first)</span></p>
      </section>
      <PlayCreditsNote />
      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate">Markets</h2>
        <ul className="card divide-y divide-line">
          {markets.map((k) => <li key={k} className="px-4 py-3 text-sm"><b>{MARKETS[k].label}.</b> <span className="text-slate">{MARKETS[k].definition}</span></li>)}
        </ul>
      </section>
      {!locked && !playing && <Link href={`/exchange/new?bet=${bet.id}`} className="btn-primary w-full">Create exchange offer</Link>}
      {playing && <p className="card p-4 text-sm text-slate">You&apos;re playing in this match, so you can&apos;t make or take offers on it.</p>}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate">Offers on this match</h2>
        <OfferList offers={offers} me={userId} empty="No offers yet." />
      </section>
      <section className="card space-y-2 p-4">
        <h2 className="font-semibold text-forest-900">Rules</h2>
        <Rules rules={RULES} />
      </section>
      <Link href={`/bets/${bet.id}`} className="block text-center text-sm font-semibold text-forest-700">See the bet itself →</Link>
    </div>
  );
}
