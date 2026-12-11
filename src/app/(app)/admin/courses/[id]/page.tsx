import Link from "next/link";
import { notFound } from "next/navigation";
import { getViewer } from "@/lib/data";
import { dbFail } from "@/lib/dbError";
import { describeChoice, diffCourse, STATUS_LABEL, type CourseEdit, type HoleOption } from "@/lib/courseEdit";
import { ActionButton } from "@/components/ActionButton";
import { CourseEditor } from "./CourseEditor";
import { discardCourseDraft, publishCourseDraft, startCourseDraft } from "../actions";

export const metadata = { title: "Course" };

type Version = {
  id: string; version: number; status: CourseEdit["status"]; is_current: boolean; published_at: string | null; hole_options: HoleOption[];
  holes: { hole_number: number; par: number; stroke_index_men: number; stroke_index_women: number | null }[];
  tee_sets: { name: string; gender: "M" | "F"; course_rating: number; slope: number; verified: boolean; sort_order: number; total_yards: number | null;
    tee_hole_yardages: { hole_number: number; yards: number }[]; tee_hole_stroke_indexes: { hole_number: number; stroke_index: number }[] }[];
};

export default async function CoursePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, isAdmin, club } = await getViewer();
  if (!isAdmin) notFound();
  const { data: course, error } = await supabase.from("courses")
    .select("id, name, city, state, course_versions ( id, version, status, is_current, published_at, hole_options, holes ( hole_number, par, stroke_index_men, stroke_index_women ), tee_sets ( name, gender, course_rating, slope, verified, sort_order, total_yards, tee_hole_yardages ( hole_number, yards ), tee_hole_stroke_indexes ( hole_number, stroke_index ) ) )")
    .eq("id", id).eq("club_id", club.id).maybeSingle();
  if (error) dbFail(error);
  if (!course) notFound();
  const versions = course.course_versions as unknown as Version[];
  const live = versions.find((v) => v.is_current) ?? null;
  const draft = versions.find((v) => !v.is_current && !v.published_at) ?? null;
  const [{ count: days }, { count: games }] = await Promise.all([
    supabase.from("game_series").select("id", { count: "exact", head: true }).eq("course_id", id).eq("active", true),
    live ? supabase.from("games").select("id", { count: "exact", head: true }).eq("course_version_id", live.id) : Promise.resolve({ count: 0 }),
  ]);

  const toEdit = (v: Version): CourseEdit => ({
    course: { name: course.name, city: course.city ?? "", state: course.state ?? "" },
    status: v.status,
    holes: Array.from({ length: 18 }, (_, i) => {
      const h = v.holes.find((x) => x.hole_number === i + 1);
      return { hole: i + 1, par: h?.par ?? 4, si_men: h?.stroke_index_men ?? 0, si_women: h?.stroke_index_women ?? null };
    }),
    tees: [...v.tee_sets].sort((a, b) => a.sort_order - b.sort_order).map((t) => ({
      name: t.name, gender: t.gender, rating: Number(t.course_rating), slope: Number(t.slope), verified: t.verified,
      yards: [...t.tee_hole_yardages].sort((a, b) => a.hole_number - b.hole_number).map((y) => y.yards),
      si: [...(t.tee_hole_stroke_indexes ?? [])].sort((a, b) => a.hole_number - b.hole_number).map((y) => y.stroke_index),
    })),
    hole_options: v.hole_options ?? [],
  });
  const liveEdit = live ? toEdit(live) : null;
  const draftEdit = draft ? toEdit(draft) : null;
  // the draft's last save: course details are shared, so the change list compares holes and tees
  const changes = draftEdit && draft!.holes.length ? diffCourse(liveEdit, draftEdit) : [];

  return (
    <div className="space-y-4">
      <Link href="/admin/courses" className="text-sm font-semibold text-forest-700">← Courses</Link>
      <header>
        <p className="eyebrow">Course</p>
        <h1 className="font-display text-3xl text-forest-900">{course.name}</h1>
        <p className="text-sm text-slate">{[course.city, course.state].filter(Boolean).join(", ")}</p>
      </header>

      {live && (
        <section className="card space-y-2 p-4 text-sm">
          <p><span className="pill mr-2 bg-forest-100 text-forest-800">Live</span>Version {live.version} · {STATUS_LABEL[live.status]}</p>
          <p className="text-slate">Played by {days ?? 0} day{days === 1 ? "" : "s"} · used in {games ?? 0} game{games === 1 ? "" : "s"}</p>
          <TeeTable edit={liveEdit!} />
          {liveEdit!.hole_options.map((o) => (
            <div key={o.key} className="rounded-xl bg-forest-50 p-3">
              <p className="font-semibold text-forest-900">{o.name}</p>
              <ul className="mt-1 space-y-0.5">
                {o.choices.map((c) => <li key={c.key}><b>{c.name}</b>{c.key === o.default ? " (default)" : ""}: {describeChoice(c)}</li>)}
              </ul>
              <p className="mt-1 text-xs text-slate">The organizer picks one for each game.</p>
            </div>
          ))}
          {!draft && <ActionButton action={startCourseDraft.bind(null, id)} label="Edit this course" pendingLabel="Starting a draft…" className="btn-primary w-full" />}
        </section>
      )}

      {draft && (
        <>
          <section className="card space-y-2 p-4 text-sm">
            <p><span className="pill mr-2 bg-gold-100 text-gold-600">Draft</span>Version {draft.version}. Golfers don&apos;t see it until you publish.</p>
            {live && (changes.length ? (
              <div>
                <p className="font-semibold text-forest-900">Publishing will change:</p>
                <ul className="mt-1 space-y-1">
                  {changes.map((c, i) => <li key={i}><span className="font-semibold">{c.what}:</span> <span className="text-slate line-through">{c.from}</span> → {c.to}</li>)}
                </ul>
              </div>
            ) : <p className="text-slate">No changes saved yet.</p>)}
            <ActionButton action={publishCourseDraft.bind(null, draft.id)} label="Publish"
              confirm={live ? "Publish this version? Every day that plays this course and games still open for sign-up will use it. Games already set up keep their numbers." : "Publish this course so days can play it?"}
              pendingLabel="Publishing…" />
            <ActionButton action={discardCourseDraft.bind(null, draft.id, id)} label="Discard draft" className="btn-quiet w-full"
              confirm={live ? "Throw away this draft? The live course stays as it is." : "Throw away this new course?"} />
          </section>
          <CourseEditor key={draft.id} versionId={draft.id} initial={draftEdit!} />
        </>
      )}
    </div>
  );
}

function TeeTable({ edit }: { edit: CourseEdit }) {
  const par = edit.holes.reduce((a, h) => a + h.par, 0);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-slate"><tr><th className="py-1">Tees</th><th>Rating</th><th>Slope</th><th>Par</th><th>Yards</th></tr></thead>
        <tbody>
          {edit.tees.map((t) => (
            <tr key={`${t.name}/${t.gender}`} className="border-t border-line">
              <td className="py-1.5 font-semibold">{t.name}{t.gender === "F" ? " (W)" : ""}{!t.verified && <span className="ml-1 text-xs text-slate">unchecked</span>}</td>
              <td>{t.rating.toFixed(1)}</td><td>{t.slope}</td><td>{par}</td>
              <td>{t.yards.length ? t.yards.reduce((a, b) => a + b, 0).toLocaleString("en-US") : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
