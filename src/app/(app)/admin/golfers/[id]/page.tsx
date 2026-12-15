import Link from "next/link";
import { notFound } from "next/navigation";
import { getTeeNames, getViewer, type Profile } from "@/lib/data";
import { formatHandicap } from "@/engine/handicap";
import { ProfileForm } from "../../../profile/ProfileForm";
import { adminUpdateProfile } from "../../../actions";
import { MembershipControls } from "./MembershipControls";

export const metadata = { title: "Edit golfer" };

export default async function AdminGolferPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, isAdmin, club, userId } = await getViewer();
  if (!isAdmin) notFound();
  const [{ data }, tees] = await Promise.all([
    supabase.from("profiles").select("*, club_members!club_members_user_id_fkey!inner ( club_id, role, status, status_note, status_changed_at )").eq("id", id).eq("club_members.club_id", club.id).maybeSingle(),
    getTeeNames(),
  ]);
  if (!data) notFound();
  const golfer = data as Profile;
  const m = (data as unknown as { club_members: { role: string; status: "active" | "suspended"; status_note: string | null; status_changed_at: string | null }[] }).club_members[0];
  const name = `${golfer.first_name} ${golfer.last_name}`.trim() || golfer.email;
  return (
    <div className="space-y-4">
      <Link href="/admin" className="text-sm font-semibold text-forest-700">← All golfers</Link>
      <header>
        <p className="eyebrow">Edit golfer</p>
        <h1 className="font-display text-2xl text-forest-900">{name}{m.role === "admin" && <span className="pill ml-2 bg-gold-100 align-middle text-gold-600">Admin</span>}{m.status === "suspended" && <span className="pill ml-2 bg-birdie/10 align-middle text-birdie">Suspended</span>}</h1>
        <p className="text-sm text-slate">Changes apply to future games. Handicaps already locked in for a game stay as they were.</p>
      </header>
      <ProfileForm
        key={golfer.id}
        profile={{ ...golfer, handicap_text: golfer.handicap_index == null ? "" : formatHandicap(Number(golfer.handicap_index), 1) }}
        tees={tees}
        save={adminUpdateProfile.bind(null, golfer.id)}
        saveLabel="Save golfer"
      />
      {golfer.id !== userId && <MembershipControls clubId={club.id} userId={golfer.id} name={name} status={m.status} note={m.status_note}
        since={m.status_changed_at ? new Date(m.status_changed_at).toLocaleDateString("en-US", { timeZone: club.timeZone, month: "short", day: "numeric", year: "numeric" }) : null} clubName={club.name}
        role={m.role === "admin" ? "admin" : "member"} isGuest={Boolean((golfer as { is_guest?: boolean }).is_guest)} />}
    </div>
  );
}
