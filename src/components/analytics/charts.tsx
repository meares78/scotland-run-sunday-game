/** Small, dependency-free charts drawn as SVG on the server. Every chart answers one question; hover shows values. */
import type { ReactNode } from "react";

const C = { line: "#1d5a35", soft: "#e3efe6", gold: "#c19a3b", grid: "#e4e0d5", text: "#4d5550", bad: "#b4232a" };

export function Sparkline({ values, w = 96, h = 24, label }: { values: number[]; w?: number; h?: number; label?: string }) {
  if (values.length < 2) return <span className="text-xs text-slate">–</span>;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - 2 - (v / max) * (h - 4)}`).join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label ?? `Trend: ${values.join(", ")}`}>
      <polyline points={pts} fill="none" stroke={C.line} strokeWidth="1.5" />
      <circle cx={w} cy={h - 2 - (values[values.length - 1] / max) * (h - 4)} r="2" fill={C.line} />
    </svg>
  );
}

export interface Series { name: string; values: number[]; color?: string; dashed?: boolean }
/** Line chart over labelled points, with optional release markers (index into the labels). */
export function LineChart({ labels, series, height = 180, markers = [], title }: {
  labels: string[]; series: Series[]; height?: number; markers?: { at: number; label: string }[]; title: string;
}) {
  const W = 640, H = height, L = 36, B = 22, T = 8;
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const nice = Math.ceil(max / 4) * 4 || 4;
  const x = (i: number) => L + (labels.length <= 1 ? 0 : (i / (labels.length - 1)) * (W - L - 8));
  const y = (v: number) => T + (H - T - B) * (1 - v / nice);
  const step = Math.max(1, Math.ceil(labels.length / 7));
  if (!labels.length || series.every((s) => s.values.every((v) => v === 0))) return <Empty>No activity in this period yet.</Empty>;
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={title}>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={L} x2={W - 8} y1={y(nice * f)} y2={y(nice * f)} stroke={C.grid} />
            <text x={L - 6} y={y(nice * f) + 4} textAnchor="end" fontSize="11" fill={C.text}>{Math.round(nice * f)}</text>
          </g>
        ))}
        {labels.map((l, i) => i % step === 0 && <text key={l + i} x={x(i)} y={H - 6} textAnchor="middle" fontSize="11" fill={C.text}>{l}</text>)}
        {markers.map((m) => (
          <g key={m.label + m.at}>
            <line x1={x(m.at)} x2={x(m.at)} y1={T} y2={H - B} stroke={C.gold} strokeDasharray="4 3" />
            <text x={x(m.at) + 3} y={T + 10} fontSize="10" fill={C.gold}>{m.label}</text>
          </g>
        ))}
        {series.map((s) => (
          <g key={s.name}>
            <polyline points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")} fill="none" stroke={s.color ?? C.line} strokeWidth="2" strokeDasharray={s.dashed ? "5 4" : undefined} />
            {s.values.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r={labels.length > 40 ? 0 : 3} fill={s.color ?? C.line}><title>{`${s.name}, ${labels[i]}: ${v}`}</title></circle>)}
          </g>
        ))}
      </svg>
      {series.length > 1 && (
        <figcaption className="mt-1 flex flex-wrap gap-4 text-xs text-slate">
          {series.map((s) => <span key={s.name} className="flex items-center gap-1"><svg width="18" height="6"><line x1="0" x2="18" y1="3" y2="3" stroke={s.color ?? C.line} strokeWidth="2" strokeDasharray={s.dashed ? "5 4" : undefined} /></svg>{s.name}</span>)}
        </figcaption>
      )}
    </figure>
  );
}

/** Horizontal bars: label, bar, value. */
export function Bars({ rows, unit = "", max }: { rows: { label: ReactNode; value: number; note?: string; href?: string }[]; unit?: string; max?: number }) {
  const m = Math.max(1, max ?? Math.max(0, ...rows.map((r) => r.value)));
  if (!rows.length) return <Empty>Nothing to show yet.</Empty>;
  return (
    <ul className="space-y-2">
      {rows.map((r, i) => (
        <li key={i} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-sm">
          <span className="truncate">{r.href ? <a href={r.href} className="underline decoration-line underline-offset-2 hover:text-forest-700">{r.label}</a> : r.label}</span>
          <span className="h-3 rounded-sm bg-forest-50"><span className="block h-3 rounded-sm bg-forest-700" style={{ width: `${(100 * r.value) / m}%` }} /></span>
          <span className="tabular-nums text-slate">{r.value.toLocaleString()}{unit}{r.note ? <span className="ml-1 text-xs">{r.note}</span> : null}</span>
        </li>
      ))}
    </ul>
  );
}

/** Funnel: each step's count, conversion from the previous step and from the start. */
export function Funnel({ steps }: { steps: { step: string; n: number; median_hours?: number | null }[] }) {
  const first = steps[0]?.n ?? 0;
  if (!first) return <Empty>Nobody started this journey in the period.</Empty>;
  return (
    <ol className="space-y-2">
      {steps.map((s, i) => {
        const prev = i === 0 ? s.n : steps[i - 1].n;
        const step = prev ? Math.round((100 * s.n) / prev) : 0;
        return (
          <li key={s.step} className="grid grid-cols-[minmax(0,11rem)_1fr_auto] items-center gap-3 text-sm">
            <span>{i + 1}. {s.step}</span>
            <span className="h-5 rounded-sm bg-forest-50"><span className="block h-5 rounded-sm bg-forest-700" style={{ width: `${(100 * s.n) / first}%` }} /></span>
            <span className="text-right tabular-nums">
              <b>{s.n}</b>
              {i > 0 && <span className="block text-xs text-slate">{step}% of step {i}{prev - s.n > 0 ? `, ${prev - s.n} dropped` : ""}{s.median_hours != null ? `, median ${fmtHours(s.median_hours)}` : ""}</span>}
            </span>
          </li>
        );
      })}
      <li className="pt-1 text-sm text-slate">Overall: <b className="text-charcoal">{Math.round((100 * steps[steps.length - 1].n) / first)}%</b> reach the last step.</li>
    </ol>
  );
}

export function fmtHours(h: number): string {
  if (h < 1) return `${Math.round(h * 60)} min`;
  if (h < 48) return `${Math.round(h)} h`;
  return `${Math.round(h / 24)} days`;
}

/** Cohort heatmap: rows are cohorts, columns are periods since; shading and the number both show retention. */
export function Heatmap({ rows, grain }: { rows: { cohort: string; size: number; periods: { offset: number; retained: number; mature: boolean }[] }[]; grain: "week" | "month" }) {
  if (!rows.length) return <Empty>No cohorts in this period.</Empty>;
  const cols = Math.max(...rows.map((r) => r.periods.length));
  return (
    <div className="overflow-x-auto">
      <table className="text-xs tabular-nums">
        <thead><tr className="text-slate"><th className="px-2 py-1 text-left font-semibold">{grain === "week" ? "Week of" : "Month"}</th><th className="px-2 py-1">People</th>
          {Array.from({ length: cols }, (_, i) => <th key={i} className="px-2 py-1 font-semibold">{grain === "week" ? "W" : "M"}{i}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.cohort}>
              <td className="whitespace-nowrap px-2 py-1">{r.cohort}</td>
              <td className="px-2 py-1 text-center">{r.size}</td>
              {r.periods.map((p) => {
                const pct = r.size ? Math.round((100 * p.retained) / r.size) : 0;
                return (
                  <td key={p.offset} className="px-1 py-1 text-center" title={`${p.retained} of ${r.size}${p.mature ? "" : " (period not over yet)"}`}>
                    <span className={`block min-w-10 rounded px-1 py-0.5 ${p.mature ? "" : "italic opacity-60"}`}
                      style={{ background: `rgba(29,90,53,${0.08 + (pct / 100) * 0.8})`, color: pct > 55 ? "white" : "#1f2421" }}>{pct}%{p.mature ? "" : "*"}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-slate">* The period isn&apos;t over yet, so the number can still rise.</p>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-sm text-slate">{children}</p>;
}

/** KPI card: value, change against the previous comparable period (arrow + words, not colour alone), trend, definition. */
export function Kpi({ label, value, suffix = "", prev, trend, definition, inverse = false }: {
  label: string; value: number | null | undefined; suffix?: string; prev?: number | null; trend?: number[]; definition: string; inverse?: boolean;
}) {
  const ch = value != null && prev != null && prev >= 5 ? Math.round(((value - prev) / prev) * 100) : null;
  const good = ch == null ? null : inverse ? ch < 0 : ch > 0;
  return (
    <div className="rounded-xl border border-line bg-paper p-4">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate">{label}</h3>
        <details className="relative text-xs text-slate"><summary className="cursor-pointer list-none rounded-full border border-line px-1.5" aria-label={`How ${label} is measured`}>?</summary>
          <p className="absolute right-0 z-10 mt-1 w-64 rounded-lg border border-line bg-paper p-3 shadow-lg">{definition}</p></details>
      </div>
      <p className="mt-1 font-display text-3xl tabular-nums text-forest-900">{value == null ? "–" : value.toLocaleString()}{value == null ? "" : suffix}</p>
      <div className="mt-1 flex items-end justify-between gap-2">
        <p className="text-xs text-slate">
          {ch == null ? (prev == null ? "no earlier data" : `was ${prev.toLocaleString()}${suffix}`)
            : <span className={good ? "text-forest-700" : "text-birdie"}>{ch > 0 ? "▲" : ch < 0 ? "▼" : "■"} {Math.abs(ch)}% {ch > 0 ? "up" : ch < 0 ? "down" : "flat"}</span>}
          {ch != null && <span> vs previous</span>}
        </p>
        {trend && <Sparkline values={trend} label={`${label} by week`} />}
      </div>
    </div>
  );
}

export function Card({ title, question, children, action }: { title: string; question?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-paper p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-forest-900">{title}</h2>
          {question && <p className="text-xs text-slate">{question}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
