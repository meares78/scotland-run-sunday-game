import Link from "next/link";
import { BottomNav } from "@/components/BottomNav";
import { Avatar } from "@/components/Avatar";
import { getViewer } from "@/lib/data";
import { AlertNavigator } from "@/components/AlertNavigator";
import { branding, hasFeature } from "@/lib/club";
import { signOut } from "@/app/(auth)/actions";
import { ActionButton } from "@/components/ActionButton";
import { setClubPreview } from "./admin/club/actions";
import { UnitsProvider } from "@/components/Units";
import { AnalyticsClub } from "@/components/analytics/AnalyticsProvider";
import { isPlatformHost } from "@/lib/club";
import { ROOT_DOMAIN, clubAddress } from "@/lib/hosts";
import { redirect } from "next/navigation";
import { NotAMember } from "@/components/NotAMember";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { profile, club, isMember, isSuspended } = await getViewer();
  // membersgame.com is the product's own site: a signed-in golfer belongs at their club's address
  if (await isPlatformHost()) redirect(clubAddress(club.slug));
  const b = branding(club);
  return (
    // App shell: header and tab bar are laid out (not position:fixed) and only the middle scrolls.
    // iPhone home-screen apps can shift fixed bars mid-screen and hide the bottom of a page.
    <UnitsProvider mode={club.moneyMode}>
      <AnalyticsClub id={club.id} />
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="z-30 mx-auto flex w-full max-w-xl shrink-0 items-center justify-between bg-forest-900 px-5 pb-3 pt-[calc(env(safe-area-inset-top)+12px)] text-white">
        <Link href="/" className="leading-tight">
          {b.clubName !== b.appName && <span className="block text-[10px] font-semibold uppercase tracking-[0.2em] text-gold-500">{b.clubName}</span>}
          <span className="font-display text-xl">{b.appName}</span>
        </Link>
        <Link href="/profile" aria-label="Your profile"><Avatar p={profile} size={38} /></Link>
      </header>
      {club.preview && (
        <div role="note" className="mx-auto flex w-full max-w-xl shrink-0 items-center justify-between gap-3 bg-gold-500 px-4 py-2 text-sm font-semibold text-forest-950">
          <Link href="/admin/club" className="underline">👀 Previewing draft version {club.preview.version}. Only you see this.</Link>
          <div className="w-20 shrink-0"><ActionButton action={setClubPreview.bind(null, false)} label="Exit" className="min-h-9 w-full rounded-lg bg-forest-900 px-2 text-xs text-white" /></div>
        </div>
      )}
      {club.isDemo && (
        <div role="note" className="mx-auto w-full max-w-xl shrink-0 bg-gold-100 px-4 py-2 text-sm text-forest-950">
          <b>You&apos;re in the Pine Hollow demo.</b> It&apos;s a made-up club, so change anything you like: it puts itself back every few hours.{" "}
          <a href={`https://${ROOT_DOMAIN}/#enquire`} className="font-semibold underline">Bring it to your club</a>
        </div>
      )}
      <div id="app-scroll" className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain">
        <main className="mx-auto max-w-xl px-4 pb-10 pt-4">
          {isMember ? children : isSuspended ? (
            <div className="card space-y-3 p-5">
              <h1 className="font-display text-2xl text-forest-900">Your {b.clubName} membership is on hold</h1>
              <p className="text-sm text-slate">An admin has suspended your access to the app. If you think that&apos;s a mistake, talk to the club.</p>
              <form action={signOut}><button className="btn-outline w-full">Sign out</button></form>
            </div>
          ) : (
            // signed in, but not a member of this club: waiting for approval, or can ask
            <NotAMember clubName={b.clubName} email={profile.email} />
          )}
        </main>
      </div>
      <BottomNav bets={hasFeature(club, "bets")} />
      <AlertNavigator />
    </div>
    </UnitsProvider>
  );
}
