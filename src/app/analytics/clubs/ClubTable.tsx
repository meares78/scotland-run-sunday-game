"use client";

import { SortTable } from "@/components/analytics/SortTable";

export interface ClubRow {
  id: string; name: string; created_at: string; members: number; active: number; organizers: number; active_pct: number | null;
  games_completed: string | null; avg_participants: string | null; completion_rate: string | null; retention_4w: string | null;
  last_game: string | null; last_organizer_day: string | null; errors: string | null; onboarding: { course: boolean; first_game: boolean };
  insufficient: boolean; health: number | null; health_weights: Record<string, number>;
}
const daysAgo = (d: string | null) => (d ? Math.round((Date.now() - Date.parse(`${d}T12:00:00Z`)) / 86400000) : null);

export function ClubTable({ rows }: { rows: ClubRow[] }) {
  return <SortTable rows={rows} file="clubs" initial="members" cols={[
    { key: "name", label: "Club", value: (r) => r.name, render: (r) => <span className="font-semibold">{r.name}</span> },
    { key: "health", label: "Health", value: (r) => r.health, align: "right", render: (r) => r.insufficient ? <span className="text-xs text-slate">insufficient data</span> : <b>{Math.round(r.health ?? 0)}</b> },
    { key: "members", label: "Members", value: (r) => r.members, align: "right" },
    { key: "active", label: "Active", value: (r) => r.active, align: "right", render: (r) => <>{r.active} <span className="text-xs text-slate">{r.active_pct ?? 0}%</span></> },
    { key: "organizers", label: "Organizers", value: (r) => r.organizers, align: "right" },
    { key: "games", label: "Games", value: (r) => Number(r.games_completed ?? 0), align: "right" },
    { key: "players", label: "Players/game", value: (r) => Number(r.avg_participants ?? 0) || null, align: "right" },
    { key: "completion", label: "Completion", value: (r) => Number(r.completion_rate ?? 0) || null, align: "right", render: (r) => r.completion_rate ? `${r.completion_rate}%` : "–" },
    { key: "retention", label: "4-wk retention", value: (r) => Number(r.retention_4w ?? 0) || null, align: "right", render: (r) => r.retention_4w ? `${r.retention_4w}%` : "–" },
    { key: "last_game", label: "Last game", value: (r) => r.last_game },
    { key: "org", label: "Days since organizer", value: (r) => daysAgo(r.last_organizer_day), align: "right" },
    { key: "errors", label: "Errors", value: (r) => Number(r.errors ?? 0), align: "right" },
    { key: "onboarding", label: "Set up", value: (r) => (r.onboarding.course ? 1 : 0) + (r.onboarding.first_game ? 1 : 0),
      render: (r) => <span className="text-xs">{r.onboarding.course ? "course ✓" : "no course"} · {r.onboarding.first_game ? "played ✓" : "no game yet"}</span> },
  ]} />;
}
