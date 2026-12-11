import { redirect } from "next/navigation";
import { LoginForm } from "./LoginForm";
import { TryDemo } from "@/components/TryDemo";
import { getClub, isPlatformHost } from "@/lib/club";
import { clubAddress } from "@/lib/hosts";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const message = error === "link" ? "That link has expired or was already used. Sign in or request a new one."
    : error === "expired" ? "Your sign-in expired. Please sign in again." : undefined;
  // membersgame.com never lists or names clubs. Members already signed in go straight to their own club;
  // new golfers join from their club's own address (the link their club sends them).
  const apex = await isPlatformHost();
  if (apex) {
    const { data } = await (await createClient()).auth.getClaims();
    const club = data?.claims?.sub ? await getClub().catch(() => null) : null;
    if (club) redirect(clubAddress(club.slug));
  }
  // the demo club's own sign-in page offers the one-tap demo instead of accounts
  if (!apex && (await getClub().catch(() => null))?.isDemo) {
    return (
      <div className="card space-y-4 p-6 text-center">
        <h1 className="font-display text-2xl text-forest-900">Pine Hollow is the demo club</h1>
        <p className="text-sm text-slate">It&apos;s made up, and anyone can look around. No account needed.</p>
        <TryDemo className="btn-primary w-full" label="Open the demo" />
      </div>
    );
  }
  return <LoginForm linkError={message} canSignUp={!apex} />;
}
