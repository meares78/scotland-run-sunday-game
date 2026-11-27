import { getTeeNames, getViewer } from "@/lib/data";
import { ProfileForm } from "./ProfileForm";
import { formatHandicap } from "@/engine/handicap";

export const metadata = { title: "Profile" };

export default async function ProfilePage() {
  const [{ profile }, tees] = await Promise.all([getViewer(), getTeeNames()]);
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-forest-900">Your profile</h1>
      <ProfileForm
        profile={{ ...profile, handicap_text: profile.handicap_index == null ? "" : formatHandicap(Number(profile.handicap_index), 1) }}
        tees={tees}
      />
      <p className="text-xs text-slate">Member since {new Date(profile.created_at).toLocaleDateString("en-US", { month: "long", year: "numeric" })}</p>
    </div>
  );
}
