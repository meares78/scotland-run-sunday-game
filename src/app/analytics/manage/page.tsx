import { Card } from "@/components/analytics/charts";
import { rpc } from "@/lib/analytics/server";
import { saveRelease } from "./actions";
import { Backfill, Decide, Tokens } from "./Forms";

interface Lists {
  tokens: { id: string; name: string; scopes: string[]; created_at: string; last_used_at: string | null; revoked_at: string | null }[];
  recommendations: { id: string; created_at: string; source: string; title: string; problem: string | null; hypothesis: string | null; proposed_change: string | null;
    success_metric: string | null; guardrail_metrics: string[]; status: string; decision_reason: string | null; branch: string | null; pull_request: string | null; evaluation: unknown }[];
  releases: { id: string; name: string; feature_key: string | null; released_on: string; app_version: string | null; primary_metric: string | null; target: string | null }[];
  features: { key: string; name: string }[];
  metrics: { key: string; name: string }[];
  internal: number;
  settings: { backfilled_at: string | null; environment: string };
}

export default async function Manage() {
  const d = await rpc<Lists>("analytics_admin_lists");
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-forest-900">Manage</h1>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="History" question="Fill in games, scores, cards and bets from before tracking started">
          <p className="text-sm text-slate">{d.settings.backfilled_at ? `Last filled in ${d.settings.backfilled_at.slice(0, 16).replace("T", " ")}.` : "Not filled in yet."} Safe to run again: it never adds the same record twice. Screen views and time spent can&apos;t be rebuilt and aren&apos;t.</p>
          <Backfill />
          <p className="mt-3 text-xs text-slate">People left out of reports: {d.internal}. Mark testers (and yourself, if you like) from the User explorer.</p>
        </Card>
        <Card title="Record a release" question="Shows on trend charts and enables before/after comparisons">
          <form action={async (f) => { "use server"; await saveRelease(f); }} className="grid gap-2 text-sm">
            <input name="name" required placeholder="Name, e.g. Per-tee handicaps" className="rounded-lg border border-line px-3 py-2" />
            <div className="grid grid-cols-2 gap-2">
              <input name="released_on" type="date" required className="rounded-lg border border-line px-3 py-2" />
              <input name="app_version" placeholder="Version / commit" className="rounded-lg border border-line px-3 py-2" />
            </div>
            <select name="feature_key" className="rounded-lg border border-line px-3 py-2"><option value="">Feature (optional)</option>{d.features.map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}</select>
            <select name="primary_metric" className="rounded-lg border border-line px-3 py-2"><option value="">Success metric (optional)</option>{d.metrics.map((m) => <option key={m.key} value={m.key}>{m.name}</option>)}</select>
            <fieldset className="rounded-lg border border-line p-2"><legend className="px-1 text-xs text-slate">Guardrail metrics</legend>
              <div className="flex flex-wrap gap-x-3">{d.metrics.filter((m) => ["error_rate", "score_failure_rate", "completion_rate", "retention_4w"].includes(m.key)).map((m) =>
                <label key={m.key} className="flex items-center gap-1"><input type="checkbox" name="guardrail_metrics" value={m.key} />{m.name}</label>)}</div></fieldset>
            <input name="target" placeholder="Target, e.g. 60% adoption in 4 weeks" className="rounded-lg border border-line px-3 py-2" />
            <input name="eligible" placeholder="Who it's for, e.g. all clubs, admins" className="rounded-lg border border-line px-3 py-2" />
            <textarea name="description" placeholder="What changed" className="rounded-lg border border-line px-3 py-2" />
            <button className="rounded-lg bg-forest-700 px-4 py-2 font-semibold text-white">Save release</button>
          </form>
          {d.releases.length > 0 && <ul className="mt-3 text-sm">{d.releases.map((r) => <li key={r.id}>{r.released_on}: <b>{r.name}</b>{r.target ? ` · target ${r.target}` : ""}</li>)}</ul>}
        </Card>
      </div>
      <Card title="Recommendations" question="Product ideas (yours or, later, an AI agent's), your decision and why, and what happened">
        {d.recommendations.length === 0 ? <p className="text-sm text-slate">None yet. A future weekly routine can propose them through the API; only you can approve, reject, modify or defer.</p> : (
          <ul className="divide-y divide-line">{d.recommendations.map((r) => (
            <li key={r.id} className="py-3 text-sm">
              <p className="text-xs text-slate">{r.created_at.slice(0, 10)} · from {r.source} · <b>{r.status}</b>{r.success_metric ? ` · success: ${r.success_metric}` : ""}</p>
              <p className="font-semibold">{r.title}</p>
              {r.problem && <p>{r.problem}</p>}
              {r.proposed_change && <p className="text-slate">Proposed: {r.proposed_change}</p>}
              {r.decision_reason && <p className="text-slate">Decision: {r.decision_reason}{r.branch ? ` · branch ${r.branch}` : ""}{r.pull_request ? ` · ${r.pull_request}` : ""}</p>}
              <Decide id={r.id} />
            </li>))}</ul>
        )}
      </Card>
      <Card title="API access" question="Read-only keys for scheduled reports and a future AI agent. Never database access.">
        <Tokens tokens={d.tokens} />
      </Card>
    </div>
  );
}
