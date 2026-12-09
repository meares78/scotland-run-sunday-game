"use client";

import Link from "next/link";
import { useState } from "react";

type Row = { id: string; name: string; search?: string; email: string; detail: string; admin: boolean; missing: boolean };

export function GolferSearch({ rows }: { rows: Row[] }) {
  const [q, setQ] = useState("");
  const shown = rows.filter((r) => `${r.name} ${r.search ?? ""} ${r.email}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="space-y-3">
      <input className="field" type="search" placeholder="Search by name or email" aria-label="Search golfers" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="card divide-y divide-line">
        {shown.map((r) => (
          <li key={r.id}>
            <Link href={`/admin/golfers/${r.id}`} className="flex min-h-14 items-center justify-between gap-3 px-4 py-2">
              <span className="min-w-0">
                <span className="block truncate font-semibold">
                  {r.name}
                  {r.admin && <span className="ml-2 pill bg-forest-100 text-forest-800">Admin</span>}
                  {r.missing && <span className="ml-2 pill bg-gold-100 text-forest-950">Incomplete</span>}
                </span>
                <span className="block truncate text-xs text-slate">{r.detail || r.email}</span>
              </span>
              <span aria-hidden className="text-slate">›</span>
            </Link>
          </li>
        ))}
        {shown.length === 0 && <li className="p-4 text-slate">No golfers match “{q}”.</li>}
      </ul>
    </div>
  );
}
