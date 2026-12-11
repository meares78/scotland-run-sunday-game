import { redirect } from "next/navigation";
import { LoginForm } from "./LoginForm";
import { ChooseClub } from "./ChooseClub";
import { TryDemo } from "@/components/TryDemo";
import { getClub, isPlatformHost } from "@/lib/club";
import { clubAddress } from "@/lib/hosts";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const message = error === "link" ? "That link has expired or was already used. Sign in or request a new one."
    : error === "expired" ? "Your sign-in expired. Please sign in again." : undefined;
  // membersgame.com: members already signed in go straight to their own club (the shared demo golfer doesn't
  // count); everyone else picks their club and signs in at its own address. The demo club is never listed.
  if (await isPlatformHost()) {
    const supabase = await createClient();
    const { data } = await supabase.auth.getClaims();
    const mine = data?.claims?.sub ? await getClub().catch(() => null) : null;
    if (mine && !mine.isDemo) redirect(clubAddress(mine.slug));
    const { data: clubs } = await supabase.from("clubs").select("slug, name").eq("is_demo", false).order("name");
    return <ChooseClub clubs={(clubs ?? []).map((c) => ({ name: c.name as string, href: `${clubAddress(c.slug as string)}/login` }))} />;
  }
  // the demo club's own sign-in page offers the one-tap demo instead of accounts
  if ((await getClub().catch(() => null))?.isDemo) {
    return (
      <div className="card space-y-4 p-6 text-center">
        <h1 className="font-display text-2xl text-forest-900">Pine Hollow is the demo club</h1>
        <p className="text-sm text-slate">It&apos;s made up, and anyone can look around. No account needed.</p>
        <TryDemo className="btn-primary w-full" label="Open the demo" />
      </div>
    );
  }
  return <LoginForm linkError={message} />;
}
