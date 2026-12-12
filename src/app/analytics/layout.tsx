import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { AnalyticsNav, Filters } from "./Nav";

export const metadata = { title: "Analytics", robots: { index: false } };
export const dynamic = "force-dynamic";

interface Status { last_refresh: string | null; tracking_started_at: string; backfilled_at: string | null; last_event: string | null;
  clubs: { id: string; name: string }[] }

/** Platform analytics: the platform owner (and anyone they add as an analytics viewer) only. Enforced in the database. */
export default async function AnalyticsLayout({ children }: { children: ReactNode }) {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) redirect("/login");
  const { data, error } = await supabase.rpc("analytics_status");
  if (error) {
    return (
      <main className="mx-auto max-w-md p-6">
        <div className="rounded-xl border border-line bg-paper p-5">
          <h1 className="font-display text-2xl text-forest-900">Analytics</h1>
          <p className="mt-2 text-sm text-slate">This area is only for the platform owner.</p>
          <Link href="/" className="mt-4 inline-block font-semibold text-forest-700 underline">Back to the app</Link>
        </div>
      </main>
    );
  }
  const s = data as Status;
  const fmt = (t: string | null) => (t ? new Date(t).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "never");
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-cream">
      <header className="bg-forest-900 text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 pb-2 pt-[calc(env(safe-area-inset-top)+12px)]">
          <a href="/analytics" className="font-display text-xl">Members Game <span className="text-gold-500">Analytics</span></a>
          <a href="/platform" className="text-sm text-forest-100 underline">Platform</a>
        </div>
        <Suspense><AnalyticsNav /></Suspense>
      </header>
      <main className="mx-auto max-w-6xl space-y-4 px-4 py-4 pb-16">
        <Suspense><Filters clubs={s.clubs} /></Suspense>
        <p className="text-xs text-slate">
          Updated {fmt(s.last_refresh)} · last event {fmt(s.last_event)} · app tracking since {fmt(s.tracking_started_at)}
          {s.backfilled_at ? ` · games, scores and bets from before that were filled in from records` : " · history not filled in yet (Manage → Fill in history)"}
        </p>
        {children}
      </main>
    </div>
  );
}
