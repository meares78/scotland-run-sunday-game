import { LoginForm } from "./LoginForm";
import { isPlatformHost } from "@/lib/club";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const message = error === "link" ? "That link has expired or was already used. Sign in or request a new one."
    : error === "expired" ? "Your sign-in expired. Please sign in again." : undefined;
  // on the app's own address with more than one club, new golfers pick theirs
  let clubs: { id: string; name: string }[] = [];
  if (await isPlatformHost()) {
    const { data } = await (await createClient()).from("clubs").select("id, name").order("name");
    if ((data ?? []).length > 1) clubs = data ?? [];
  }
  return <LoginForm linkError={message} clubs={clubs} />;
}
