"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type Item = { href: string; label: string; icon: (p: IconProps) => React.ReactElement; also?: string[]; feature?: "bets" };
const ITEMS: Item[] = [
  { href: "/", label: "Home", icon: HomeIcon },
  { href: "/games", label: "Upcoming", icon: CalendarIcon },
  { href: "/live", label: "Live", icon: FlagIcon },
  { href: "/bets", label: "Bets", icon: TicketIcon, also: ["/exchange"], feature: "bets" },
  { href: "/my-game", label: "My Game", icon: ChartIcon },
  { href: "/more", label: "More", icon: MenuIcon },
];

/** Tabs come from the club's features: Bets shows only when the club has side bets on. */
export function BottomNav({ bets = true }: { bets?: boolean }) {
  const path = usePathname();
  const items = ITEMS.filter((i) => i.feature !== "bets" || bets);
  return (
    <nav aria-label="Main" data-entry="tab_bar" className="z-40 shrink-0 border-t border-line bg-paper/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
      <ul className={`mx-auto grid max-w-xl ${items.length === 6 ? "grid-cols-6" : "grid-cols-5"}`}>
        {items.map(({ href, label, icon: Icon, also }) => {
          const active = href === "/" ? path === "/" : [href, ...(also ?? [])].some((h) => path.startsWith(h));
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-16 flex-col items-center justify-center gap-1 text-[11px] font-semibold ${active ? "text-forest-800" : "text-slate"}`}
              >
                <Icon active={active} />
                {label}
                <span className={`h-0.5 w-6 rounded-full ${active ? "bg-gold-500" : "bg-transparent"}`} />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

type IconProps = { active: boolean };
const stroke = (a: boolean) => ({ fill: "none", stroke: "currentColor", strokeWidth: a ? 2.2 : 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const });
function HomeIcon({ active }: IconProps) {
  return <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden {...stroke(active)}><path d="M3 11.5 12 4l9 7.5" /><path d="M5.5 10v9.5h13V10" /><path d="M10 19.5v-5h4v5" /></svg>;
}
function CalendarIcon({ active }: IconProps) {
  return <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden {...stroke(active)}><rect x="3.5" y="5" width="17" height="15" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>;
}
function FlagIcon({ active }: IconProps) {
  return <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden {...stroke(active)}><path d="M6 21V3.5" /><path d="M6 4h11l-2.5 4L17 12H6" /><ellipse cx="9" cy="21" rx="5" ry="1" /></svg>;
}
function ChartIcon({ active }: IconProps) {
  return <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden {...stroke(active)}><path d="M4 20h16" /><path d="M7 16v-4M12 16V7M17 16v-6" /></svg>;
}
function TicketIcon({ active }: IconProps) {
  return <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden {...stroke(active)}><path d="M4 7.5A1.5 1.5 0 0 1 5.5 6h13A1.5 1.5 0 0 1 20 7.5V10a2 2 0 0 0 0 4v2.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 16.5V14a2 2 0 0 0 0-4Z" /><path d="M14.5 6v12" strokeDasharray="1.5 2" /></svg>;
}
function MenuIcon({ active }: IconProps) {
  return <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden {...stroke(active)}><path d="M4 7h16M4 12h16M4 17h16" /></svg>;
}
