import Link from "next/link";
import { notFound } from "next/navigation";
import { getViewer } from "@/lib/data";
import { dbFail } from "@/lib/dbError";
import { formatGameDate } from "@/lib/format";
import { clockLabel } from "@/lib/clubConfig";
import { RoundForm, RemoveRound, SetRoundTime } from "./RoundForm";

export const metadata = { title: "Schedule a round" };

/** Rounds on set dates: a trip, or any one-off. Each is a normal game once it's on the calendar. */
export default async function SchedulePage() {
  const { supabase, isAdmin, club } = await getViewer();
  if (!isAdmin) notFound();
  const [courses, rounds] = await Promise.all([
    supabase.from("course_versions").select("id, courses!inner ( name )").eq("club_id", club.id).eq("is_current", true),
    supabase.from("games").select("id, game_date, tee_time, label, state, game_series!inner ( name, active ), registrations ( status )")
      .eq("club_id", club.id).eq("is_demo", false).eq("game_series.active", false).like("game_series.name", "Scheduled round %")
      .neq("state", "cancelled").order("game_date").order("tee_time"),
  ]);
  if (courses.error) dbFail(courses.error);
  if (rounds.error) dbFail(rounds.error);
  const courseOptions = (courses.data ?? []).map((c) => ({ id: c.id, name: (c.courses as unknown as { name: string }).name })).sort((a, b) => a.name.localeCompare(b.name));
  const formats = (club.settings.formats ?? []).map((f) => ({ key: f.key, name: f.name }));
  return (
    <div className="space-y-4">
      <Link href="/admin" className="text-sm font-semibold text-forest-700">← Admin</Link>
      <header>
        <p className="eyebrow">Administration{club.settings.trip ? ` · ${club.settings.trip.name}` : ""}</p>
        <h1 className="font-display text-3xl text-forest-900">Schedule a round</h1>
        <p className="text-sm text-slate">For rounds on set dates: a golf trip, a member-guest, a one-off. Each round is a normal game: sign-ups, groups, scoring, results and bets all work as usual. Two rounds on one day is fine. They never repeat weekly.</p>
      </header>
      {courseOptions.length === 0 || formats.length === 0 ? (
        <p className="card p-5 text-slate">First add a {courseOptions.length === 0 ? <Link href="/admin/courses" className="font-semibold text-forest-700">course</Link> : null}{courseOptions.length === 0 && formats.length === 0 ? " and a " : ""}{formats.length === 0 ? <Link href="/admin/club" className="font-semibold text-forest-700">format</Link> : null}.</p>
      ) : (
        <RoundForm courses={courseOptions} formats={formats} />
      )}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate">Scheduled rounds</h2>
        {(rounds.data ?? []).length === 0 && <p className="card p-4 text-sm text-slate">None yet.</p>}
        <ul className="card divide-y divide-line">
          {(rounds.data ?? []).map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2 p-3">
              <div className="min-w-0">
                <Link href={`/games/${r.id}`} className="block">
                  <span className="block font-semibold text-forest-900">{formatGameDate(r.game_date)} · {r.tee_time ? clockLabel(r.tee_time.slice(0, 5)) : "tee time TBD"}</span>
                  <span className="block text-sm text-slate">{r.label ?? "Round"} · {(r.registrations ?? []).filter((x) => x.status === "registered").length} signed up{r.state === "finalized" ? " · final" : ""}</span>
                </Link>
                {["registration_open", "registration_closed", "groups_published", "ready_to_play"].includes(r.state) && <SetRoundTime gameId={r.id} current={r.tee_time ? r.tee_time.slice(0, 5) : null} />}
              </div>
              {r.state !== "finalized" && <RemoveRound gameId={r.id} />}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
