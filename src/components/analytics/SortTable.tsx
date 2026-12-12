"use client";

import { useMemo, useState, type ReactNode } from "react";

export interface Col<R> { key: string; label: string; value: (r: R) => string | number | null; render?: (r: R) => ReactNode; align?: "right"; title?: string }

/** A sortable table with a CSV download of exactly what's shown. */
export function SortTable<R>({ rows, cols, initial, file, caption }: { rows: R[]; cols: Col<R>[]; initial?: string; file: string; caption?: string }) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({ key: initial ?? cols[0].key, dir: -1 });
  const sorted = useMemo(() => {
    const col = cols.find((c) => c.key === sort.key) ?? cols[0];
    return [...rows].sort((a, b) => {
      const x = col.value(a), y = col.value(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
  }, [rows, cols, sort]);
  const csv = () => {
    const esc = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const text = [cols.map((c) => esc(c.label)).join(","), ...sorted.map((r) => cols.map((c) => esc(c.value(r))).join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
    a.download = `${file}.csv`;
    a.click();
  };
  if (!rows.length) return <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-sm text-slate">Nothing to show for this period.</p>;
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead>
            <tr className="border-b border-line text-left text-xs text-slate">
              {cols.map((c) => (
                <th key={c.key} scope="col" className={`whitespace-nowrap px-2 py-2 font-semibold ${c.align === "right" ? "text-right" : ""}`} title={c.title}
                  aria-sort={sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
                  <button className="hover:text-forest-900" onClick={() => setSort({ key: c.key, dir: sort.key === c.key ? (-sort.dir as 1 | -1) : -1 })}>
                    {c.label}{sort.key === c.key ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r, i) => (
              <tr key={i} className="border-b border-line/60 last:border-0">
                {cols.map((c) => <td key={c.key} className={`px-2 py-2 ${c.align === "right" ? "text-right tabular-nums" : ""}`}>{c.render ? c.render(r) : c.value(r) ?? "–"}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button onClick={csv} className="mt-2 text-xs font-semibold text-forest-700 underline">Download CSV</button>
    </div>
  );
}
