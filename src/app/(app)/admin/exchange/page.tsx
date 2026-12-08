import Link from "next/link";
import { notFound } from "next/navigation";
import { getViewer } from "@/lib/data";
import { matchup } from "@/lib/bets";
import { formatEastern, formatGameDate } from "@/lib/format";
import { MARKETS, STATUS_LABEL, getAllOffers, getSettings, marketInfo, refreshExchange, type Market, type OfferStatus } from "@/lib/exchange";
import { OfferCard } from "@/components/exchange/OfferCard";
import { ExchangeSettingsForm, OfferAdminActions, RecordResultsButton } from "@/components/exchange/AdminControls";

export const metadata = { title: "Exchange controls" };

export default async function ExchangeAdminPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status } = await searchParams;
  const { supabase, isAdmin, userId, club } = await getViewer();
  if (!isAdmin) notFound();
  const settings = await getSettings();
  if (!settings) {
    return <div className="space-y-3"><Link href="/admin" className="text-sm font-semibold text-forest-700">← Admin</Link>
      <p className="card p-5 text-slate">The exchange isn&apos;t installed on this site.</p></div>;
  }
  if (settings.enabled) await refreshExchange();
  const [offers, { data: events }, { data: games }, { data: results }] = await Promise.all([
    getAllOffers(),
    supabase.from("exchange_events").select("id, offer_id, from_status, to_status, reason, at, actor:profiles!exchange_events_actor_fkey ( first_name, last_name )").eq("club_id", club.id).order("at", { ascending: false }).limit(40),
    supabase.from("games").select("id, game_date, is_demo").eq("club_id", club.id).eq("state", "finalized").order("game_date", { ascending: false }).limit(8),
    supabase.from("bet_results").select("bet_id, market, outcome, recorded_at").eq("club_id", club.id).order("recorded_at", { ascending: false }).limit(30),
  ]);
  const needsAttention = offers.filter((o) => o.status === "under_review" || o.status === "pending_result");
  const shown = status ? offers.filter((o) => o.status === status) : offers.slice(0, 30);
  const counts = offers.reduce<Record<string, number>>((m, o) => ({ ...m, [o.status]: (m[o.status] ?? 0) + 1 }), {});

  return (
    <div className="space-y-5">
      <Link href="/admin" className="text-sm font-semibold text-forest-700">← Admin</Link>
      <header>
        <p className="eyebrow">Admin · play credits only</p>
        <h1 className="font-display text-3xl text-forest-900">Exchange controls</h1>
        <p className="text-sm text-slate">Accepted terms can never be edited here. Every action records who, why and when.</p>
      </header>
      <ExchangeSettingsForm s={settings} />

      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate">Needs attention ({needsAttention.length})</h2>
        {needsAttention.length === 0 ? <p className="card p-4 text-sm text-slate">Nothing under review or waiting for a result.</p> : (
          <div className="card divide-y divide-line">
            {needsAttention.map((o) => (
              <div key={o.id} className="space-y-2 pb-3">
                <OfferCard o={o} me={userId} />
                <div className="px-4"><OfferAdminActions offerId={o.id} canResettle={o.status === "under_review"} /></div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate">Settle from official results</h2>
        <p className="text-xs text-slate">Happens automatically when results are made official. Use this for games finalized before the exchange existed, or to re-check after a correction.</p>
        <div className="card divide-y divide-line">
          {(games ?? []).map((g) => <RecordResultsButton key={g.id} gameId={g.id} label={`${formatGameDate(g.game_date)}${g.is_demo ? " (test game)" : ""}`} />)}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate">Offers</h2>
        <nav className="flex flex-wrap gap-1 text-xs">
          <Link href="/admin/exchange" className={`pill ${!status ? "bg-forest-800 text-white" : "bg-line"}`}>Latest</Link>
          {(Object.keys(STATUS_LABEL) as OfferStatus[]).map((s) => (
            <Link key={s} href={`/admin/exchange?status=${s}`} className={`pill ${status === s ? "bg-forest-800 text-white" : "bg-line"}`}>{STATUS_LABEL[s]} {counts[s] ?? 0}</Link>
          ))}
        </nav>
        <div className="card divide-y divide-line">
          {shown.length === 0 ? <p className="p-4 text-sm text-slate">None.</p> : shown.map((o) => (
            <div key={o.id}>
              <OfferCard o={o} me={userId} />
              {!["cancelled", "expired", "voided"].includes(o.status) && <details className="px-4 pb-3"><summary className="cursor-pointer text-xs font-semibold text-forest-700">Admin actions</summary>
                <div className="pt-2"><OfferAdminActions offerId={o.id} canResettle={o.status === "under_review"} /></div></details>}
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate">Recorded match results</h2>
        <ul className="card divide-y divide-line text-sm">
          {(results ?? []).length === 0 ? <li className="p-4 text-slate">None yet.</li> : (results ?? []).map((r) => {
            const o = offers.find((x) => x.bet.id === r.bet_id);
            return <li key={`${r.bet_id}${r.market}`} className="px-4 py-2">{o ? matchup(o.bet) : r.bet_id.slice(0, 8)} · {o ? marketInfo(o.bet, r.market as Market).short : MARKETS[r.market as Market].short}: <b>{r.outcome === "a" ? (o ? o.bet.proposer.first_name + "'s side" : "side A") : r.outcome === "b" ? (o ? o.bet.opponent.first_name + "'s side" : "side B") : r.outcome === "push" ? "tie" : "no result"}</b> <span className="text-xs text-slate">{formatEastern(r.recorded_at, true)}</span></li>;
          })}
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate">Audit log</h2>
        <ol className="card divide-y divide-line text-sm">
          {(events ?? []).map((e) => {
            const actor = e.actor as unknown as { first_name: string; last_name: string } | null;
            return (
              <li key={e.id} className="px-4 py-2">
                <span className="font-semibold">{e.to_status ? STATUS_LABEL[e.to_status as OfferStatus] : "Settings"}</span> · {formatEastern(e.at, true)}{actor && !(e.to_status === "expired" || e.to_status === "locked" || /^The (underlying bet|game was cancelled)/.test(e.reason ?? "")) ? ` · ${actor.first_name} ${actor.last_name}` : e.to_status === "expired" || e.to_status === "locked" ? " · automatic" : ""}
                {e.reason && <span className="block text-xs text-slate">{e.reason}</span>}
                {e.offer_id && <Link href={`/exchange/offer/${e.offer_id}`} className="text-xs font-semibold text-forest-700">Offer →</Link>}
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
