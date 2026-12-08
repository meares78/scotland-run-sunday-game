import { safeBranding } from "@/lib/club";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const b = await safeBranding();
  return (
    <div className="min-h-screen bg-forest-900 px-5 pb-10 pt-[calc(env(safe-area-inset-top)+48px)]">
      <div className="mx-auto max-w-sm">
        <div className="mb-8 text-center text-white">
          {b.clubName && b.clubName !== b.appName && <p className="text-xs font-semibold uppercase tracking-[0.25em] text-gold-500">{b.clubName}</p>}
          <p className="font-display text-4xl">{b.appName}</p>
          <div className="mx-auto mt-3 h-px w-16 bg-gold-500" />
        </div>
        {children}
      </div>
    </div>
  );
}
