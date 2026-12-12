import { Card, Heatmap } from "@/components/analytics/charts";
import { ctxFrom, rpc, type Search } from "@/lib/analytics/server";

interface Ret {
  cohorts: { cohort: string; size: number; periods: { offset: number; retained: number; mature: boolean }[] }[];
  lifecycle: { new: number; active: number; at_risk: number; dormant: number; off_season: number; avg_active_days: number | null; settings: { new_days: number; at_risk_days: number; dormant_days: number } };
  reactivated: number; games_per_golfer: number | null; opportunity: number | null;
  by_feature: { feature: string; name: string; users: number; users_returned: number; others: number; others_returned: number }[];
}
const BASES = [["first_activity", "First activity"], ["registration", "Account created"], ["first_game", "First completed game"]] as const;

export default async function Retention({ searchParams }: { searchParams: Search }) {
  const { period, club } = await ctxFrom(searchParams);
  const sp = await searchParams;
  const basis = typeof sp.basis === "string" ? sp.basis : "first_activity";
  const grain = sp.grain === "month" ? "month" : "week";
  const from = grain === "month" && period.key !== "custom" ? `${Number(period.to.slice(0, 4)) - 1}${period.to.slice(4, 8)}01` : period.from;
  const d = await rpc<Ret>("analytics_retention", { p_basis: basis, p_grain: grain, p_from: from, p_to: period.to, p_club: club });
  const keep = Object.entries(sp).filter(([k, v]) => !["basis", "grain"].includes(k) && typeof v === "string") as [string, string][];
  const L = d.lifecycle;
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-forest-900">Retention</h1>
      <Card title="Cohorts" question="Of the people who started in each week (or month), what share came back later?">
        <form className="mb-3 flex flex-wrap items-end gap-2 text-sm">
          {keep.map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <label className="flex flex-col gap-1"><span className="text-xs font-semibold text-slate">Start</span>
            <select name="basis" defaultValue={basis} className="rounded-lg border border-line px-2 py-1.5">
              {BASES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              <option value="feature:bets">First bet</option><option value="feature:score_entry">First score kept</option><option value="feature:alerts">Turned on alerts</option>
            </select></label>
          <label className="flex flex-col gap-1"><span className="text-xs font-semibold text-slate">By</span>
            <select name="grain" defaultValue={grain} className="rounded-lg border border-line px-2 py-1.5"><option value="week">Week</option><option value="month">Month</option></select></label>
          <button className="rounded-lg bg-forest-700 px-3 py-1.5 font-semibold text-white">Show</button>
        </form>
        <Heatmap rows={d.cohorts} grain={grain} />
      </Card>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Where people are now" question="Lifecycle, with off-season taken into account">
          <dl className="space-y-1 text-sm">
            {[["New", L.new, `first active in the last ${L.settings.new_days} days`], ["Active", L.active, `seen in the last ${L.settings.at_risk_days} days`],
              ["At risk", L.at_risk, `not seen for ${L.settings.at_risk_days}–${L.settings.dormant_days} days while their club had games`],
              ["Dormant", L.dormant, `not seen for ${L.settings.dormant_days}+ days while their club had games`], ["Off season", L.off_season, "quiet, but their club had no games either"]]
              .map(([l, n, why]) => <div key={l as string} className="flex justify-between gap-2"><dt>{l} <span className="block text-xs text-slate">{why}</span></dt><dd className="font-semibold tabular-nums">{n}</dd></div>)}
          </dl>
        </Card>
        <Card title="Engagement">
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt>Came back after {L.settings.dormant_days}+ days away</dt><dd className="font-semibold">{d.reactivated}</dd></div>
            <div className="flex justify-between"><dt>Games per golfer (period)</dt><dd className="font-semibold">{d.games_per_golfer ?? "–"}</dd></div>
            <div className="flex justify-between"><dt>Average active days per person</dt><dd className="font-semibold">{L.avg_active_days ?? "–"}</dd></div>
            <div className="flex justify-between"><dt>Games played out of games their club held <span className="block text-xs text-slate">opportunity-adjusted, so a quiet season isn&apos;t a drop-off</span></dt><dd className="font-semibold">{d.opportunity == null ? "–" : `${d.opportunity}%`}</dd></div>
          </dl>
        </Card>
        <Card title="Retention and feature use" question="Did people who used a feature early in the period come back more?">
          <ul className="space-y-1 text-sm">
            {d.by_feature.filter((x) => x.users >= 3).map((x) => (
              <li key={x.feature} className="flex justify-between gap-2"><span>{x.name}</span>
                <span className="tabular-nums">{Math.round((100 * x.users_returned) / x.users)}% vs {x.others ? Math.round((100 * x.others_returned) / x.others) : "–"}%</span></li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate">Users of the feature vs everyone else active in the first half of the period, back in the second half. Shown only with 3+ users. This is an association: keen golfers do more of everything, so it doesn&apos;t show a feature causes people to stay.</p>
        </Card>
      </div>
    </div>
  );
}
