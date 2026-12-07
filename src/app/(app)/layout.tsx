import Link from "next/link";
import { BottomNav } from "@/components/BottomNav";
import { Avatar } from "@/components/Avatar";
import { getViewer } from "@/lib/data";
import { AlertNavigator } from "@/components/AlertNavigator";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { profile } = await getViewer();
  return (
    <div className="mx-auto min-h-screen max-w-xl pb-28">
      <header className="sticky top-0 z-30 flex items-center justify-between bg-forest-900 px-5 pb-3 pt-[calc(env(safe-area-inset-top)+12px)] text-white">
        <Link href="/" className="leading-tight">
          <span className="block text-[10px] font-semibold uppercase tracking-[0.2em] text-gold-500">Scotland Run</span>
          <span className="font-display text-xl">Sunday Game</span>
        </Link>
        <Link href="/profile" aria-label="Your profile"><Avatar p={profile} size={38} /></Link>
      </header>
      <main className="px-4 pt-4">{children}</main>
      <BottomNav />
      <AlertNavigator />
    </div>
  );
}
