import Link from "next/link";
import { notFound } from "next/navigation";
import { getViewer } from "@/lib/data";
import { isTeamBet, matchup, sideOf } from "@/lib/bets";
import { formatEastern, formatGameDate, fullName } from "@/lib/format";
import { RULES, marketInfo, STATUS_LABEL, getEvents, getMatch, getOffer, getSettings, otherName, pickName, refreshExchange } from "@/lib/exchange";
import { PlayCreditsNote, Rules } from "@/components/exchange/OfferCard";
import { AcceptPanel, CancelOfferButton } from "@/components/exchange/AcceptPanel";
import { fmtCredits, fmtOdds } from "@/engine/odds";

export const metadata = { title: "Exchange offer" };

export default async function OfferPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [{ userId }, settings] = await Promise.all([getViewer(), getSettings()]);
  if (!settings) notFound();
  if (settings.enabled) await refreshExchange();
  const o = await getOffer(id);
  if (!o) notFound();
  const [events, match] = await Promise.all([getEvents(id), getMatch(o.bet.id)]);
  const isCreator = o.creator.id === userId, isTaker = o.taker?.id === userId;
  const playing = sideOf(o.bet, userId) != null;
  const canTake = settings.enabled && o.status === "open" && !isCreator && !playing && match && !match.locked;
  const mine = pickName(o), theirs = otherName(o);
  const outcomeText = o.outcome === "push" ? "Tie (halved)" : o.outcome === "void" ? "No result yet" : o.outcome ? `${o.outcome === o.pick ? mine : theirs} won` : null;

  return (
    <div className="space-y-4">
      <Link href="/exchange?tab=open" className="text-sm font-semibold text-forest-700">← Exchange</Link>
      <header>
        <p className="eyebrow">Exchange offer · play credits</p>
        <h1 className="font-display text-2xl text-forest-900">{mine} to win the {marketInfo(o.bet, o.market).short} at {fmtOdds(o.odds)}</h1>
        <p className="text-sm text-slate">
          <Link href={`/exchange/match/${o.bet.id}`} className="underline">{matchup(o.bet)}</Link> · {formatGameDate(o.bet.gameDate)} · {o.bet.format === "vegas" ? "Vegas" : `${o.bet.kind === "net" ? "Net" : "Gross"} ${isTeamBet(o.bet) ? "2v2" : "1v1"}`}{o.bet.isDemo ? " · test game" : ""}
        </p>
        <p className="mt-1"><span className="pill bg-forest-50 text-forest-800">{STATUS_LABEL[o.status]}</span>{outcomeText && <span className="ml-2 text-sm font-semibold">{outcomeText}</span>}</p>
      </header>

      <section className="card overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-forest-50 text-left text-xs text-slate"><tr><th className="py-2 pl-4">Side</th><th>Backs</th><th>Risks</th><th className="pr-4">To win</th></tr></thead>
          <tbody>
            <tr className="border-t border-line"><td className="py-2.5 pl-4 font-semibold">{isCreator ? "You" : fullName(o.creator)}</td><td>{mine}</td><td>{fmtCredits(o.stake)}</td><td className="pr-4">{fmtCredits(o.takerRisk)}</td></tr>
            <tr className="border-t border-line"><td className="py-2.5 pl-4 font-semibold">{o.taker ? (isTaker ? "You" : fullName(o.taker)) : <span className="text-slate">Open: anyone</span>}</td><td>{theirs}</td><td>{fmtCredits(o.takerRisk)}</td><td className="pr-4">{fmtCredits(o.stake)}</td></tr>
          </tbody>
        </table>
        <p className="border-t border-line px-4 py-2 text-xs text-slate">Tie: voided, nobody gains or loses. {marketInfo(o.bet, o.market).definition}</p>
        {o.status === "settled" && (
          <p className="border-t border-line bg-cream px-4 py-3 text-sm font-semibold">
            {fullName(o.creator)} {o.creatorResult! > 0 ? "+" : ""}{fmtCredits(o.creatorResult!)} · {o.taker ? fullName(o.taker) : ""} {o.takerResult! > 0 ? "+" : ""}{fmtCredits(o.takerResult!)}
          </p>
        )}
      </section>
      <PlayCreditsNote />

      {canTake && <AcceptPanel offerId={o.id} odds={o.odds} stake={o.stake} takerRisk={o.takerRisk} creatorName={o.creator.first_name}
        creatorPick={mine} yourPick={theirs} marketLabel={marketInfo(o.bet, o.market).short} rules={RULES} />}
      {o.status === "open" && isCreator && <CancelOfferButton offerId={o.id} />}
      {o.status === "open" && playing && <p className="card p-4 text-sm text-slate">You&apos;re playing in this match, so you can&apos;t take this offer.</p>}
      {o.status === "open" && match?.locked && <p className="card p-4 text-sm text-slate">This match is closed to new activity.</p>}

      <section className="card space-y-2 p-4">
        <h2 className="font-semibold text-forest-900">Rules</h2>
        <Rules rules={RULES} />
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate">History</h2>
        <ol className="card divide-y divide-line text-sm">
          {events.map((e) => (
            <li key={e.id} className="px-4 py-2">
              <span className="font-semibold">{e.to_status ? STATUS_LABEL[e.to_status] : "Note"}</span> · {formatEastern(e.at, true)}
              {e.reason && <span className="block text-xs text-slate">{e.reason}{e.actor && !automatic(e) ? ` · ${e.actor.first_name} ${e.actor.last_name}` : automatic(e) ? " · automatic" : ""}</span>}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

/** Time- and state-driven changes happen when anyone opens the exchange; don't credit them to that person. */
function automatic(e: { to_status: string | null; reason: string | null }) {
  return e.to_status === "expired" || e.to_status === "locked" || /^The (underlying bet|game was cancelled)/.test(e.reason ?? "");
}
