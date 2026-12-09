import Link from "next/link";
import { notFound } from "next/navigation";
import { getViewer } from "@/lib/data";
import { dbFail } from "@/lib/dbError";
import { AddCourse } from "./AddCourse";

export const metadata = { title: "Courses" };

type Row = {
  id: string; name: string; city: string | null; state: string | null;
  course_versions: { version: number; is_current: boolean; published_at: string | null; tee_sets: { id: string }[] }[];
};

export default async function CoursesPage() {
  const { supabase, isAdmin, club } = await getViewer();
  if (!isAdmin) notFound();
  const { data, error } = await supabase.from("courses")
    .select("id, name, city, state, course_versions ( version, is_current, published_at, tee_sets ( id ) )")
    .eq("club_id", club.id).order("name");
  if (error) dbFail(error);
  const rows = (data ?? []) as unknown as Row[];
  return (
    <div className="space-y-4">
      <Link href="/admin" className="text-sm font-semibold text-forest-700">← Admin</Link>
      <header>
        <p className="eyebrow">Administration</p>
        <h1 className="font-display text-3xl text-forest-900">Courses</h1>
        <p className="text-sm text-slate">Each course&apos;s 18 holes and its tees. Edits go into a draft; publishing updates every day that plays the course and games still open for sign-up. Rounds already set up keep the numbers they were played on.</p>
      </header>
      {rows.map((c) => {
        const live = c.course_versions.find((v) => v.is_current);
        const draft = c.course_versions.find((v) => !v.is_current && !v.published_at);
        return (
          <Link key={c.id} href={`/admin/courses/${c.id}`} className="card flex items-center justify-between p-4">
            <span>
              <span className="block font-semibold text-forest-900">⛳ {c.name}</span>
              <span className="block text-sm text-slate">
                {[c.city, c.state].filter(Boolean).join(", ")}
                {live ? ` · ${live.tee_sets.length} sets of tees · version ${live.version}` : " · not published yet"}
              </span>
              {draft && <span className="pill mt-1 bg-gold-100 text-gold-600">Draft in progress</span>}
            </span>
            <span aria-hidden className="text-xl text-slate">→</span>
          </Link>
        );
      })}
      <AddCourse />
    </div>
  );
}
