import { Card } from "@/components/analytics/charts";
import { insights } from "@/lib/analytics/insights";
import { ctxFrom, rpc, type Search } from "@/lib/analytics/server";
import { daysBetween, addDays, todayIn } from "@/lib/analytics/period";

export default async function Insights({ searchParams }: { searchParams: Search }) {
  const { period, club, q } = await ctxFrom(searchParams);
  const args = { p_from: period.from, p_to: period.to, p_club: club };
  const prevArgs = { p_from: period.prevFrom, p_to: period.prevTo, p_club: club };
  const today = todayIn();
  const [ov, feats, hc, hp, fun, clubs, lists] = await Promise.all([
    rpc<{ kpis: { current: Record<string, number | null>; previous: Record<string, number | null> } }>("analytics_overview", args),
    rpc<Parameters<typeof insights>[0]["features"]>("analytics_features", args),
    rpc<{ summary: Record<string, number | null> }>("analytics_health", args),
    rpc<{ summary: Record<string, number | null> }>("analytics_health", prevArgs),
    rpc<Parameters<typeof insights>[0]["funnels"]>("analytics_funnels", args),
    rpc<{ id: string; name: string; insufficient: boolean; active: number; members: number; health: number | null }[]>("analytics_clubs", { p_from: addDays(today, -27), p_to: today }),
    rpc<{ settings: { insight_min_sample: number; insight_min_change_pct: number } }>("analytics_admin_lists"),
  ]);
  const list = insights({
    period: { from: period.from, to: period.to, prevFrom: period.prevFrom, prevTo: period.prevTo, days: daysBetween(period.from, period.to) + 1 },
    thresholds: { minSample: lists.settings.insight_min_sample, minChangePct: Number(lists.settings.insight_min_change_pct) },
    kpis: ov.kpis, features: feats, health: { current: hc.summary, previous: hp.summary }, funnels: fun, clubs,
  }, q);
  const TONE = { concern: ["Needs a look", "border-birdie"], watch: ["Keep an eye on", "border-gold-500"], positive: ["Going well", "border-forest-700"] } as const;
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-forest-900">Insights <span className="text-base font-normal text-slate">· {period.label}</span></h1>
      <p className="text-sm text-slate">Plain rules over the same numbers as the dashboards. Nothing is called out on fewer than {lists.settings.insight_min_sample} people or a change under {lists.settings.insight_min_change_pct}%, and nothing here claims a cause.</p>
      {list.length === 0 && <Card title="Nothing stands out"><p className="text-sm text-slate">No change in this period is big enough, on a big enough base, to call out. With more golfers on the app, this page fills in.</p></Card>}
      {list.map((i) => (
        <article key={i.id} className={`rounded-xl border-l-4 ${TONE[i.tone][1]} border-y border-r border-line bg-paper p-4`}>
          <p className="text-xs font-semibold text-slate">{TONE[i.tone][0]}</p>
          <h2 className="font-semibold text-forest-900">{i.title}</h2>
          <p className="mt-1 text-sm">{i.why}</p>
          <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
            <div><dt className="inline font-semibold">Evidence: </dt><dd className="inline">{i.evidence}</dd></div>
            <div><dt className="inline font-semibold">Based on: </dt><dd className="inline">{i.sample} people or records</dd></div>
            <div><dt className="inline font-semibold">Limits: </dt><dd className="inline text-slate">{i.limits}</dd></div>
            <div><dt className="inline font-semibold">Next: </dt><dd className="inline">{i.next} <a className="font-semibold text-forest-700 underline" href={i.link}>Open report</a></dd></div>
          </dl>
        </article>
      ))}
    </div>
  );
}
