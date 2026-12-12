import { Card } from "@/components/analytics/charts";
import { rpc, type Search } from "@/lib/analytics/server";
import { InternalToggle } from "./InternalToggle";

interface Hit { user_key: string; name: string; clubs: string[] | null }
interface Detail {
  name: string; registered: string; first_activity: string | null; last_activity: string | null; clubs: { club: string; role: string; joined: string; status: string }[];
  sessions: number; active_days: number; active_minutes: number | null; games_played: number; games_organized: number;
  features: { feature: string; uses: number; views: number; last: string }[]; segment: string;
  timeline: { at: string; event: string; screen: string | null; feature: string | null; source: string }[];
  errors: { at: string; kind: string; message: string; screen: string | null }[]; internal: boolean;
}
const t = (s: string) => new Date(s).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Support and troubleshooting only. Every search and every golfer opened is logged. */
export default async function Users({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const term = typeof sp.find === "string" ? sp.find : "";
  const key = typeof sp.u === "string" && /^[0-9a-f-]{36}$/.test(sp.u) ? sp.u : null;
  const hits = term ? await rpc<Hit[]>("analytics_user_search", { p_q: term }) : [];
  const d = key ? await rpc<Detail>("analytics_user_detail", { p_user_key: key }) : null;
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-forest-900">User explorer</h1>
      <p className="text-sm text-slate">For helping a golfer or chasing a bug. Analytics stores golfers by a random key; names come from the app only when you look someone up here, and every look is logged.</p>
      <form className="flex gap-2"><input name="find" defaultValue={term} placeholder="Golfer name" className="w-64 rounded-lg border border-line px-3 py-2" /><button className="rounded-lg bg-forest-700 px-4 font-semibold text-white">Find</button></form>
      {term && (
        <Card title={`${hits.length} match${hits.length === 1 ? "" : "es"}`}>
          <ul className="divide-y divide-line text-sm">{hits.map((h) => <li key={h.user_key} className="py-2"><a className="font-semibold underline" href={`?u=${h.user_key}`}>{h.name}</a> <span className="text-slate">{(h.clubs ?? []).join(", ")}</span></li>)}</ul>
        </Card>
      )}
      {d && key && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title={d.name} question={`${d.segment}${d.internal ? " · left out of reports" : ""}`}>
            <dl className="space-y-1 text-sm">
              {[["Account created", d.registered?.slice(0, 10)], ["First active", d.first_activity], ["Last active", d.last_activity], ["Sessions", d.sessions], ["Active days", d.active_days],
                ["Active minutes", d.active_minutes ?? 0], ["Games played", d.games_played], ["Games organized", d.games_organized]]
                .map(([l, v]) => <div key={l as string} className="flex justify-between"><dt className="text-slate">{l}</dt><dd className="font-semibold">{v ?? "–"}</dd></div>)}
            </dl>
            <h3 className="mt-3 text-sm font-semibold">Clubs</h3>
            <ul className="text-sm">{d.clubs.map((c) => <li key={c.club}>{c.club} · {c.role}{c.status !== "active" ? ` · ${c.status}` : ""}</li>)}</ul>
            <InternalToggle userKey={key} internal={d.internal} />
          </Card>
          <Card title="Features used">
            <ul className="space-y-1 text-sm">{d.features.map((f) => <li key={f.feature} className="flex justify-between"><span>{f.feature}</span><span className="text-slate">{f.uses} uses · {f.views} views · {f.last}</span></li>)}</ul>
            {d.errors.length > 0 && <><h3 className="mt-3 text-sm font-semibold">Recent errors</h3>
              <ul className="space-y-1 font-mono text-xs">{d.errors.map((e, i) => <li key={i}>{t(e.at)} {e.screen ?? ""} {e.kind}: {e.message}</li>)}</ul></>}
          </Card>
          <Card title="Recent activity">
            <ol className="max-h-96 space-y-1 overflow-auto text-xs">{d.timeline.map((e, i) => <li key={i} className="flex justify-between gap-2"><span>{e.event.replaceAll("_", " ")}{e.screen ? ` · ${e.screen}` : ""}</span><span className="whitespace-nowrap text-slate">{t(e.at)}</span></li>)}</ol>
          </Card>
        </div>
      )}
    </div>
  );
}
