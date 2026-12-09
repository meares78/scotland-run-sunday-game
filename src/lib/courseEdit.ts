/** Course editing: the shape the editor works with, light checks, and a change list in words. */
export interface HoleEdit { hole: number; par: number; si_men: number; si_women: number | null }
export interface TeeEdit { name: string; gender: "M" | "F"; rating: number; slope: number; verified: boolean; yards: number[] }
export interface CourseEdit {
  course: { name: string; city: string; state: string };
  status: "unverified" | "partially_verified" | "approved";
  holes: HoleEdit[];
  tees: TeeEdit[];
}

export const STATUS_LABEL: Record<CourseEdit["status"], string> = {
  unverified: "Not checked yet", partially_verified: "Partly checked", approved: "Checked against the scorecard",
};

/** Problems the database would refuse, in plain words (it checks again). */
export function courseProblems(c: CourseEdit): string[] {
  const out: string[] = [];
  if (!c.course.name.trim()) out.push("The course needs a name.");
  if (c.holes.length !== 18) out.push("Enter all 18 holes.");
  c.holes.forEach((h) => { if (!(h.par >= 3 && h.par <= 6)) out.push(`Hole ${h.hole}: par must be 3 to 6.`); });
  const dup = (xs: (number | null)[]) => [...new Set(xs.filter((x, i) => x != null && xs.indexOf(x) !== i))];
  const si = c.holes.map((h) => h.si_men);
  if (si.some((x) => !(x >= 1 && x <= 18))) out.push("Every hole needs a stroke index from 1 to 18.");
  for (const d of dup(si)) out.push(`Stroke index ${d} is used twice.`);
  const siw = c.holes.map((h) => h.si_women);
  const filled = siw.filter((x) => x != null).length;
  if (filled > 0 && filled < 18) out.push("Fill in women's stroke index for all 18 holes, or leave it all blank.");
  for (const d of dup(siw)) out.push(`Women's stroke index ${d} is used twice.`);
  if (c.tees.length === 0) out.push("Add at least one set of tees.");
  const seen = new Set<string>();
  for (const t of c.tees) {
    const n = t.name.trim() || "A set of tees";
    if (!t.name.trim()) out.push("Each set of tees needs a name.");
    const k = `${t.name.trim().toLowerCase()}/${t.gender}`;
    if (seen.has(k)) out.push(`${n} (${t.gender === "M" ? "men" : "women"}) is listed twice.`);
    seen.add(k);
    if (!(t.rating >= 50 && t.rating <= 85)) out.push(`${n}: course rating must be 50 to 85.`);
    if (!(Number.isInteger(t.slope) && t.slope >= 55 && t.slope <= 155)) out.push(`${n}: slope must be a whole number from 55 to 155.`);
    if (t.yards.length && (t.yards.length !== 18 || t.yards.some((y) => !(Number.isInteger(y) && y >= 40 && y <= 800)))) {
      out.push(`${n}: each hole's yardage must be 40 to 800 (all 18 holes, or none).`);
    }
  }
  return out;
}

export interface Change { what: string; from: string; to: string }

/** What publishing the draft changes, compared with the course golfers play now. */
export function diffCourse(live: CourseEdit | null, draft: CourseEdit): Change[] {
  if (!live) return [{ what: "New course", from: "—", to: `${draft.course.name}: ${draft.tees.length} set${draft.tees.length === 1 ? "" : "s"} of tees` }];
  const out: Change[] = [];
  const push = (what: string, from: string, to: string) => { if (from !== to) out.push({ what, from, to }); };
  push("Course name", live.course.name, draft.course.name);
  push("Location", [live.course.city, live.course.state].filter(Boolean).join(", ") || "—", [draft.course.city, draft.course.state].filter(Boolean).join(", ") || "—");
  push("Checked", STATUS_LABEL[live.status], STATUS_LABEL[draft.status]);
  for (const h of draft.holes) {
    const o = live.holes.find((x) => x.hole === h.hole);
    if (!o) continue;
    push(`Hole ${h.hole} par`, String(o.par), String(h.par));
    push(`Hole ${h.hole} stroke index`, String(o.si_men), String(h.si_men));
    push(`Hole ${h.hole} women's stroke index`, String(o.si_women ?? "—"), String(h.si_women ?? "—"));
  }
  const key = (t: TeeEdit) => `${t.name.trim().toLowerCase()}/${t.gender}`;
  const label = (t: TeeEdit) => `${t.name} (${t.gender === "M" ? "men" : "women"})`;
  const total = (t: TeeEdit) => (t.yards.length ? `${t.yards.reduce((a, b) => a + b, 0).toLocaleString("en-US")} yds` : "no yardage");
  for (const t of draft.tees) {
    const o = live.tees.find((x) => key(x) === key(t));
    if (!o) { out.push({ what: `New tees: ${label(t)}`, from: "—", to: `${t.rating} / ${t.slope}` }); continue; }
    push(`${label(t)} rating / slope`, `${o.rating} / ${o.slope}`, `${t.rating} / ${t.slope}`);
    if (JSON.stringify(o.yards) !== JSON.stringify(t.yards)) out.push({ what: `${label(t)} yardage`, from: total(o), to: total(t) });
    push(`${label(t)} checked`, o.verified ? "Yes" : "No", t.verified ? "Yes" : "No");
  }
  for (const o of live.tees) if (!draft.tees.some((t) => key(t) === key(o))) out.push({ what: `Removed tees: ${label(o)}`, from: `${o.rating} / ${o.slope}`, to: "—" });
  return out;
}
