import Link from "next/link";
import { notFound } from "next/navigation";
import { getViewer } from "@/lib/data";
import { isTeamBet, matchup, sideName, sideOf } from "@/lib/bets";
import { formatGameDate } from "@/lib/format";
import { RULES, getMatch, getSettings, marketInfo, marketsFor, refreshExchange } from "@/lib/exchange";
import { PlayCreditsNote } from "@/components/exchange/OfferCard";
import { OfferBuilder } from "@/components/exchange/OfferBuilder";

export const metadata = { title: "New exchange offer" };
const lockLabel = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };


export default async function NewExchangeOfferPage({ searchParams }: { searchParams: Promise<{ bet?: string }> }) {
  const { bet: betId } = await searchParams;
  const [{ userId }, settings] = await Promise.all([getViewer(), getSettings()]);
  if (!settings?.enabled || !betId) notFound();
  await refreshExchange();
  const m = await getMatch(betId);
  if (!m || m.bet.status !== "accepted") notFound();
  const back = <Link href={`/exchange/match/${betId}`} className="text-sm font-semibold text-forest-700">← Match</Link>;
  if (sideOf(m.bet, userId)) return <div className="space-y-3">{back}<p className="card p-5 text-slate">You&apos;re playing in this match, so you can&apos;t make offers on it.</p></div>;
  if (m.locked) return <div className="space-y-3">{back}<p className="card p-5 text-slate">This match is closed to offers: it has started, or its tee time or the {lockLabel(settings.lock_time)} cutoff has passed.</p></div>;
  const markets = marketsFor(m.bet, settings.markets).map((k) => ({ key: k, ...marketInfo(m.bet, k) }));
  if (!markets.length) return <div className="space-y-3">{back}<p className="card p-5 text-slate">No markets are open on this match right now.</p></div>;
  const label = `${matchup(m.bet)} · ${formatGameDate(m.bet.gameDate)} · ${m.bet.format === "vegas" ? "Vegas" : `${m.bet.kind === "net" ? "Net" : "Gross"} ${isTeamBet(m.bet) ? "2v2" : "1v1"}`}`;
  return (
    <div className="space-y-4">
      {back}
      <header>
        <p className="eyebrow">New exchange offer</p>
        <h1 className="font-display text-2xl text-forest-900">{matchup(m.bet)}</h1>
        <p className="text-sm text-slate">{label}</p>
      </header>
      <PlayCreditsNote />
      <OfferBuilder betId={betId} matchLabel={label} sides={{ a: sideName(m.bet, "a", false), b: sideName(m.bet, "b", false) }}
        markets={markets} rules={RULES} limits={{ maxStake: settings.max_stake, minOdds: settings.min_odds, maxOdds: settings.max_odds }} />
      <p className="text-xs text-slate">You set the odds. Nothing here is advice or official odds. Most you can have at risk at once: {settings.max_exposure} credits.</p>
    </div>
  );
}
