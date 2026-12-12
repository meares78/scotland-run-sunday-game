import { Bars, Card, Kpi, LineChart } from "@/components/analytics/charts";
import { ctxFrom, rpc, type Search } from "@/lib/analytics/server";
import { fmtPct, METRIC_HELP } from "@/lib/analytics/metrics";

type K = Record<string, number | null>;
interface Overview {
  kpis: { current: K; previous: K };
  daily_active: { day: string; users: number }[];
  weekly: { week: string; active: number; new: number; games_completed: number; golfers_completing: number }[];
  top_features: { feature: string; name: string; users: number; viewers: number }[];
  by_weekday: { dow: number; users: number }[];
  by_hour: { hour: number; events: number }[];
  health: Record<string, number | null>;
}
const DOW = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default async function Overview({ searchParams }: { searchParams: Search }) {
  const { period, club, q } = await ctxFrom(searchParams);
  const d = await rpc<Overview>("analytics_overview", { p_from: period.from, p_to: period.to, p_club: club });
  const c = d.kpis.current, p = d.kpis.previous;
  const wk = (k: keyof Overview["weekly"][number]) => d.weekly.map((w) => Number(w[k] ?? 0));
  const changes = notable(c, p);
  const h = d.health;
  const failRate = h.score_saves ? (100 * (h.score_failures ?? 0)) / h.score_saves : null;
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-forest-900">Overview <span className="text-base font-normal text-slate">· {period.label}{period.partial ? " (so far)" : ""}</span></h1>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Golfers completing a game" value={c.golfers_completing} prev={p.golfers_completing} trend={wk("golfers_completing")} definition={METRIC_HELP.golfers_completing + ` Guests this period: ${c.guests_completing ?? 0}. Of the golfers, ${c.golfers_using_app ?? 0} also used the app themselves.`} />
        <Kpi label="Active organizers" value={c.active_organizers} prev={p.active_organizers} definition={METRIC_HELP.active_organizers} />
        <Kpi label="Weekly active users" value={c.wau} prev={p.wau} trend={wk("active")} definition={METRIC_HELP.wau} />
        <Kpi label="Monthly active users" value={c.mau} prev={p.mau} definition={METRIC_HELP.mau} />
        <Kpi label="Games completed" value={c.games_completed} prev={p.games_completed} trend={wk("games_completed")} definition={METRIC_HELP.games_completed} />
        <Kpi label="Players per game" value={c.avg_participants} prev={p.avg_participants} definition={METRIC_HELP.avg_participants} />
        <Kpi label="Four-week retention" value={c.retention_4w} suffix="%" prev={p.retention_4w} definition={METRIC_HELP.retention_4w + ` Based on ${c.retention_4w_base ?? 0} people.`} />
        <Kpi label="Game completion rate" value={c.completion_rate} suffix="%" prev={p.completion_rate} definition={METRIC_HELP.completion_rate} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card title="Active users" question="How many people use the app each day?">
            <LineChart title="Daily active users" labels={d.daily_active.map((x) => x.day.slice(5, 10))} series={[{ name: "Active users", values: d.daily_active.map((x) => x.users) }]} />
          </Card>
        </div>
        <Card title="What changed" question="Biggest moves against the previous period">
          {changes.length ? <ul className="space-y-2 text-sm">{changes.map((x) => <li key={x.k}><span aria-hidden>{x.ch > 0 ? "▲" : "▼"}</span> <b>{x.label}</b> {x.ch > 0 ? "up" : "down"} {Math.abs(x.ch)}% ({x.prev} → {x.cur})</li>)}</ul>
            : <p className="text-sm text-slate">No change big enough to call out (at least 25% on a base of 5 or more).</p>}
        </Card>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="New and returning" question="Is the app gaining people, or relying on the same ones?">
          <LineChart title="New and returning users by week" labels={d.weekly.map((w) => w.week.slice(5))}
            series={[{ name: "Returning", values: d.weekly.map((w) => w.active - w.new) }, { name: "New", values: wk("new"), color: "#c19a3b", dashed: true }]} />
        </Card>
        <Card title="Games completed" question="How many games finish with official results each week?">
          <LineChart title="Completed games by week" labels={d.weekly.map((w) => w.week.slice(5))} series={[{ name: "Games completed", values: wk("games_completed") }]} />
        </Card>
        <Card title="Most used features" question="What do people actually use?" action={<a className="text-sm text-forest-700 underline" href={`/analytics/features?${q}`}>All features</a>}>
          <Bars rows={d.top_features.filter((f) => f.users > 0 || f.viewers > 0).slice(0, 8).map((f) => ({ label: f.name, value: f.users || f.viewers, note: f.users ? "" : "viewers", href: `/analytics/features/${f.feature}?${q}` }))} />
        </Card>
        <Card title="When people use it" question="Busy days and hours (club time)">
          <Bars rows={d.by_weekday.map((x) => ({ label: DOW[x.dow], value: x.users }))} />
          <div className="mt-4 flex h-16 items-end gap-0.5" role="img" aria-label="Activity by hour of day">
            {Array.from({ length: 24 }, (_, hr) => {
              const v = d.by_hour.find((x) => x.hour === hr)?.events ?? 0;
              const m = Math.max(1, ...d.by_hour.map((x) => x.events));
              return <span key={hr} className="flex-1 rounded-t-sm bg-forest-700" style={{ height: `${Math.max(2, (100 * v) / m)}%` }} title={`${hr}:00 · ${v} actions`} />;
            })}
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-slate"><span>midnight</span><span>6am</span><span>noon</span><span>6pm</span><span>11pm</span></div>
        </Card>
      </div>
      <Card title="Product health" question="Is the app working for people?" action={<a className="text-sm text-forest-700 underline" href={`/analytics/health?${q}`}>Details</a>}>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div><dt className="text-slate">Sessions with an error</dt><dd className="text-lg font-semibold">{h.sessions ? fmtPct((100 * (h.sessions_with_error ?? 0)) / h.sessions) : "–"}</dd></div>
          <div><dt className="text-slate">Score saves refused</dt><dd className="text-lg font-semibold">{failRate == null ? "–" : fmtPct(failRate)}</dd></div>
          <div><dt className="text-slate">First load (p75)</dt><dd className="text-lg font-semibold">{h.load_p75 == null ? "–" : `${(h.load_p75 / 1000).toFixed(1)}s`}</dd></div>
          <div><dt className="text-slate">Hole save (p95)</dt><dd className="text-lg font-semibold">{h.save_p95 == null ? "–" : `${(h.save_p95 / 1000).toFixed(1)}s`}</dd></div>
        </dl>
      </Card>
    </div>
  );
}

function notable(c: K, p: K) {
  const L: Record<string, string> = { golfers_completing: "Golfers completing", active_organizers: "Organizers", wau: "Weekly active", mau: "Monthly active", games_completed: "Games completed", avg_participants: "Players per game" };
  return Object.keys(L).map((k) => ({ k, label: L[k], cur: c[k] ?? 0, prev: p[k] ?? 0 }))
    .filter((x) => x.prev >= 5 && Math.abs(x.cur - x.prev) / x.prev >= 0.25)
    .map((x) => ({ ...x, ch: Math.round((100 * (x.cur - x.prev)) / x.prev) }))
    .sort((a, b) => Math.abs(b.ch) - Math.abs(a.ch));
}
