export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-forest-900 px-5 pb-10 pt-[calc(env(safe-area-inset-top)+48px)]">
      <div className="mx-auto max-w-sm">
        <div className="mb-8 text-center text-white">
          <p className="text-xs font-semibold uppercase tracking-[0.25em] text-gold-500">Scotland Run</p>
          <p className="font-display text-4xl">Sunday Game</p>
          <div className="mx-auto mt-3 h-px w-16 bg-gold-500" />
        </div>
        {children}
      </div>
    </div>
  );
}
