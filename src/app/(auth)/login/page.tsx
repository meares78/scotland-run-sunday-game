import { redirect } from "next/navigation";
import { LoginForm } from "./LoginForm";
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
  return <LoginForm linkError={message} canSignUp={!apex} />;
}
