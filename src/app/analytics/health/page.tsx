import { Card, LineChart } from "@/components/analytics/charts";
import { ErrorTable, PlatformTable, VersionTable } from "./Tables";
import { ctxFrom, rpc, type Search } from "@/lib/analytics/server";
import { fmtPct } from "@/lib/analytics/metrics";

export interface Health {
  summary: Record<string, number | null>;
  errors: { kind: string; message: string; screen: string | null; n: number; users: number; versions: string[]; browsers: string[]; first: string; last: string }[];
  failed_actions: { action: string; n: number }[];
  by_version: { version: string; sessions: number; errors: number; load_p75: number | null; save_p75: number | null }[];
  by_platform: { device: string | null; os: string | null; browser: string | null; sessions: number; errors: number; load_p75: number | null }[];
  daily: { day: string; errors: number; score_failures: number; score_saves: number }[];
  duplicates: number;
}
const s = (ms: number | null | undefined) => (ms == null ? "–" : `${(ms / 1000).toFixed(1)}s`);

export default async function HealthPage({ searchParams }: { searchParams: Search }) {
  const { period, club } = await ctxFrom(searchParams);
  const h = await rpc<Health>("analytics_health", { p_from: period.from, p_to: period.to, p_club: club });
  const m = h.summary;
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-forest-900">Product health <span className="text-base font-normal text-slate">· {period.label}</span></h1>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[["Sessions with an error", m.sessions ? fmtPct((100 * (m.sessions_with_error ?? 0)) / m.sessions, 1) : "–", `${m.errors ?? 0} errors, ${m.error_users ?? 0} people`],
          ["First load p50 / p75 / p95", `${s(m.load_p50)} / ${s(m.load_p75)} / ${s(m.load_p95)}`, "from the phone's own timing"],
          ["Hole save p50 / p95", `${s(m.save_p50)} / ${s(m.save_p95)}`, "tap to confirmed"],
          ["Score saves refused", m.score_saves ? fmtPct((100 * (m.score_failures ?? 0)) / m.score_saves, 1) : "–", `${m.score_failures ?? 0} of ${m.score_saves ?? 0}; ${m.score_corrections ?? 0} corrections`],
          ["Failed requests", String(m.api_failures ?? 0), "saves the app couldn't complete"],
          ["Offline", `${m.offline_sessions ?? 0} sessions`, `${m.offline_syncs ?? 0} held batches delivered`],
          ["Repeated taps", String(m.repeated_taps ?? 0), "4+ taps on one control in a second"],
          ["Slow screens", String(m.slow_screens ?? 0), `over 3 seconds · ${h.duplicates} duplicate sends dropped`]].map(([l, v, sub]) => (
          <div key={l} className="rounded-xl border border-line bg-paper p-4"><h3 className="text-sm font-semibold text-slate">{l}</h3><p className="mt-1 text-xl font-semibold tabular-nums text-forest-900">{v}</p><p className="text-xs text-slate">{sub}</p></div>
        ))}
      </div>
      <Card title="Errors and refused saves by day">
        <LineChart title="Errors and refused saves by day" labels={h.daily.map((d) => d.day.slice(5, 10))}
          series={[{ name: "App errors", values: h.daily.map((d) => d.errors), color: "#b4232a" }, { name: "Refused saves", values: h.daily.map((d) => d.score_failures), color: "#c19a3b", dashed: true }]} />
      </Card>
      <Card title="Errors, grouped" question="The same bug counts once; names, numbers and ids are stripped"><ErrorTable rows={h.errors} /></Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="By app version"><VersionTable rows={h.by_version} /></Card>
        <Card title="By device and browser"><PlatformTable rows={h.by_platform} /></Card>
      </div>
      {h.failed_actions.length > 0 && <Card title="Failed requests by action"><ul className="text-sm">{h.failed_actions.map((a) => <li key={a.action} className="flex justify-between"><span>{a.action}</span><span>{a.n}</span></li>)}</ul></Card>}
    </div>
  );
}
