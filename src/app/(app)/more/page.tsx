import Link from "next/link";
import { getViewer } from "@/lib/data";
import { signOut } from "@/app/(auth)/actions";
import { hasFeature } from "@/lib/club";

export const metadata = { title: "More" };

export default async function MorePage() {
  const { isAdmin, club } = await getViewer();
  const links = [
    { href: "/profile", label: "Profile", ready: true },
    { href: "/games", label: "Who's Playing", ready: true },
    ...(hasFeature(club, "bets") ? [{ href: "/bets", label: "Bets", ready: true }] : []),
    { href: "/my-game", label: "Game History", ready: true },
    ...(hasFeature(club, "season") ? [{ href: "/season", label: "Season Leaderboard", ready: true }] : []),
    { href: "/notifications", label: "Notifications", ready: true },
    { href: "/organize", label: "Organizer Dashboard", ready: true },
    ...(isAdmin ? [{ href: "/admin", label: "Administration: edit golfers", ready: true }] : []),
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
      <form action={signOut}><button className="btn-outline w-full">Sign out</button></form>
    </div>
  );
}
