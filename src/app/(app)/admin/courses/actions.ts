"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getClub } from "@/lib/club";
import { courseProblems, type CourseEdit } from "@/lib/courseEdit";

type Result = { ok: true; message?: string } | { ok: false; error: string };
const friendly = (m: string) => (/jwt expired/i.test(m) ? "Your sign-in expired. Reload the page and sign in again." : m);
const done = (message: string): Result => { revalidatePath("/", "layout"); return { ok: true, message }; };

async function db() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) throw new Error("Please sign in again.");
  return supabase;
}

export async function addCourse(name: string, city: string, state: string): Promise<Result> {
  const supabase = await db();
  const club = await getClub();
  const { data: version, error } = await supabase.rpc("create_course", { p_club: club.id, p_name: name, p_city: city, p_state: state });
  if (error) return { ok: false, error: /courses_club_name_key/.test(error.message) ? "There's already a course with that name." : friendly(error.message) };
  const { data: v } = await supabase.from("course_versions").select("course_id").eq("id", version).single();
  revalidatePath("/admin/courses");
  redirect(`/admin/courses/${v!.course_id}`);
}

export async function startCourseDraft(courseId: string): Promise<Result> {
  const supabase = await db();
  const { error } = await supabase.rpc("start_course_draft", { p_course: courseId });
  if (error) return { ok: false, error: friendly(error.message) };
  return done("Draft started. Nothing changes for golfers until you publish.");
}

export async function saveCourseDraft(versionId: string, edit: CourseEdit): Promise<Result> {
  const problems = courseProblems(edit);
  if (problems.length) return { ok: false, error: problems.join(" ") };
  const supabase = await db();
  const { error } = await supabase.rpc("save_course_draft", { p_version: versionId, p: edit });
  if (error) return { ok: false, error: /courses_club_name_key/.test(error.message) ? "There's already a course with that name." : friendly(error.message) };
  return done("Draft saved. Nothing has changed for golfers yet.");
}

export async function publishCourseDraft(versionId: string): Promise<Result> {
  const supabase = await db();
  const { data, error } = await supabase.rpc("publish_course_draft", { p_version: versionId });
  if (error) return { ok: false, error: friendly(error.message) };
  const n = Number(data ?? 0);
  return done(`Published. ${n ? `${n} upcoming game${n === 1 ? "" : "s"} moved to it.` : "No open games needed moving."} Games already set up keep their tees.`);
}

export async function discardCourseDraft(versionId: string, courseId: string): Promise<Result> {
  const supabase = await db();
  const { error } = await supabase.rpc("discard_course_draft", { p_version: versionId });
  if (error) return { ok: false, error: friendly(error.message) };
  const { data } = await supabase.from("courses").select("id").eq("id", courseId).maybeSingle();
  revalidatePath("/admin/courses");
  if (!data) redirect("/admin/courses");
  return done("Draft discarded.");
}
