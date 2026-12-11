import Link from "next/link";
import { TryDemo } from "@/components/TryDemo";

/** membersgame.com's sign-in: pick your club, then sign in at its own address. */
export function ChooseClub({ clubs }: { clubs: { name: string; href: string }[] }) {
  return (
    <div className="space-y-4">
      <div className="card p-5">
        <h1 className="font-display text-2xl text-forest-900">Choose your club</h1>
        <p className="mt-1 text-sm text-slate">You&apos;ll sign in on your club&apos;s own page.</p>
        <ul className="mt-4 divide-y divide-line">
          {clubs.map((c) => (
            <li key={c.href}>
              <a href={c.href} className="flex min-h-14 items-center justify-between gap-3 py-3 font-semibold text-forest-900 hover:text-forest-700">
                {c.name}
                <span aria-hidden className="text-gold-600">›</span>
              </a>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-sm text-slate">New to your club&apos;s game? Use the link your club sent you to create your account.</p>
      </div>
      <div className="text-center text-sm text-forest-100">
        <TryDemo className="font-semibold text-gold-100 underline underline-offset-4" label="Just looking? Try the demo" />
        <Link href="/" className="mt-3 block text-forest-100 underline underline-offset-4">Back to Members Game</Link>
      </div>
    </div>
  );
}
