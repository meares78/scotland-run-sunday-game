import Link from "next/link";
import { notFound } from "next/navigation";
import { getTeeNames, getViewer, type Profile } from "@/lib/data";
import { formatHandicap } from "@/engine/handicap";
import { ProfileForm } from "../../../profile/ProfileForm";
import { adminUpdateProfile } from "../../../actions";

export const metadata = { title: "Edit golfer" };

export default async function AdminGolferPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, isAdmin, club } = await getViewer();
  if (!isAdmin) notFound();
  const [{ data }, tees] = await Promise.all([
    supabase.from("profiles").select("*, club_members!inner ( club_id )").eq("id", id).eq("club_members.club_id", club.id).maybeSingle(),
    getTeeNames(),
  ]);
  if (!data) notFound();
  const golfer = data as Profile;
  return (
    <div className="space-y-4">
      <Link href="/admin" className="text-sm font-semibold text-forest-700">← All golfers</Link>
      <header>
        <p className="eyebrow">Edit golfer</p>
        <h1 className="font-display text-2xl text-forest-900">{`${golfer.first_name} ${golfer.last_name}`.trim() || golfer.email}</h1>
        <p className="text-sm text-slate">Changes apply to future games. Handicaps already locked in for a game stay as they were.</p>
      </header>
      <ProfileForm
        key={golfer.id}
        profile={{ ...golfer, handicap_text: golfer.handicap_index == null ? "" : formatHandicap(Number(golfer.handicap_index), 1) }}
        tees={tees}
        save={adminUpdateProfile.bind(null, golfer.id)}
        saveLabel="Save golfer"
      />
    </div>
  );
}
