"use client";

import { Sparkline } from "@/components/analytics/charts";
import { SortTable, type Col } from "@/components/analytics/SortTable";

export interface FeatureRow {
  key: string; name: string; category: string; eligibility: string; released_on: string | null; measured_by: "actions" | "views";
  eligible: number; users: number; viewers: number; interactions: number; views: number; repeat_users: number;
  prev_users: number; prev_eligible: number; first_use: string | null; weekly: number[];
}
const pct = (a: number, b: number) => (b > 0 ? Math.round((1000 * a) / b) / 10 : null);

export function FeatureTable({ rows, q }: { rows: FeatureRow[]; q: string }) {
  const cols: Col<FeatureRow>[] = [
    { key: "name", label: "Feature", value: (r) => r.name, render: (r) => <a className="font-semibold text-forest-900 underline decoration-line underline-offset-2" href={`/analytics/features/${r.key}?${q}`}>{r.name}</a> },
    { key: "category", label: "Area", value: (r) => r.category },
    { key: "eligible", label: "Eligible", value: (r) => r.eligible, align: "right", title: "Active people allowed to use it" },
    { key: "users", label: "Users", value: (r) => r.users, align: "right", render: (r) => <>{r.users}{r.measured_by === "views" && <span className="text-xs text-slate"> viewed</span>}</> },
    { key: "adoption", label: "Adoption", value: (r) => pct(r.users, r.eligible), align: "right", render: (r) => <>{pct(r.users, r.eligible) ?? "–"}{pct(r.users, r.eligible) != null && "%"}</> },
    { key: "per_user", label: "Per user", value: (r) => (r.users ? Math.round((10 * (r.measured_by === "actions" ? r.interactions : r.views)) / r.users) / 10 : null), align: "right" },
    { key: "repeat", label: "Repeat", value: (r) => pct(r.repeat_users, r.users), align: "right", render: (r) => <>{pct(r.repeat_users, r.users) ?? "–"}{pct(r.repeat_users, r.users) != null && "%"}</> },
    { key: "change", label: "vs previous", value: (r) => (r.prev_users >= 5 ? Math.round((100 * (r.users - r.prev_users)) / r.prev_users) : null), align: "right",
      render: (r) => r.prev_users >= 5 ? <span>{r.users >= r.prev_users ? "▲" : "▼"} {Math.abs(Math.round((100 * (r.users - r.prev_users)) / r.prev_users))}%</span> : <span className="text-xs text-slate">{r.prev_users} before</span> },
    { key: "trend", label: "12 weeks", value: (r) => r.weekly.reduce((a, b) => a + b, 0), render: (r) => <Sparkline values={r.weekly} label={`${r.name} users by week`} /> },
    { key: "first_use", label: "First use", value: (r) => r.first_use },
    { key: "released_on", label: "Released", value: (r) => r.released_on },
  ];
  return <SortTable rows={rows} cols={cols} initial="users" file="feature-usage" caption="Feature usage" />;
}
