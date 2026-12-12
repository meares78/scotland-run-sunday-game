import { Card, LineChart } from "@/components/analytics/charts";
import { ctxFrom, rpc, type Search } from "@/lib/analytics/server";

interface Q {
  daily: { day: string; client: number; server: number; rejected: number; duplicates: number; late: number }[];
  last_event: string | null; last_client_event: string | null; last_refresh: string | null;
  refreshes: { id: number; started_at: string; finished_at: string | null; from_day: string | null; days: number | null; ok: boolean | null; detail: string | null }[];
  rejected: { reason: string; event: string | null; n: number }[];
  by_source: Record<string, number>;
  coverage: { feature: string; last_30_days: number; instrumented: boolean }[];
  anomalies: { day: string; events: number; usual: number }[];
  reconciliation: { check: string; records: number; events: number }[];
  registry: { name: string; category: string; source: string; meaningful: boolean; description: string }[];
}
const t = (s: string | null) => (s ? new Date(s).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "never");

export default async function Quality({ searchParams }: { searchParams: Search }) {
  const { period } = await ctxFrom(searchParams);
  const d = await rpc<Q>("analytics_quality", { p_from: period.from, p_to: period.to });
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-forest-900">Data quality</h1>
      <div className="grid gap-3 sm:grid-cols-4 text-sm">
        {[["Last event", t(d.last_event)], ["Last app event", t(d.last_client_event)], ["Last refresh", t(d.last_refresh)],
          ["Stored by source", Object.entries(d.by_source).map(([k, v]) => `${k} ${v}`).join(" · ") || "none"]].map(([l, v]) =>
          <div key={l} className="rounded-xl border border-line bg-paper p-3"><p className="text-xs font-semibold text-slate">{l}</p><p className="font-semibold">{v}</p></div>)}
      </div>
      <Card title="Events received" question="App and database events by day, plus anything refused or repeated">
        <LineChart title="Events by day" labels={d.daily.map((x) => x.day.slice(5, 10))} series={[
          { name: "From the app", values: d.daily.map((x) => x.client) }, { name: "From the database", values: d.daily.map((x) => x.server), color: "#c19a3b" },
          { name: "Refused", values: d.daily.map((x) => x.rejected), color: "#b4232a", dashed: true }]} />
        <p className="mt-2 text-xs text-slate">Duplicate sends dropped: {d.daily.reduce((a, x) => a + x.duplicates, 0)} · arrived over an hour late (offline): {d.daily.reduce((a, x) => a + x.late, 0)}
          {d.anomalies.length > 0 && <> · <b className="text-birdie">unusual volume on {d.anomalies.map((a) => `${a.day.slice(0, 10)} (${a.events} vs usual ${Math.round(a.usual)})`).join(", ")}</b></>}</p>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Records vs events" question="Does every real record have its event?">
          <table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate"><th className="py-1">Check</th><th className="px-2 text-right">Records</th><th className="px-2 text-right">Events</th><th className="pl-2 text-right">Match</th></tr></thead>
            <tbody>{d.reconciliation.map((r) => <tr key={r.check} className="border-t border-line"><td className="py-1.5">{r.check}</td><td className="px-2 text-right">{r.records}</td><td className="px-2 text-right">{r.events}</td>
              <td className="text-right">{r.records === r.events ? "✓ yes" : <b className="text-birdie">✗ {r.events - r.records > 0 ? "+" : ""}{r.events - r.records}</b>}</td></tr>)}</tbody></table>
          <p className="mt-2 text-xs text-slate">Differences are expected for records deleted after their event, and for the demo (its records are reset, its events kept but never reported).</p>
        </Card>
        <Card title="Refused events" question="What was refused and why">
          {d.rejected.length ? <ul className="text-sm">{d.rejected.map((r, i) => <li key={i} className="flex justify-between"><span>{r.reason}{r.event ? `: ${r.event}` : ""}</span><span>{r.n}</span></li>)}</ul> : <p className="text-sm text-slate">Nothing refused in this period.</p>}
        </Card>
        <Card title="Coverage" question="Is every feature sending something?">
          <ul className="text-sm">{d.coverage.map((c) => <li key={c.feature} className="flex justify-between"><span>{c.feature}</span><span className={c.last_30_days ? "" : "text-slate"}>{c.last_30_days ? `${c.last_30_days} events / 30 days` : "no events yet"}</span></li>)}</ul>
        </Card>
        <Card title="Refreshes" question="The summaries behind the dashboards">
          <ul className="text-sm">{d.refreshes.map((r) => <li key={r.id}>{t(r.started_at)}: {r.ok === false ? <b className="text-birdie">failed: {r.detail}</b> : `${r.days ?? 0} days rebuilt from ${r.from_day ?? "–"}`}</li>)}</ul>
        </Card>
      </div>
      <Card title="Event registry" question="Everything the app and database may record">
        <ul className="grid gap-1 text-xs sm:grid-cols-2">{d.registry.map((r) => <li key={r.name}><code className="font-semibold">{r.name}</code> <span className="text-slate">({r.source}{r.meaningful ? ", counts as active" : ""}) {r.description}</span></li>)}</ul>
      </Card>
    </div>
  );
}
