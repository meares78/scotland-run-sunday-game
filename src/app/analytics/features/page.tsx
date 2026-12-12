import { Card } from "@/components/analytics/charts";
import { FeatureTable, type FeatureRow } from "./FeatureTable";
import { ctxFrom, rpc, type Search } from "@/lib/analytics/server";
import { METRIC_HELP } from "@/lib/analytics/metrics";

export default async function Features({ searchParams }: { searchParams: Search }) {
  const { period, club, q } = await ctxFrom(searchParams);
  const rows = await rpc<FeatureRow[]>("analytics_features", { p_from: period.from, p_to: period.to, p_club: club });
  const pts = rows.filter((r) => r.eligible > 0 && r.users > 0).map((r) => ({
    key: r.key, name: r.name, adoption: (100 * r.users) / r.eligible, freq: (r.measured_by === "actions" ? r.interactions : r.views) / r.users }));
  const maxF = Math.max(2, ...pts.map((p) => p.freq));
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-forest-900">Feature usage <span className="text-base font-normal text-slate">· {period.label}</span></h1>
      <Card title="Every feature" question="Who could use it, who did, and do they come back to it?">
        <FeatureTable rows={rows} q={q} />
        <p className="mt-3 text-xs text-slate"><b>Adoption:</b> {METRIC_HELP.adoption} <b>Repeat:</b> {METRIC_HELP.repeat} Features with no action to count (screens you read) are measured by viewers.</p>
      </Card>
      <Card title="Where each feature stands" question="Adoption across the bottom, how often users use it going up">
        {pts.length < 2 ? <p className="text-sm text-slate">Needs at least two features with use in this period.</p> : (
          <svg viewBox="0 0 640 340" className="h-auto w-full" role="img" aria-label="Feature adoption against frequency">
            <rect x="40" y="10" width="290" height="140" fill="#f1f7f2" /><rect x="330" y="10" width="300" height="140" fill="#e3efe6" />
            <rect x="40" y="150" width="290" height="150" fill="#faf7f0" /><rect x="330" y="150" width="300" height="150" fill="#f6ecd2" />
            <text x="48" y="26" fontSize="11" fill="#4d5550">Niche but loved: few use it, they use it a lot</text>
            <text x="338" y="26" fontSize="11" fill="#4d5550">Core: most eligible people, often</text>
            <text x="48" y="292" fontSize="11" fill="#4d5550">Overlooked: worth a look or a nudge</text>
            <text x="338" y="292" fontSize="11" fill="#4d5550">Tried, not kept: wide reach, little repeat</text>
            <line x1="40" y1="300" x2="630" y2="300" stroke="#4d5550" /><line x1="40" y1="10" x2="40" y2="300" stroke="#4d5550" />
            <text x="335" y="325" fontSize="11" textAnchor="middle" fill="#4d5550">Adoption (% of eligible) →</text>
            <text x="14" y="160" fontSize="11" textAnchor="middle" fill="#4d5550" transform="rotate(-90 14 160)">Uses per user →</text>
            {pts.map((p) => {
              const x = 40 + (Math.min(100, p.adoption) / 100) * 590, y = 300 - (p.freq / maxF) * 285;
              return <a key={p.key} href={`/analytics/features/${p.key}?${q}`}><circle cx={x} cy={y} r="5" fill="#1d5a35"><title>{`${p.name}: ${p.adoption.toFixed(0)}% adoption, ${p.freq.toFixed(1)} per user`}</title></circle>
                <text x={x + 7} y={y + 4} fontSize="11" fill="#1f2421">{p.name}</text></a>;
            })}
          </svg>
        )}
      </Card>
    </div>
  );
}
