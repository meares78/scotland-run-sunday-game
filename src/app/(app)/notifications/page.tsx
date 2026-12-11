import { getViewer } from "@/lib/data";
import { PushSetup } from "@/components/PushSetup";
import { AlertToggles } from "@/components/AlertToggles";
import { branding } from "@/lib/club";

export const metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const { supabase, userId, isAdmin, club } = await getViewer();
  const { data } = await supabase.from("profiles").select("notify_prefs").eq("id", userId).single();
  return (
    <div className="space-y-4">
      <header>
        <h1 className="font-display text-2xl text-forest-900">Notifications</h1>
        <p className="text-sm text-slate">Alerts go to every phone or computer where you&apos;ve turned them on.</p>
      </header>
      {club.isDemo
        ? <p className="card p-4 text-sm text-slate">Alerts are off in the demo, since every visitor shares the demo golfer. At your club, each golfer turns them on for their own phone.</p>
        : <PushSetup publicKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? null} appName={branding(club).appName} />}
      <h2 className="text-sm font-semibold uppercase tracking-wider text-slate">What to alert me about</h2>
      <AlertToggles prefs={(data?.notify_prefs as Record<string, boolean>) ?? {}} isAdmin={isAdmin} />
    </div>
  );
}
