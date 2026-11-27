"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "Home", icon: HomeIcon },
  { href: "/games", label: "Upcoming", icon: CalendarIcon },
  { href: "/live", label: "Live", icon: FlagIcon },
  { href: "/my-game", label: "My Game", icon: ChartIcon },
  { href: "/more", label: "More", icon: MenuIcon },
];

export function BottomNav() {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-paper/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
      <ul className="mx-auto grid max-w-xl grid-cols-5">
        {ITEMS.map(({ href, label, icon: Icon }) => {
          const active = href === "/" ? path === "/" : path.startsWith(href);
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
function MenuIcon({ active }: IconProps) {
  return <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden {...stroke(active)}><path d="M4 7h16M4 12h16M4 17h16" /></svg>;
}
