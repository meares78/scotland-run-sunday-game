"use client";

import { useState, useTransition } from "react";
import { courseProblems, STATUS_LABEL, type CourseEdit, type TeeEdit } from "@/lib/courseEdit";
import { saveCourseDraft } from "../actions";
import { HoleOptionsEditor } from "./HoleOptionsEditor";

const num = (s: string) => (s.trim() === "" ? NaN : Number(s));
const show = (n: number | null) => (n == null || Number.isNaN(n) || n === 0 ? "" : String(n));
const small = "w-full min-h-11 rounded-lg border border-line bg-paper px-1 text-center text-base focus:border-forest-700 focus:outline-none";

/** The draft editor: course details, 18 holes, and the tees. Saves the whole draft at once. */
export function CourseEditor({ versionId, initial }: { versionId: string; initial: CourseEdit }) {
  const [c, setC] = useState<CourseEdit>(initial);
  const [women, setWomen] = useState(initial.holes.some((h) => h.si_women != null));
  const [openYards, setOpenYards] = useState<number | null>(null);
  const [openSi, setOpenSi] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const setHole = (i: number, k: "par" | "si_men" | "si_women", v: number | null) =>
    setC({ ...c, holes: c.holes.map((h, j) => (j === i ? { ...h, [k]: v } : h)) });
  const setTee = (i: number, t: Partial<TeeEdit>) => setC({ ...c, tees: c.tees.map((x, j) => (j === i ? { ...x, ...t } : x)) });
  const moveTee = (i: number, d: -1 | 1) => {
    const tees = [...c.tees]; [tees[i], tees[i + d]] = [tees[i + d], tees[i]]; setC({ ...c, tees });
  };
  const par = (from: number, to: number) => c.holes.slice(from, to).reduce((a, h) => a + (h.par || 0), 0);
  const edit: CourseEdit = { ...c, holes: c.holes.map((h) => ({ ...h, si_women: women ? h.si_women : null })) };
  const problems = courseProblems(edit);

  const save = () => start(async () => {
    setMsg(null);
    const r = await saveCourseDraft(versionId, edit);
    setMsg(r.ok ? { ok: true, text: r.message ?? "Saved." } : { ok: false, text: r.error });
  });

  return (
    <div className="space-y-4">
      <section className="card space-y-3 p-4">
        <h2 className="font-semibold text-forest-900">Course</h2>
        <label className="block"><span className="label">Name</span>
          <input className="field" maxLength={80} value={c.course.name} onChange={(e) => setC({ ...c, course: { ...c.course, name: e.target.value } })} /></label>
        <div className="grid grid-cols-[1fr_6rem] gap-2">
          <label className="block"><span className="label">Town</span>
            <input className="field" value={c.course.city} onChange={(e) => setC({ ...c, course: { ...c.course, city: e.target.value } })} /></label>
          <label className="block"><span className="label">State</span>
            <input className="field" maxLength={20} value={c.course.state} onChange={(e) => setC({ ...c, course: { ...c.course, state: e.target.value } })} /></label>
        </div>
        <label className="block"><span className="label">Checked against the scorecard?</span>
          <select className="field" value={c.status} onChange={(e) => setC({ ...c, status: e.target.value as CourseEdit["status"] })}>
            {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></label>
      </section>

      <section className="card space-y-3 p-4">
        <div className="flex items-baseline justify-between">
          <h2 className="font-semibold text-forest-900">Holes</h2>
          <span className="text-sm text-slate">Out {par(0, 9)} · In {par(9, 18)} · Par {par(0, 18)}</span>
        </div>
        <p className="text-sm text-slate">Stroke index: 1 is the hardest hole, 18 the easiest. Each number once.</p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-5" checked={women} onChange={(e) => setWomen(e.target.checked)} />
          Women&apos;s stroke index is different
        </label>
        <div className={`grid gap-x-2 gap-y-1.5 text-sm ${women ? "grid-cols-[2.5rem_1fr_1fr_1fr]" : "grid-cols-[2.5rem_1fr_1fr]"}`}>
          <span className="font-semibold text-slate">Hole</span><span className="text-center font-semibold text-slate">Par</span>
          <span className="text-center font-semibold text-slate">{women ? "SI men" : "Stroke index"}</span>
          {women && <span className="text-center font-semibold text-slate">SI women</span>}
          {c.holes.map((h, i) => (
            <div key={h.hole} className="contents">
              <span className={`self-center font-semibold ${i === 9 ? "border-t border-line pt-1.5" : ""}`}>{h.hole}</span>
              <input aria-label={`Hole ${h.hole} par`} className={small} inputMode="numeric" value={show(h.par)} onChange={(e) => setHole(i, "par", num(e.target.value))} />
              <input aria-label={`Hole ${h.hole} stroke index`} className={small} inputMode="numeric" value={show(h.si_men)} onChange={(e) => setHole(i, "si_men", num(e.target.value))} />
              {women && <input aria-label={`Hole ${h.hole} women's stroke index`} className={small} inputMode="numeric" value={show(h.si_women)}
                onChange={(e) => setHole(i, "si_women", e.target.value.trim() === "" ? null : num(e.target.value))} />}
            </div>
          ))}
        </div>
      </section>

      <HoleOptionsEditor value={c.hole_options} onChange={(hole_options) => setC((x) => ({ ...x, hole_options }))} />

      <section className="space-y-3">
        <h2 className="px-1 font-semibold text-forest-900">Tees</h2>
        {c.tees.map((t, i) => (
          <div key={i} className="card space-y-3 p-4">
            <div className="grid grid-cols-[1fr_7rem] gap-2">
              <label className="block"><span className="label">Name</span>
                <input className="field" maxLength={30} value={t.name} onChange={(e) => setTee(i, { name: e.target.value })} /></label>
              <label className="block"><span className="label">For</span>
                <select className="field" value={t.gender} onChange={(e) => setTee(i, { gender: e.target.value as "M" | "F" })}>
                  <option value="M">Men</option><option value="F">Women</option>
                </select></label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block"><span className="label">Course rating</span>
                <input className="field" inputMode="decimal" value={show(t.rating)} onChange={(e) => setTee(i, { rating: num(e.target.value) })} /></label>
              <label className="block"><span className="label">Slope</span>
                <input className="field" inputMode="numeric" value={show(t.slope)} onChange={(e) => setTee(i, { slope: num(e.target.value) })} /></label>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-5" checked={t.verified} onChange={(e) => setTee(i, { verified: e.target.checked })} />
              Checked against the scorecard
            </label>
            <button type="button" className="text-sm font-semibold text-forest-700" onClick={() => setOpenYards(openYards === i ? null : i)}>
              Yardage: {t.yards.length ? `${t.yards.reduce((a, b) => a + (b || 0), 0).toLocaleString("en-US")} yds` : "not entered"} {openYards === i ? "▲" : "▼"}
            </button>
            {openYards === i && (
              <div className="space-y-2">
                {t.yards.length === 0 ? (
                  <button type="button" className="btn-outline w-full" onClick={() => setTee(i, { yards: Array(18).fill(NaN) })}>Enter yardage hole by hole</button>
                ) : (
                  <>
                    <div className="grid grid-cols-6 gap-1.5 text-center text-xs text-slate">
                      {t.yards.map((y, h) => (
                        <label key={h}>{h + 1}
                          <input aria-label={`${t.name} hole ${h + 1} yards`} className={small} inputMode="numeric" value={show(y)}
                            onChange={(e) => setTee(i, { yards: t.yards.map((x, k) => (k === h ? num(e.target.value) : x)) })} />
                        </label>
                      ))}
                    </div>
                    <button type="button" className="text-sm text-slate underline" onClick={() => setTee(i, { yards: [] })}>Clear yardage</button>
                  </>
                )}
              </div>
            )}
            <button type="button" className="block text-sm font-semibold text-forest-700" onClick={() => setOpenSi(openSi === i ? null : i)}>
              Hole handicaps: {t.si?.length ? "own row for these tees" : "same as the course"} {openSi === i ? "▲" : "▼"}
            </button>
            {openSi === i && (
              <div className="space-y-2">
                {!t.si?.length ? (
                  <>
                    <p className="text-sm text-slate">Only if the scorecard prints a different handicap row for these tees. Golfers on these tees get their strokes by this row.</p>
                    <button type="button" className="btn-outline w-full" onClick={() => setTee(i, { si: Array(18).fill(NaN) })}>Enter hole handicaps for these tees</button>
                  </>
                ) : (
                  <>
                    <div className="grid grid-cols-6 gap-1.5 text-center text-xs text-slate">
                      {t.si.map((v, h) => (
                        <label key={h}>{h + 1}
                          <input aria-label={`${t.name} hole ${h + 1} handicap`} className={small} inputMode="numeric" value={show(v)}
                            onChange={(e) => setTee(i, { si: t.si!.map((x, k) => (k === h ? num(e.target.value) : x)) })} />
                        </label>
                      ))}
                    </div>
                    <button type="button" className="text-sm text-slate underline" onClick={() => setTee(i, { si: [] })}>Use the course&apos;s row instead</button>
                  </>
                )}
              </div>
            )}
            <div className="flex gap-2 border-t border-line pt-3 text-sm">
              <button type="button" className="btn-quiet min-h-10 px-3" disabled={i === 0} onClick={() => moveTee(i, -1)} aria-label="Move up">↑</button>
              <button type="button" className="btn-quiet min-h-10 px-3" disabled={i === c.tees.length - 1} onClick={() => moveTee(i, 1)} aria-label="Move down">↓</button>
              <button type="button" className="btn-quiet ml-auto min-h-10 px-3 text-birdie" onClick={() => setC({ ...c, tees: c.tees.filter((_, j) => j !== i) })}>Remove</button>
            </div>
          </div>
        ))}
        <button type="button" className="btn-outline w-full"
          onClick={() => setC({ ...c, tees: [...c.tees, { name: "", gender: "M", rating: NaN, slope: NaN, verified: false, yards: [], si: [] }] })}>
          + Add a set of tees
        </button>
      </section>

      <div className="sticky bottom-20 z-10 space-y-2 rounded-2xl bg-paper/95 p-3 shadow-lg ring-1 ring-line backdrop-blur">
        {problems.length > 0 && <p className="text-sm text-birdie">{problems[0]}{problems.length > 1 ? ` (+${problems.length - 1} more)` : ""}</p>}
        {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm font-semibold ${msg.ok ? "text-forest-700" : "text-birdie"}`}>{msg.ok ? "✓ " : ""}{msg.text}</p>}
        <button className="btn-primary w-full" disabled={pending || problems.length > 0} onClick={save}>{pending ? "Saving…" : "Save draft"}</button>
      </div>
    </div>
  );
}
