import Link from "next/link";
import { getViewer } from "@/lib/data";
import { isTeamBet, matchup, sideOf } from "@/lib/bets";
import { formatEastern, formatGameDate } from "@/lib/format";
import {
  ACTIVE, CLOSED, MARKETS, STATUS_LABEL, getCreditTotal, getExchangeMatches, getHistory, getMyOffers, getAllOffers, getSettings,
  refreshExchange, type Market, type OfferStatus,
} from "@/lib/exchange";
import { OfferList, PlayCreditsNote } from "@/components/exchange/OfferCard";
import { fmtCredits } from "@/engine/odds";

export const metadata = { title: "Betting Exchange" };

const TABS = [
  { key: "matches", label: "Matches" }, { key: "open", label: "Open offers" }, { key: "mine", label: "My offers" }, { key: "history", label: "History" },
] as const;
type Tab = (typeof TABS)[number]["key"];

export default async function ExchangePage({ searchParams }: {
  searchParams: Promise<{ tab?: string; date?: string; format?: string; kind?: string; market?: string; golfer?: string; status?: string }>;
}) {
  const sp = await searchParams;
  const tab: Tab = (TABS.find((t) => t.key === sp.tab)?.key ?? "matches") as Tab;
  const [{ userId, isAdmin }, settings] = await Promise.all([getViewer(), getSettings()]);
  if (!settings?.enabled) {
    return (
      <div className="space-y-3">
        <Link href="/bets" className="text-sm font-semibold text-forest-700">← Bets</Link>
        <p className="card p-5 text-slate">The betting exchange isn&apos;t available right now.</p>
        {isAdmin && settings && <Link href="/admin/exchange" className="btn-outline w-full">Exchange settings (admin)</Link>}
      </div>
    );
  }
  await refreshExchange();
  const total = await getCreditTotal(userId);

  return (
    <div className="space-y-4">
      <Link href="/bets" className="text-sm font-semibold text-forest-700">← Bets</Link>
      <header className="flex items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Play credits</p>
          <h1 className="font-display text-3xl text-forest-900">Betting Exchange</h1>
        </div>
        <div className="text-right">
          <p className="text-xs text-slate">Your play-credit total</p>
          <p className="font-display text-xl text-forest-900">{total > 0 ? "+" : ""}{total.toLocaleString()}</p>
        </div>
      </header>
      <PlayCreditsNote />
      <nav aria-label="Exchange" className="grid grid-cols-4 gap-1 rounded-xl bg-line p-1">
        {TABS.map((t) => (
          <Link key={t.key} href={`/exchange?tab=${t.key}`} aria-current={tab === t.key ? "page" : undefined}
            className={`flex min-h-10 items-center justify-center rounded-lg text-center text-xs font-semibold leading-tight ${tab === t.key ? "bg-paper text-forest-900 shadow-sm" : "text-slate"}`}>{t.label}</Link>
        ))}
      </nav>
      {tab === "matches" && <Matches me={userId} />}
      {tab === "open" && <OpenOffers me={userId} sp={sp} markets={settings.markets} />}
      {tab === "mine" && <MyOffers me={userId} />}
      {tab === "history" && <History me={userId} />}
      {isAdmin && <Link href="/admin/exchange" className="block text-center text-sm font-semibold text-forest-700">Exchange settings (admin)</Link>}
    </div>
  );
}

async function Matches({ me }: { me: string }) {
  const matches = await getExchangeMatches();
  if (!matches.length) return <p className="card p-4 text-sm text-slate">No accepted bets coming up yet. Matches appear here once two golfers (or teams) accept a bet.</p>;
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate">Accepted Nassau bets coming up. Offers close when the match starts.</p>
      {matches.map(({ bet, lockAt, locked, openOffers }) => {
        const playing = sideOf(bet, me) != null;
        return (
          <section key={bet.id} className="card space-y-2 p-4">
            <Link href={`/exchange/match/${bet.id}`} className="block">
              <span className="block font-semibold text-forest-900">{matchup(bet)}</span>
              <span className="block text-sm text-slate">
                {formatGameDate(bet.gameDate)} · {bet.format === "vegas" ? "Vegas" : `${bet.kind === "net" ? "Net" : "Gross"} · ${isTeamBet(bet) ? "2v2 better ball" : "1v1"}`}{bet.isDemo ? " · test game" : ""}
              </span>
              <span className="block text-sm">
                {locked ? <span className="font-semibold text-slate">Closed: match under way</span> : <>Open until <b>{lockAt ? formatEastern(lockAt, true) : "—"}</b></>}
                {openOffers > 0 && <span className="text-slate"> · {openOffers} open offer{openOffers === 1 ? "" : "s"}</span>}
              </span>
            </Link>
            {!locked && !playing && <Link href={`/exchange/new?bet=${bet.id}`} className="btn-outline w-full text-sm">Create exchange offer</Link>}
            {playing && <p className="text-xs text-slate">You&apos;re playing in this match, so you can&apos;t take part in offers on it.</p>}
          </section>
        );
      })}
    </div>
  );
}

async function OpenOffers({ me, sp, markets }: { me: string; sp: Record<string, string | undefined>; markets: Record<Market | "vegas", boolean> }) {
  const statusFilter = (sp.status ?? "open") as OfferStatus | "all";
  let offers = statusFilter === "open" ? (await getAllOffers()).filter((o) => o.status === "open") : await getAllOffers();
  if (statusFilter !== "open" && statusFilter !== "all") offers = offers.filter((o) => o.status === statusFilter);
  const dates = [...new Set(offers.map((o) => o.bet.gameDate))].sort();
  if (sp.date) offers = offers.filter((o) => o.bet.gameDate === sp.date);
  if (sp.format) offers = offers.filter((o) => (sp.format === "team") === isTeamBet(o.bet));
  if (sp.kind) offers = offers.filter((o) => o.bet.kind === sp.kind);
  if (sp.market === "vegas") offers = offers.filter((o) => o.bet.format === "vegas");
  else if (sp.market) offers = offers.filter((o) => o.market === sp.market && o.bet.format !== "vegas");
  if (sp.golfer) {
    const g = sp.golfer.toLowerCase();
    offers = offers.filter((o) => matchup(o.bet).toLowerCase().includes(g) || [o.bet.proposer, o.bet.opponent, o.bet.proposerPartner, o.bet.opponentPartner]
      .some((p) => p && `${p.first_name} ${p.last_name}`.toLowerCase().includes(g)));
  }
  const sel = (name: string, value: string | undefined, opts: [string, string][], label: string) => (
    <label className="block">
      <span className="sr-only">{label}</span>
      <select name={name} defaultValue={value ?? ""} className="field min-h-10 py-1 text-sm" aria-label={label}>
        {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
  return (
    <div className="space-y-3">
      <form className="card grid grid-cols-2 gap-2 p-3" action="/exchange">
        <input type="hidden" name="tab" value="open" />
        {sel("date", sp.date, [["", "Any date"], ...dates.map((d) => [d, formatGameDate(d)] as [string, string])], "Match date")}
        {sel("format", sp.format, [["", "1v1 and 2v2"], ["single", "1v1 only"], ["team", "2v2 / Vegas only"]], "Individual or team")}
        {sel("kind", sp.kind, [["", "Gross and net"], ["gross", "Gross only (incl. Vegas)"], ["net", "Net only"]], "Gross or net")}
        {sel("market", sp.market, [["", "Any market"], ...(Object.keys(MARKETS) as Market[]).filter((m) => markets[m]).map((m) => [m, MARKETS[m].short] as [string, string]), ...(markets.vegas ? [["vegas", "Vegas winner"] as [string, string]] : [])], "Market")}
        {sel("status", sp.status, [["open", "Open"], ["all", "Any status"], ...(Object.keys(STATUS_LABEL) as OfferStatus[]).filter((s) => s !== "open").map((s) => [s, STATUS_LABEL[s]] as [string, string])], "Status")}
        <input name="golfer" defaultValue={sp.golfer ?? ""} placeholder="Golfer or team" className="field min-h-10 py-1 text-sm" aria-label="Golfer or team" />
        <button className="btn-outline col-span-2 min-h-10 text-sm">Filter</button>
      </form>
      <OfferList offers={offers} me={me} empty={statusFilter === "open" ? "No open offers right now. Make one from the Matches tab." : "No offers match these filters."} />
    </div>
  );
}

async function MyOffers({ me }: { me: string }) {
  const mine = await getMyOffers(me);
  const groups: [string, typeof mine, string][] = [
    ["Open", mine.filter((o) => o.status === "open" && o.creator.id === me), "Offers you've made that nobody has taken yet."],
    ["Accepted", mine.filter((o) => o.status === "accepted"), "Taken, before the match starts."],
    ["In progress", mine.filter((o) => ["locked", "pending_result", "under_review"].includes(o.status)), "The match is under way or waiting for a result."],
    ["Completed", mine.filter((o) => CLOSED.includes(o.status)), "Settled, cancelled, expired or voided."],
  ];
  const settled = mine.filter((o) => o.status === "settled");
  const net = settled.reduce((s, o) => s + ((o.creator.id === me ? o.creatorResult : o.takerResult) ?? 0), 0);
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate">{settled.length} settled · net {net > 0 ? "+" : ""}{fmtCredits(net)} · {mine.filter((o) => ACTIVE.includes(o.status)).length} active</p>
      {groups.map(([title, list, help]) => (
        <section key={title} className="space-y-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate">{title} <span className="font-normal normal-case tracking-normal">· {help}</span></h2>
          <OfferList offers={list} me={me} empty="None." />
        </section>
      ))}
    </div>
  );
}

async function History({ me }: { me: string }) {
  const offers = await getHistory();
  return (
    <div className="space-y-2">
      <p className="text-xs text-slate">Every completed offer: settled, cancelled, expired or voided.</p>
      <OfferList offers={offers} me={me} empty="Nothing here yet." />
    </div>
  );
}
