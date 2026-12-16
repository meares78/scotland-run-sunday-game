"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { RANGES } from "@/lib/analytics/period";

const TABS = [
  ["/analytics", "Overview"], ["/analytics/intelligence", "Product Intelligence"], ["/analytics/features", "Feature usage"], ["/analytics/journeys", "Journeys"], ["/analytics/retention", "Retention"],
  ["/analytics/health", "Product health"], ["/analytics/clubs", "Clubs"], ["/analytics/users", "User explorer"], ["/analytics/insights", "Insights"], ["/analytics/personalization", "Personalization"],
  ["/analytics/quality", "Data quality"], ["/analytics/manage", "Manage"],
] as const;

/** Tabs that keep the current filters. */
export function AnalyticsNav() {
  const path = usePathname();
  const sp = useSearchParams();
  const keep = new URLSearchParams();
  for (const k of ["range", "from", "to", "club"]) { const v = sp.get(k); if (v) keep.set(k, v); }
  const q = keep.toString() ? `?${keep}` : "";
  return (
    <nav aria-label="Analytics" className="mx-auto max-w-6xl overflow-x-auto px-2">
      <ul className="flex gap-1 whitespace-nowrap text-sm">
        {TABS.map(([href, label]) => {
          const on = href === "/analytics" ? path === href : path.startsWith(href);
          return (
            <li key={href}>
              <Link href={href + q} aria-current={on ? "page" : undefined}
                className={`block rounded-t-lg px-3 py-2 ${on ? "bg-cream font-semibold text-forest-900" : "text-forest-100 hover:text-white"}`}>{label}</Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Period and club. Changes go into the address, so they carry across tabs and can be shared. */
export function Filters({ clubs }: { clubs: { id: string; name: string }[] }) {
  const sp = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const set = (k: string, v: string) => {
    const q = new URLSearchParams(sp.toString());
    if (v) q.set(k, v); else q.delete(k);
    if (k === "range" && v !== "custom") { q.delete("from"); q.delete("to"); }
    router.push(`${path}?${q}`);
  };
  const range = sp.get("range") ?? "30d";
  if (path.startsWith("/analytics/intelligence")) return null;   // weekly review has its own fixed Mon–Mon weeks
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-paper p-3 text-sm">
      <label className="flex flex-col gap-1"><span className="text-xs font-semibold text-slate">Period</span>
        <select className="rounded-lg border border-line bg-paper px-2 py-1.5" value={range} onChange={(e) => set("range", e.target.value)}>
          {RANGES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
        </select></label>
      {range === "custom" && (
        <>
          <label className="flex flex-col gap-1"><span className="text-xs font-semibold text-slate">From</span>
            <input type="date" className="rounded-lg border border-line px-2 py-1" defaultValue={sp.get("from") ?? ""} onChange={(e) => set("from", e.target.value)} /></label>
          <label className="flex flex-col gap-1"><span className="text-xs font-semibold text-slate">To</span>
            <input type="date" className="rounded-lg border border-line px-2 py-1" defaultValue={sp.get("to") ?? ""} onChange={(e) => set("to", e.target.value)} /></label>
        </>
      )}
      <label className="flex flex-col gap-1"><span className="text-xs font-semibold text-slate">Club</span>
        <select className="rounded-lg border border-line bg-paper px-2 py-1.5" value={sp.get("club") ?? ""} onChange={(e) => set("club", e.target.value)}>
          <option value="">All clubs</option>
          {clubs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></label>
      <p className="text-xs text-slate">Compared with the previous period of the same length.</p>
    </div>
  );
}
