import { getViewer } from "@/lib/data";
import { signOut } from "@/app/(auth)/actions";
import { AskToJoin } from "./AskToJoin";

/** Signed in, not in this club: "waiting for approval", or a button to ask. */
export async function NotAMember({ clubName, email }: { clubName: string; email: string }) {
  const { supabase, club, userId } = await getViewer();
  const { data: req } = await supabase.from("join_requests").select("status").eq("club_id", club.id).eq("user_id", userId).maybeSingle();
  return (
    <div className="card space-y-3 p-5">
      {req?.status === "pending" ? (
        <>
          <p className="eyebrow">Almost there</p>
          <h1 className="font-display text-2xl text-forest-900">Waiting for {clubName} to approve you</h1>
          <p className="text-sm text-slate">Your email ({email}) isn&apos;t on the club&apos;s member list, so an admin needs to OK it. You&apos;ll be able to use the app once they do. If the club has a different email for you, sign out and sign up with that one instead.</p>
        </>
      ) : (
        <>
          <h1 className="font-display text-2xl text-forest-900">You&apos;re not a member of {clubName}</h1>
          <p className="text-sm text-slate">Your account ({email}) isn&apos;t in this club{req?.status === "declined" ? ", and an earlier request wasn't approved" : ""}. You can ask to join, or sign in with the email the club has for you.</p>
          <AskToJoin />
        </>
      )}
      <form action={signOut}><button className="btn-outline w-full">Sign out</button></form>
    </div>
  );
}
