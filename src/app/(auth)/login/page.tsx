import { LoginForm } from "./LoginForm";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const message = error === "link" ? "That link has expired or was already used. Sign in or request a new one."
    : error === "expired" ? "Your sign-in expired. Please sign in again." : undefined;
  return <LoginForm linkError={message} />;
}
