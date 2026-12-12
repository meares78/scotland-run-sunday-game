import { notFound } from "next/navigation";
import { Bars, Card, LineChart } from "@/components/analytics/charts";
import { ctxFrom, rpc, type Search } from "@/lib/analytics/server";

interface Detail {
  feature: { key: string; name: string; category: string; eligibility: string; released_on: string | null; description: string; use_events: string[]; view_screens: string[] };
  weekly: { week: string; eligible: number; users: number; first_time: number; uses: number; views: number }[];
  by_club: { club: string; users: number }[]; by_role: { role: string; users: number }[]; by_device: { device: string; users: number }[];
  errors: number; median_days_to_first_use: number | null;
  release_compare: { before_users: number; after_users: number; after_days_available: number } | null;
  releases: { name: string; released_on: string }[];
}
const ELIG: Record<string, string> = { member: "every active member", organizer: "club admins and assigned organizers", admin: "club admins", platform: "the platform owner",
  bets: "members of clubs with side bets on", team_bets: "members of clubs with team bets on", season: "members of clubs with season standings on", exchange: "members of clubs with the exchange on" };

export default async function FeatureDetail({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Search }) {
  const { key } = await params;
  const { period, club, q } = await ctxFrom(searchParams);
  let d: Detail;
  try { d = await rpc<Detail>("analytics_feature_detail", { p_feature: key, p_from: period.from, p_to: period.to, p_club: club }); } catch { notFound(); }
  const f = d.feature;
  const labels = d.weekly.map((w) => w.week.slice(5));
  const markers = d.releases.map((r) => ({ at: d.weekly.findIndex((w) => w.week >= r.released_on.slice(0, 10)), label: r.name })).filter((m) => m.at >= 0);
  const byAction = f.use_events.length > 0;
  return (
    <div className="space-y-4">
      <a href={`/analytics/features?${q}`} className="text-sm text-forest-700 underline">← All features</a>
      <h1 className="font-display text-2xl text-forest-900">{f.name}</h1>
      <p className="text-sm text-slate">{f.description} Eligible: {ELIG[f.eligibility]}. Counted as used when: {byAction ? f.use_events.join(", ").replaceAll("_", " ") : `someone opens ${f.view_screens.join(" or ")}`}.</p>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Adoption by week" question="What share of eligible active people used it?">
          <LineChart title="Adoption by week" labels={labels} markers={markers}
            series={[{ name: "Adoption %", values: d.weekly.map((w) => (w.eligible ? Math.round((100 * w.users) / w.eligible) : 0)) }]} />
        </Card>
        <Card title="Usage by week" question="New users versus people coming back">
          <LineChart title="First-time and repeat users by week" labels={labels} markers={markers}
            series={[{ name: "Repeat users", values: d.weekly.map((w) => w.users - w.first_time) }, { name: "First-time users", values: d.weekly.map((w) => w.first_time), color: "#c19a3b", dashed: true }]} />
        </Card>
        <Card title="By club"><Bars rows={d.by_club.map((x) => ({ label: x.club, value: x.users }))} /></Card>
        <Card title="By role and device">
          <Bars rows={d.by_role.map((x) => ({ label: x.role, value: x.users }))} />
          <div className="mt-4"><Bars rows={d.by_device.map((x) => ({ label: x.device, value: x.users }))} /></div>
        </Card>
      </div>
      <Card title="Signals">
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-slate">Errors on this feature</dt><dd className="text-lg font-semibold">{d.errors}</dd></div>
          <div><dt className="text-slate">Median days from joining to first use</dt><dd className="text-lg font-semibold">{d.median_days_to_first_use ?? "–"}</dd></div>
          <div><dt className="text-slate">Since release</dt><dd>{d.release_compare ? <>{d.release_compare.before_users} users in the 28 days before, {d.release_compare.after_users} in the {d.release_compare.after_days_available} days after.
            <span className="block text-xs text-slate">Before and after is not proof the release caused the change: seasons and game schedules move these numbers too.</span></> : "No release date recorded."}</dd></div>
        </dl>
      </Card>
    </div>
  );
}
