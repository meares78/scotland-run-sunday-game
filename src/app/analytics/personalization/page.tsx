import { Card } from "@/components/analytics/charts";
import { ctxFrom, rpc, type Search } from "@/lib/analytics/server";
import { fmtPct } from "@/lib/analytics/metrics";
import { ActionButton } from "@/components/ActionButton";
import { setApp, setClubRollout, setUserRollout } from "./actions";

interface Admin {
  app_enabled: boolean; me: string; config_version: number | null;
  clubs: { id: string; name: string; enabled: boolean }[];
  users: { id: string; name: string; enabled: boolean }[];
}
interface Report {
  summary: Record<string, number | null>;
  by_component: { component: string; impressions: number; clicks: number; avg_position: number | null; pins: number; hides: number }[];
  by_position: { position: number; impressions: number; clicks: number }[];
  fallback_reasons: Record<string, number>;
  tasks: { task: string; started: number; completed: number; seconds_p50: number | null }[];
}

const pct = (n: number | null | undefined, d: number | null | undefined) => (d ? fmtPct((100 * (n ?? 0)) / d, 0) : "–");
const ms = (v: number | null | undefined) => (v == null ? "–" : `${Math.round(v)} ms`);

export default async function PersonalizationPage({ searchParams }: { searchParams: Search }) {
  const { period, club } = await ctxFrom(searchParams);
  const [a, r] = await Promise.all([
    rpc<Admin>("personalization_admin", { p: {} }),
    rpc<Report>("analytics_personalization", { p_from: period.from, p_to: period.to, p_club: club }),
  ]);
  const s = r.summary;
  const meOn = a.users.find((u) => u.id === a.me)?.enabled ?? false;
  const tiles: [string, string, string][] = [
    ["Golfers personalized", String(s.personalized_users ?? 0), `of ${s.home_viewers ?? 0} who opened Home`],
    ["Decisions", String(s.decisions ?? 0), `${pct(s.reused, s.decisions)} kept the last order`],
    ["Decision time p50 / p95", `${ms(s.latency_p50)} / ${ms(s.latency_p95)}`, "server, before the page is sent"],
    ["Taps per card seen", pct(s.clicks, s.impressions), `${s.clicks ?? 0} taps, ${s.impressions ?? 0} cards seen`],
    ["Tasks finished", pct(s.tasks_completed, s.tasks_started), `${s.tasks_completed ?? 0} of ${s.tasks_started ?? 0} within 30 min${s.task_seconds_p50 != null ? `; median ${Math.round(s.task_seconds_p50)}s` : ""}`],
    ["Customized", String(s.customizers ?? 0), `${s.pins ?? 0} pins · ${s.resets ?? 0} resets`],
    ["Turned it off", String(s.opt_outs ?? 0), "golfers who chose the standard homepage"],
    ["Fell back to standard", String(s.fallbacks ?? 0), Object.entries(r.fallback_reasons).map(([k, v]) => `${k} ${v}`).join(" · ") || "none"],
  ];
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-forest-900">Personalization <span className="text-base font-normal text-slate">· {period.label}</span></h1>

      <Card title="Rollout" question="Who gets the personalized homepage. Everyone else sees the standard one, unchanged.">
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p><b>Platform switch:</b> {a.app_enabled ? "on" : "off"} <span className="text-slate">· decision rules v{a.config_version ?? "–"}</span></p>
            <div className="w-56"><ActionButton action={setApp.bind(null, !a.app_enabled)} label={a.app_enabled ? "Turn off for everyone" : "Make available"}
              confirm={a.app_enabled ? "Everyone goes back to the standard homepage. Their choices are kept." : undefined} className={a.app_enabled ? "btn-outline w-full" : "btn-primary w-full"} /></div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p><b>You:</b> {meOn ? "on" : "off"} <span className="text-slate">· try it yourself before a club</span></p>
            <div className="w-56"><ActionButton action={setUserRollout.bind(null, a.me, !meOn)} label={meOn ? "Turn off for me" : "Turn on for me"} className="btn-outline w-full" /></div>
          </div>
          <ul className="divide-y divide-line">
            {a.clubs.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span><b>{c.name}</b>: {c.enabled ? "on for every member" : "off"}</span>
                <div className="w-56"><ActionButton action={setClubRollout.bind(null, c.id, !c.enabled)} label={c.enabled ? "Turn off for the club" : "Turn on for the club"}
                  confirm={c.enabled ? undefined : `Every ${c.name} member gets the personalized homepage (they can turn it off).`} className="btn-outline w-full" /></div>
              </li>
            ))}
          </ul>
          {a.users.filter((u) => u.id !== a.me).length > 0 && (
            <p className="text-slate">Also on for: {a.users.filter((u) => u.id !== a.me && u.enabled).map((u) => u.name).join(", ") || "nobody else"}</p>
          )}
          {!a.app_enabled && <p className="text-slate">With the platform switch off, nobody gets it, whatever the club and golfer switches say.</p>}
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map(([l, v, sub]) => (
          <div key={l} className="rounded-xl border border-line bg-paper p-4"><h3 className="text-sm font-semibold text-slate">{l}</h3><p className="mt-1 text-xl font-semibold tabular-nums text-forest-900">{v}</p><p className="text-xs text-slate">{sub}</p></div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Cards" question="Seen = at least half on screen for a second. A tap is not a finished task.">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-slate"><th>Card</th><th className="text-right">Seen</th><th className="text-right">Taps</th><th className="text-right">Tap rate</th><th className="text-right">Avg place</th><th className="text-right">Pins</th><th className="text-right">Hides</th></tr></thead>
            <tbody>{r.by_component.map((c) => (
              <tr key={c.component} className="border-t border-line"><td>{c.component}</td><td className="text-right tabular-nums">{c.impressions}</td><td className="text-right tabular-nums">{c.clicks}</td>
                <td className="text-right tabular-nums">{pct(c.clicks, c.impressions)}</td><td className="text-right tabular-nums">{c.avg_position ?? "–"}</td><td className="text-right tabular-nums">{c.pins}</td><td className="text-right tabular-nums">{c.hides}</td></tr>
            ))}</tbody>
          </table>
          {r.by_component.length === 0 && <p className="text-sm text-slate">Nothing yet.</p>}
        </Card>
        <Card title="Tasks started from Home" question="Finished = the matching record (signed card, saved score, sign-up) within 30 minutes">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-slate"><th>Task</th><th className="text-right">Started</th><th className="text-right">Finished</th><th className="text-right">Median time</th></tr></thead>
            <tbody>{r.tasks.map((t) => (
              <tr key={t.task} className="border-t border-line"><td>{t.task}</td><td className="text-right tabular-nums">{t.started}</td><td className="text-right tabular-nums">{t.completed} ({pct(t.completed, t.started)})</td>
                <td className="text-right tabular-nums">{t.seconds_p50 == null ? "–" : `${t.seconds_p50}s`}</td></tr>
            ))}</tbody>
          </table>
          {r.tasks.length === 0 && <p className="text-sm text-slate">Nothing yet.</p>}
        </Card>
      </div>

      <Card title="By position on the page" question="Higher places get more taps on any page; compare a card with itself across places, not with other cards">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-slate"><th>Place</th><th className="text-right">Seen</th><th className="text-right">Taps</th><th className="text-right">Tap rate</th></tr></thead>
          <tbody>{r.by_position.map((p) => (
            <tr key={p.position} className="border-t border-line"><td>{p.position}</td><td className="text-right tabular-nums">{p.impressions}</td><td className="text-right tabular-nums">{p.clicks}</td><td className="text-right tabular-nums">{pct(p.clicks, p.impressions)}</td></tr>
          ))}</tbody>
        </table>
      </Card>

      <Card title="How golfers reach screens" question="Entry on every screen view: from a personalized card, a standard card, or the tab bar">
        <p className="text-sm">Personalized cards <b>{s.entries_personalized ?? 0}</b> · Standard cards <b>{s.entries_default ?? 0}</b> · Tab bar <b>{s.entries_tab_bar ?? 0}</b></p>
      </Card>

      <p className="text-xs text-slate">
        Limits: with about 30 golfers a week, these are counts to watch, not proof that personalization caused a change.
        Golf use moves with weather, season and holidays. Taps on personalized cards are discounted when profiles learn
        what each golfer uses (Phase 2), so the homepage can&apos;t promote itself.
      </p>
    </div>
  );
}
