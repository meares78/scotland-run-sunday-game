"use client";

import { SortTable } from "@/components/analytics/SortTable";
import type { Health } from "./page";

const s = (ms: number | null) => (ms == null ? "–" : `${(ms / 1000).toFixed(1)}s`);

export function ErrorTable({ rows }: { rows: Health["errors"] }) {
  return <SortTable rows={rows} file="errors" initial="n" cols={[
    { key: "message", label: "Error", value: (r) => r.message, render: (r) => <span className="font-mono text-xs">{r.kind}: {r.message}</span> },
    { key: "screen", label: "Screen", value: (r) => r.screen },
    { key: "n", label: "Count", value: (r) => r.n, align: "right" },
    { key: "users", label: "People", value: (r) => r.users, align: "right" },
    { key: "versions", label: "Versions", value: (r) => r.versions.filter(Boolean).join(" ") },
    { key: "last", label: "Last seen", value: (r) => r.last?.slice(0, 16).replace("T", " ") },
  ]} />;
}
export function VersionTable({ rows }: { rows: Health["by_version"] }) {
  return <SortTable rows={rows} file="versions" initial="version" cols={[
    { key: "version", label: "Version", value: (r) => r.version },
    { key: "sessions", label: "Sessions", value: (r) => r.sessions, align: "right" },
    { key: "errors", label: "Errors", value: (r) => r.errors, align: "right" },
    { key: "load", label: "Load p75", value: (r) => r.load_p75, align: "right", render: (r) => s(r.load_p75) },
    { key: "save", label: "Save p75", value: (r) => r.save_p75, align: "right", render: (r) => s(r.save_p75) },
  ]} />;
}
export function PlatformTable({ rows }: { rows: Health["by_platform"] }) {
  return <SortTable rows={rows} file="platforms" initial="sessions" cols={[
    { key: "device", label: "Device", value: (r) => [r.device, r.os, r.browser].filter(Boolean).join(" · ") || "unknown" },
    { key: "sessions", label: "Sessions", value: (r) => r.sessions, align: "right" },
    { key: "errors", label: "Errors", value: (r) => r.errors, align: "right" },
    { key: "load", label: "Load p75", value: (r) => r.load_p75, align: "right", render: (r) => s(r.load_p75) },
  ]} />;
}
