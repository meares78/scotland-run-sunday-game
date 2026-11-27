export function FieldStatus({ count, min }: { count: number; min: number }) {
  const met = count >= min;
  const pct = Math.min(100, Math.round((count / min) * 100));
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <p className="text-sm font-semibold text-slate">
          <span className="font-display text-3xl text-forest-900">{count}</span> playing
        </p>
        <span className={`pill ${met ? "bg-forest-100 text-forest-800" : "bg-gold-100 text-gold-600"}`}>
          {met ? "✓ Official game" : `Need ${min - count} more for an official game`}
        </span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={min} aria-valuenow={count} aria-label={`${count} of ${min} minimum`}>
        <div className={`h-full rounded-full ${met ? "bg-forest-700" : "bg-gold-500"}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
