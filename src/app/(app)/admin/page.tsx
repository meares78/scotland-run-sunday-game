import Link from "next/link";
import { notFound } from "next/navigation";
import { getViewer, type Profile } from "@/lib/data";
import { formatHandicap } from "@/engine/handicap";
import { GolferSearch } from "./GolferSearch";
import { InviteGolfers } from "./InviteGolfers";

export const metadata = { title: "Administration" };

export default async function AdminPage() {
  const { supabase, isAdmin, club } = await getViewer();
  if (!isAdmin) notFound();
  const [{ data: golfers }, { data: admins }, { data: invites }, { count: waiting }] = await Promise.all([
    supabase.from("profiles").select("id, first_name, last_name, email, handicap_index, preferred_tee_name, venmo_handle, is_demo, club_members!club_members_user_id_fkey!inner ( club_id, status )")
      .eq("club_members.club_id", club.id).order("last_name"),
    supabase.from("club_members").select("user_id").eq("club_id", club.id).eq("role", "admin"),
    supabase.from("club_invites").select("id, email, role, created_at").eq("club_id", club.id).is("accepted_at", null).order("created_at", { ascending: false }),
    supabase.from("join_requests").select("id", { count: "exact", head: true }).eq("club_id", club.id).eq("status", "pending"),
  ]);
  const adminIds = new Set((admins ?? []).map((a) => a.user_id));
  const rows = ((golfers ?? []) as unknown as (Pick<Profile, "id" | "first_name" | "last_name" | "email" | "handicap_index" | "preferred_tee_name" | "venmo_handle"> & { is_demo: boolean })[])
    .filter((g) => !g.is_demo)
    // alphabetical by last name (ignoring capitals), then first name; shown "Last, First"
    .sort((a, b) => (a.last_name || "").localeCompare(b.last_name || "", "en", { sensitivity: "base" })
      || (a.first_name || "").localeCompare(b.first_name || "", "en", { sensitivity: "base" }))
    .map((g) => ({
      id: g.id,
      name: [g.last_name, g.first_name].map((x) => x?.trim()).filter(Boolean).join(", ") || g.email,
      search: `${g.first_name} ${g.last_name}`,
      email: g.email,
      detail: [(g as unknown as { club_members: { status: string }[] }).club_members?.[0]?.status === "suspended" ? "⛔ Suspended" : null, g.handicap_index == null ? "No index" : `HI ${formatHandicap(Number(g.handicap_index), 1)}`, g.preferred_tee_name, g.venmo_handle ? `@${g.venmo_handle}` : null].filter(Boolean).join(" · "),
      admin: adminIds.has(g.id),
      missing: g.handicap_index == null || !g.first_name,
    }));
  return (
    <div className="space-y-4">
      <Link href="/more" className="text-sm font-semibold text-forest-700">← More</Link>
      <Link href="/admin/club" className="card flex items-center justify-between p-4">
        <span><span className="block font-semibold text-forest-900">⚙️ Club settings</span>
          <span className="block text-sm text-slate">Names, time zone, main day, which features are on. Draft, preview, publish.</span></span>
        <span aria-hidden className="text-xl text-slate">→</span>
      </Link>
      <Link href="/admin/schedule" className="card flex items-center justify-between p-4">
        <span><span className="block font-semibold text-forest-900">📅 Schedule a round</span>
          <span className="block text-sm text-slate">Rounds on set dates: a golf trip, a member-guest, a one-off. Pick the date, tee time, course and format.</span></span>
        <span aria-hidden className="text-xl text-slate">→</span>
      </Link>
      <Link href="/admin/courses" className="card flex items-center justify-between p-4">
        <span><span className="block font-semibold text-forest-900">⛳ Courses</span>
          <span className="block text-sm text-slate">Holes (par, stroke index) and tees (rating, slope, yardage). Draft, then publish.</span></span>
        <span aria-hidden className="text-xl text-slate">→</span>
      </Link>
      <Link href="/admin/exchange" className="card flex items-center justify-between p-4">
        <span><span className="block font-semibold text-forest-900">📈 Betting Exchange controls</span>
          <span className="block text-sm text-slate">On/off switch, markets, limits, reviews and audit log</span></span>
        <span aria-hidden className="text-xl text-slate">→</span>
      </Link>
      <Link href="/admin/members" className={`card flex items-center justify-between p-4 ${waiting ? "border-2 border-gold-500" : ""}`}>
        <span><span className="block font-semibold text-forest-900">📋 Member list &amp; sign-up{waiting ? <span className="pill ml-2 bg-gold-100 text-gold-600">{waiting} waiting to join</span> : null}</span>
          <span className="block text-sm text-slate">Upload the club roster, choose members-only sign-up, approve join requests.</span></span>
        <span aria-hidden className="text-xl text-slate">→</span>
      </Link>
      <InviteGolfers pending={invites ?? []} clubName={club.name} />
      <header>
        <p className="eyebrow">Administration</p>
        <h1 className="font-display text-2xl text-forest-900">Golfers ({rows.length})</h1>
        <p className="text-sm text-slate">Tap a golfer to edit their name, handicap, tees, Venmo and contact details.</p>
      </header>
      <GolferSearch rows={rows} />
    </div>
  );
}
