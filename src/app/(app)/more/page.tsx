import Link from "next/link";
import { getViewer } from "@/lib/data";
import { signOut } from "@/app/(auth)/actions";
import { getMyClubs, hasFeature } from "@/lib/club";
import { switchClub } from "@/app/(app)/platform/actions";
import { getState } from "@/apps/member-game/adaptive/home";

export const metadata = { title: "More" };

export default async function MorePage() {
  const { isAdmin, club, supabase, userId } = await getViewer();
  const [clubs, { data: owner }, pz] = await Promise.all([
    getMyClubs(), supabase.from("platform_owners").select("user_id").eq("user_id", userId).maybeSingle(), getState(supabase, club.id),
  ]);
  const links = [
    { href: "/profile", label: "Profile", ready: true },
    { href: "/games", label: "Who's Playing", ready: true },
    ...(hasFeature(club, "bets") ? [{ href: "/bets", label: "Bets", ready: true }] : []),
    { href: "/my-game", label: "Game History", ready: true },
    ...(hasFeature(club, "season") ? [{ href: "/season", label: "Season Leaderboard", ready: true }] : []),
    { href: "/notifications", label: "Notifications", ready: true },
    ...(pz?.available ? [{ href: "/customize", label: "Your Homepage", ready: true }] : []),
    { href: "/organize", label: "Organizer Dashboard", ready: true },
    ...(isAdmin ? [{ href: "/admin", label: "Administration", ready: true }] : []),
    ...(owner ? [{ href: "/platform", label: "Platform: all clubs", ready: true }] : []),
  ];
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-forest-900">More</h1>
      <ul className="card divide-y divide-line">
        {links.map((l) => (
          <li key={l.label}>
            {l.ready ? (
              <Link href={l.href} className="flex min-h-14 items-center justify-between px-4 font-semibold">{l.label}<span aria-hidden className="text-slate">›</span></Link>
            ) : (
              <span className="flex min-h-14 items-center justify-between px-4 text-slate">{l.label}<span className="pill bg-line">Coming soon</span></span>
            )}
          </li>
        ))}
      </ul>
      {clubs.length > 1 && (
        <section className="card space-y-2 p-4">
          <h2 className="font-semibold text-forest-900">Your clubs</h2>
          {clubs.map((c) => c.id === club.id ? (
            <p key={c.id} className="flex min-h-11 items-center justify-between font-semibold">{c.name}<span className="pill bg-forest-100 text-forest-800">viewing</span></p>
          ) : (
            <form key={c.id} action={switchClub.bind(null, c.id, false)}>
              <button className="flex min-h-11 w-full items-center justify-between font-semibold text-forest-700">Switch to {c.name}<span aria-hidden>›</span></button>
            </form>
          ))}
        </section>
      )}
      <form action={signOut}><button className="btn-outline w-full">Sign out</button></form>
    </div>
  );
}
