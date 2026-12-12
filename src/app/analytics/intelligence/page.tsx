import Link from "next/link";
import { Sparkline } from "@/components/analytics/charts";
import { rpc, type Search } from "@/lib/analytics/server";
import { plainSummary, SCORECARD, changeOf, type ReportData } from "@/lib/pi/summary";
import { RecCard, TaskCard, type Rec, type Task } from "./Cards";
import { SettingsForm } from "./Settings";

interface Report { id: string; week_start: string; status: string; quality: string; data: ReportData & { features: Feature[]; features_prev: Feature[] }; narrative: Narrative | null; ai_status: string; generated_at: string; notify_status: string | null }
interface Narrative { summary?: string; good_week?: string; working?: string[]; attention?: { text: string; confirmed?: boolean }[] | string[]; questions?: string[]; priorities?: string[] }
interface Feature { key: string; name: string; eligible: number; users: number; interactions: number; views: number; repeat_users: number; measured_by: string }
interface Overview {
  latest: Report | null; expected_week: string; missing: boolean; next_run_new_york: string; last_success: string | null; cron_key_set: boolean;
  runs: { id: number; kind: string; week_start: string | null; started_at: string; ok: boolean | null; detail: string | null }[];
  reports: { week_start: string; status: string; quality: string; ai_status: string; notify_status: string | null }[];
  recommendations: Rec[]; tasks: Task[]; settings: Record<string, unknown>;
  learning: { generated: number; approved: number; rejected: number; deferred: number; released: number; succeeded: number; failed: number; outstanding: number; avg_days_approval_to_release: number | null; rejection_reasons: { title: string; reason: string | null }[] };
}
const VIEWS = [["review", "Weekly review"], ["recommendations", "Recommendations"], ["awaiting", "Awaiting approval"], ["development", "In development"], ["release", "Ready for release"],
  ["impact", "Measuring impact"], ["backlog", "Backlog"], ["history", "History"], ["settings", "Settings"]] as const;
const t = (s: string | null) => (s ? new Date(s).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "never");

export default async function Intelligence({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const view = (typeof sp.view === "string" ? sp.view : "review") as (typeof VIEWS)[number][0];
  const o = await rpc<Overview>("pi_overview");
  const report = o.latest;
  const recs = o.recommendations;
  const awaiting = recs.filter((r) => ["proposed", "info_requested"].includes(r.status));
  const tasksBy = (s: string[]) => o.tasks.filter((x) => s.includes(x.status));
  const recOf = (id: string) => recs.find((r) => r.id === id);
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-forest-900">Product Intelligence</h1>
      <nav aria-label="Product Intelligence" className="-mx-1 overflow-x-auto"><ul className="flex gap-1 whitespace-nowrap text-sm">
        {VIEWS.map(([k, l]) => {
          const n = k === "awaiting" ? awaiting.length : k === "release" ? tasksBy(["ready"]).length : k === "development" ? tasksBy(["queued", "in_progress", "revision_requested", "release_approved"]).length : 0;
          return <li key={k}><Link href={`?view=${k}`} aria-current={view === k ? "page" : undefined} className={`block rounded-full px-3 py-1.5 ${view === k ? "bg-forest-700 font-semibold text-white" : "bg-paper text-forest-900"}`}>{l}{n ? ` (${n})` : ""}</Link></li>;
        })}
      </ul></nav>
      <p className="text-xs text-slate">Next analysis {new Date(`${o.next_run_new_york.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })} at 6:30 AM New York time · last successful {t(o.last_success)}{!o.cron_key_set ? " · ⚠ Monday job key not set (Settings)" : ""}
        {o.missing && <b className="ml-1 text-birdie">· last week&apos;s report is missing: rebuild it in Settings</b>}</p>

      {view === "review" && (report ? <Review r={report} o={o} awaiting={awaiting} /> :
        <div className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-slate">No weekly report yet. The first one is built on Monday at 6:30 AM, or rebuild last week in Settings.</div>)}
      {view === "recommendations" && <List items={recs.filter((r) => r.status !== "superseded")} empty="No recommendations yet." />}
      {view === "awaiting" && <List items={awaiting} decidable empty="Nothing waiting for you." />}
      {view === "development" && <Tasks items={tasksBy(["queued", "in_progress", "revision_requested", "release_approved", "needs_reapproval", "failed"])} recOf={recOf} empty="Nothing in development. Approve a recommendation to start one." />}
      {view === "release" && <Tasks items={tasksBy(["ready"])} recOf={recOf} empty="Nothing ready for release." />}
      {view === "impact" && <List items={recs.filter((r) => ["measuring", "evaluated"].includes(r.status))} empty="No released improvements yet. Each is checked at 7, 14 and 30 days." />}
      {view === "backlog" && <List items={recs.filter((r) => ["deferred", "approved", "in_development", "ready_for_release", "release_approved"].includes(r.status))} decidableIf={(r) => r.status === "deferred"} empty="The backlog is empty." />}
      {view === "history" && <History o={o} />}
      {view === "settings" && <SettingsForm s={o.settings} cronKeySet={o.cron_key_set} lastWeek={o.expected_week} />}
    </div>
  );
}

function List({ items, decidable = false, decidableIf, empty }: { items: Rec[]; decidable?: boolean; decidableIf?: (r: Rec) => boolean; empty: string }) {
  if (!items.length) return <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-slate">{empty}</p>;
  return <div className="space-y-3">{items.map((r) => <RecCard key={r.id} r={r} decidable={decidable || Boolean(decidableIf?.(r))} />)}</div>;
}
function Tasks({ items, recOf, empty }: { items: Task[]; recOf: (id: string) => Rec | undefined; empty: string }) {
  if (!items.length) return <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-slate">{empty}</p>;
  return <div className="space-y-3">{items.map((x) => <TaskCard key={x.id} t={x} rec={recOf(x.recommendation_id)} />)}</div>;
}

function Review({ r, o, awaiting }: { r: Report; o: Overview; awaiting: Rec[] }) {
  const d = r.data, n = r.narrative;
  const plain = plainSummary(d);
  const sc = d.scorecard;
  const trend = (k: string) => sc.weekly_trend.map((w) => Number(w.k[k] ?? 0));
  const feats = [...d.features].filter((f) => f.users > 0 || f.views > 0).sort((a, b) => b.users - a.users).slice(0, 10);
  const prevUsers = (k: string) => d.features_prev.find((f) => f.key === k)?.users ?? 0;
  const results = o.recommendations.filter((x) => x.evaluations.some((e) => e.verdict));
  const attention = (n?.attention ?? []).map((a) => (typeof a === "string" ? { text: a, confirmed: undefined } : a));
  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-line bg-paper p-4">
        <p className="text-xs text-slate">Week of {d.period.label} · New York time{d.period.holidays.length ? ` · ${d.period.holidays.join(", ")}` : ""} · {n ? "written summary" : "numbers-only summary"}</p>
        {r.quality !== "ok" && <p className={`mt-2 rounded-lg p-2 text-sm ${r.quality === "unreliable" ? "bg-birdie/10 text-birdie" : "bg-gold-100"}`}><b>{r.quality === "unreliable" ? "Don't trust this week's numbers:" : "Limited data:"}</b> {d.quality.reasons.join("; ")}.</p>}
        <h2 className="mt-2 font-display text-xl text-forest-900">{n?.good_week ?? plain.goodWeek}</h2>
        {n?.summary ? <p className="mt-2 whitespace-pre-line text-sm">{n.summary}</p> :
          <ul className="mt-2 space-y-1 text-sm">{plain.lines.map((l, i) => <li key={i}><span aria-hidden>{l.tone === "good" ? "▲ " : l.tone === "bad" ? "▼ " : "• "}</span>{l.text}</li>)}</ul>}
        {n?.priorities && n.priorities.length > 0 && <><h3 className="mt-3 text-sm font-semibold">Where to focus</h3><ol className="list-decimal pl-5 text-sm">{n.priorities.map((p) => <li key={p}>{p}</li>)}</ol></>}
        <p className="mt-3 text-sm"><b>{awaiting.length}</b> recommendation{awaiting.length === 1 ? "" : "s"} awaiting you · <b>{o.tasks.filter((x) => x.status === "ready").length}</b> ready for release</p>
      </section>

      <section className="rounded-xl border border-line bg-paper p-4">
        <h2 className="font-semibold text-forest-900">Scorecard</h2>
        <div className="mt-2 overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate"><th className="py-1">Measure</th><th className="px-2 text-right">This week</th><th className="px-2 text-right">Last week</th><th className="px-2 text-right">Change</th><th className="px-2">4 weeks</th></tr></thead>
          <tbody>
            {SCORECARD.map((m) => {
              const cur = sc.current[m.key], prev = sc.previous[m.key];
              const ch = changeOf(cur, prev, m.unit === "%");
              const up = (ch.abs ?? 0) > 0;
              return (
                <tr key={m.key} className="border-t border-line">
                  <td className="py-1.5">{m.label}<span className="block text-[11px] text-slate">4-wk avg {sc.avg_4w?.[m.key] ?? "–"}{m.unit ?? ""}</span></td>
                  <td className="px-2 text-right font-semibold tabular-nums">{cur ?? "–"}{cur != null ? m.unit ?? "" : ""}</td>
                  <td className="px-2 text-right tabular-nums">{prev ?? "–"}{prev != null ? m.unit ?? "" : ""}</td>
                  <td className="px-2 text-right tabular-nums">{ch.abs == null || ch.abs === 0 ? "–" : <span>{up ? "▲" : "▼"} {Math.abs(ch.abs)}{m.unit === "%" ? " pts" : ""}{ch.rel != null ? ` (${ch.rel > 0 ? "+" : ""}${ch.rel}%)` : ""}</span>}</td>
                  <td className="px-2"><Sparkline values={trend(m.key)} w={72} h={20} label={`${m.label}, last 4 weeks`} /></td>
                </tr>
              );
            })}
            <tr className="border-t border-line"><td className="py-1.5">New accounts</td><td className="px-2 text-right font-semibold">{sc.registrations}</td><td className="px-2 text-right">{sc.registrations_prev}</td><td /><td /></tr>
            <tr className="border-t border-line"><td className="py-1.5">Games held / scheduled</td><td className="px-2 text-right font-semibold">{d.games.completed}/{d.games.scheduled}</td><td colSpan={3} className="px-2 text-xs text-slate">{d.games.cancelled} cancelled{d.games.median_hours_to_final != null ? (d.games.median_hours_to_final <= 0 ? " · results final on game day (median)" : ` · results final ${Math.round(d.games.median_hours_to_final)}h after game day (median)`) : ""}</td></tr>
          </tbody></table></div>
        <p className="mt-1 text-xs text-slate">Active people this week: {sc.current.active_users ?? 0}. Changes on fewer than {d.min_sample} aren&apos;t called out.</p>
      </section>

      {(n?.working?.length || n?.attention?.length) ? (
        <div className="grid gap-4 md:grid-cols-2">
          <section className="rounded-xl border border-line bg-paper p-4"><h2 className="font-semibold text-forest-900">What&apos;s working</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{(n?.working ?? []).slice(0, 5).map((w) => <li key={w}>{w}</li>)}</ul></section>
          <section className="rounded-xl border border-line bg-paper p-4"><h2 className="font-semibold text-forest-900">Needs attention</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{attention.map((a) => <li key={a.text}>{a.text}{a.confirmed === false && <span className="text-xs text-slate"> (hypothesis)</span>}{a.confirmed === true && <span className="text-xs text-slate"> (confirmed)</span>}</li>)}</ul></section>
        </div>
      ) : null}

      <section className="rounded-xl border border-line bg-paper p-4">
        <h2 className="font-semibold text-forest-900">Most used features</h2>
        <div className="mt-2 overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate"><th className="py-1">Feature</th><th className="px-2 text-right">Users</th><th className="px-2 text-right">Eligible</th><th className="px-2 text-right">Adoption</th><th className="px-2 text-right">Uses</th><th className="px-2 text-right">Repeat</th><th className="px-2 text-right">vs last week</th></tr></thead>
          <tbody>{feats.map((f) => <tr key={f.key} className="border-t border-line">
            <td className="py-1.5"><a className="underline decoration-line" href={`/analytics/features/${f.key}?range=7d`}>{f.name}</a></td>
            <td className="px-2 text-right">{f.users}{f.measured_by === "views" ? <span className="text-xs text-slate"> viewed</span> : ""}</td><td className="px-2 text-right">{f.eligible}</td>
            <td className="px-2 text-right">{f.eligible ? `${Math.round((100 * f.users) / f.eligible)}%` : "–"}</td><td className="px-2 text-right">{f.measured_by === "actions" ? f.interactions : f.views}</td>
            <td className="px-2 text-right">{f.users ? `${Math.round((100 * f.repeat_users) / f.users)}%` : "–"}</td>
            <td className="px-2 text-right">{f.users - prevUsers(f.key) === 0 ? "–" : `${f.users > prevUsers(f.key) ? "▲" : "▼"} ${Math.abs(f.users - prevUsers(f.key))}`}</td></tr>)}</tbody></table></div>
      </section>

      <section className="space-y-3"><h2 className="font-semibold text-forest-900">Recommendations for you ({awaiting.length})</h2>
        {awaiting.length ? awaiting.slice(0, 5).map((x) => <RecCard key={x.id} r={x} decidable />) :
          <p className="rounded-xl border border-dashed border-line p-4 text-sm text-slate">No changes recommended this week. That&apos;s fine: the evidence didn&apos;t justify one.</p>}
      </section>

      <section className="rounded-xl border border-line bg-paper p-4"><h2 className="font-semibold text-forest-900">Results of earlier improvements</h2>
        {results.length ? <ul className="mt-2 space-y-1 text-sm">{results.map((x) => { const e = [...x.evaluations].reverse().find((v) => v.verdict)!; return <li key={x.id}><b>{x.code}</b> {x.title}: {e.verdict?.replaceAll("_", " ")} at day {e.checkpoint_days}{e.result?.change_pct != null ? ` (${e.result.change_pct}%)` : ""}</li>; })}</ul>
          : <p className="mt-1 text-sm text-slate">Nothing released through Product Intelligence yet.</p>}
      </section>

      <section className="rounded-xl border border-line bg-paper p-4"><h2 className="font-semibold text-forest-900">Questions the data can&apos;t answer yet</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          {(n?.questions ?? []).map((q) => <li key={q}>{q}</li>)}
          <li>Weather: rain-outs that weren&apos;t cancelled in the app look like stalled games. Recording a cancel reason would separate them.</li>
          {d.quality.verdict !== "ok" && <li>Behaviour trends need a few full weeks of app tracking before week-on-week changes mean much.</li>}
        </ul>
      </section>
    </div>
  );
}

function History({ o }: { o: Overview }) {
  const L = o.learning;
  return (
    <div className="space-y-4">
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[["Recommended", L.generated], ["Approved", L.approved], ["Rejected", L.rejected], ["Deferred", L.deferred], ["Released", L.released], ["Worked", L.succeeded], ["Didn't work", L.failed],
          ["Days approval → release", L.avg_days_approval_to_release ?? "–"]].map(([l, v]) => (
          <div key={String(l)} className="rounded-xl border border-line bg-paper p-3"><p className="text-xs text-slate">{l}</p><p className="text-xl font-semibold">{v}</p></div>))}
      </section>
      {L.rejection_reasons.length > 0 && <section className="rounded-xl border border-line bg-paper p-4 text-sm"><h2 className="font-semibold">Why you said no</h2>
        <ul className="mt-1 list-disc pl-5">{L.rejection_reasons.map((x, i) => <li key={i}>{x.title}{x.reason ? `: ${x.reason}` : ""}</li>)}</ul></section>}
      <section className="rounded-xl border border-line bg-paper p-4 text-sm"><h2 className="font-semibold">Weekly reports</h2>
        <ul className="mt-1">{o.reports.map((r) => <li key={r.week_start}>Week of {r.week_start}: {r.status}, {r.quality ?? "–"} data, summary {r.ai_status}{r.notify_status ? `, email ${r.notify_status}` : ""}</li>)}</ul></section>
      <section className="rounded-xl border border-line bg-paper p-4 text-sm"><h2 className="font-semibold">Recent runs</h2>
        <ul className="mt-1 text-xs">{o.runs.map((x) => <li key={x.id}>{t(x.started_at)} · {x.kind}{x.week_start ? ` (${x.week_start})` : ""} · {x.ok === false ? <b className="text-birdie">failed</b> : x.ok ? "ok" : "running"}{x.detail ? ` · ${x.detail}` : ""}</li>)}</ul></section>
    </div>
  );
}
