import { Card } from "@/components/analytics/charts";
import { ClubTable, type ClubRow } from "./ClubTable";
import { ctxFrom, rpc, type Search } from "@/lib/analytics/server";

export default async function Clubs({ searchParams }: { searchParams: Search }) {
  const { period } = await ctxFrom(searchParams);
  const rows = await rpc<ClubRow[]>("analytics_clubs", { p_from: period.from, p_to: period.to });
  const w = rows[0]?.health_weights;
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-forest-900">Clubs</h1>
      <Card title="Club comparison" question="Members, activity and health over the last 28 days (the demo is left out)">
        <ClubTable rows={rows} />
      </Card>
      {w && (
        <Card title="How the health score works">
          <p className="text-sm text-slate">A rough guide for spotting a club that needs attention, out of 100. It isn&apos;t a validated prediction.</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
            <li><b>Activity ({w.activity})</b>: share of members active in the last 28 days; half the club active scores full marks.</li>
            <li><b>Retention ({w.retention})</b>: four-week retention.</li>
            <li><b>Organizers ({w.organizers})</b>: organizer work in the last 14 days (full), 28 days (half), else none.</li>
            <li><b>Adoption ({w.adoption})</b>: distinct features used in 28 days; six or more scores full.</li>
            <li><b>Reliability ({w.reliability})</b>: fewer sessions with errors; 20% or more with errors scores zero.</li>
          </ul>
          <p className="mt-2 text-xs text-slate">Clubs with under 5 members or no game in 60 days show &ldquo;insufficient data&rdquo;, so a new or off-season club isn&apos;t marked unhealthy. The weights can be changed in analytics.settings.</p>
        </Card>
      )}
    </div>
  );
}
