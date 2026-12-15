import Link from "next/link";

/**
 * Header and footer for the public product site (membersgame.com: the homepage and /pricing). Never shown inside a
 * club's app. Members sign in from here; the sign-in page sends them on to their own club.
 */
type Page = "home" | "pricing";

const NAV: { href: string; label: string; page?: Page }[] = [
  { href: "/pricing", label: "Pricing", page: "pricing" },
  { href: "/login", label: "Member sign-in" },
];

export function SiteHeader({ current }: { current: Page }) {
  return (
    <header className="bg-forest-950">
      <nav aria-label="Main" className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-4 sm:gap-4 sm:px-8">
        <Link href="/" className="whitespace-nowrap rounded font-display text-lg text-white sm:text-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold-500" aria-current={current === "home" ? "page" : undefined}>
          Members Game
        </Link>
        <ul className="flex items-center sm:gap-3">
          {NAV.map((n) => (
            <li key={n.href}>
              <Link href={n.href} aria-current={n.page && n.page === current ? "page" : undefined}
                className="block whitespace-nowrap rounded-lg px-2 py-2 text-sm font-semibold text-gold-100 sm:px-3 underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold-500 aria-[current=page]:text-white aria-[current=page]:underline aria-[current=page]:decoration-gold-500 aria-[current=page]:decoration-2">
                {n.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}

export function SiteFooter() {
  const link = "font-semibold text-forest-700 underline-offset-4 hover:underline";
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-8 text-sm text-slate sm:px-8">
        <p>Members Game is made by <a href="https://signalrung.com" className={link}>SignalRung</a>.</p>
        <nav aria-label="Footer">
          <ul className="flex flex-wrap gap-x-6 gap-y-2">
            <li><Link href="/" className={link}>Home</Link></li>
            <li><Link href="/pricing" className={link}>Pricing</Link></li>
            <li><Link href="/login" className={link}>Member sign-in</Link></li>
          </ul>
        </nav>
      </div>
    </footer>
  );
}
