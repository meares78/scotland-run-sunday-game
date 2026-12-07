import Link from "next/link";
import { isTeamBet, matchup } from "@/lib/bets";
import { formatGameDate } from "@/lib/format";
import { STATUS_LABEL, marketInfo, otherName, pickName, type OfferView } from "@/lib/exchange";
import { fmtCredits, fmtOdds } from "@/engine/odds";

const tone = (s: OfferView["status"]) =>
  s === "open" ? "bg-gold-100 text-forest-950" : s === "settled" ? "bg-forest-100 text-forest-800"
  : ["accepted", "locked", "pending_result"].includes(s) ? "bg-forest-50 text-forest-800" : s === "under_review" ? "bg-bogey text-white" : "bg-line text-slate";

/** One exchange offer in a list. `me` shows the viewer's own side and result. */
export function OfferCard({ o, me }: { o: OfferView; me: string }) {
  const mine = o.creator.id === me ? "creator" : o.taker?.id === me ? "taker" : null;
  const result = mine === "creator" ? o.creatorResult : mine === "taker" ? o.takerResult : null;
  return (
    <Link href={`/exchange/offer/${o.id}`} className="block space-y-1 px-4 py-3">
      <span className="flex items-start justify-between gap-2">
        <span className="font-semibold text-forest-900">{pickName(o)} to win · {marketInfo(o.bet, o.market).short} <span className="text-forest-700">{fmtOdds(o.odds)}</span></span>
        <span className={`pill shrink-0 text-xs ${tone(o.status)}`}>{STATUS_LABEL[o.status]}</span>
      </span>
      <span className="block truncate text-sm text-slate">
        {matchup(o.bet)} · {formatGameDate(o.bet.gameDate)} · {o.bet.format === "vegas" ? "Vegas" : `${o.bet.kind === "net" ? "Net" : "Gross"} ${isTeamBet(o.bet) ? "2v2" : "1v1"}`}{o.bet.isDemo ? " · test game" : ""}
      </span>
      <span className="block text-sm">
        {mine === "taker"
          ? <>You took <b>{otherName(o)}</b>: risk {fmtCredits(o.takerRisk)} to win {fmtCredits(o.stake)}</>
          : <><b>{mine === "creator" ? "You" : o.creator.first_name}</b> risk{mine === "creator" ? "" : "s"} {fmtCredits(o.stake)} to win {fmtCredits(o.takerRisk)}{o.taker && mine !== "creator" ? ` · taken by ${o.taker.first_name}` : o.taker ? ` · taken by ${o.taker.first_name}` : ""}</>}
      </span>
      {mine && result != null && o.status === "settled" && (
        <span className={`block text-sm font-semibold ${result > 0 ? "text-forest-700" : "text-slate"}`}>Your result: {result > 0 ? "+" : ""}{fmtCredits(result)}</span>
      )}
    </Link>
  );
}

export function OfferList({ offers, me, empty }: { offers: OfferView[]; me: string; empty: string }) {
  if (!offers.length) return <p className="card p-4 text-sm text-slate">{empty}</p>;
  return <div className="card divide-y divide-line">{offers.map((o) => <OfferCard key={o.id} o={o} me={me} />)}</div>;
}

export function PlayCreditsNote() {
  return (
    <p className="rounded-xl bg-cream px-3 py-2 text-xs text-slate">
      🎟️ <b>Play credits only.</b> Credits are pretend: they can&apos;t be bought, cashed out or transferred and are worth nothing. No money changes hands here.
    </p>
  );
}

export function Rules({ rules }: { rules: string[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm text-slate">
      {rules.map((r) => <li key={r}>{r}</li>)}
    </ul>
  );
}
