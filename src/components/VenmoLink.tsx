"use client";

import { useUnits } from "./Units";

/** Opens the golfer's Venmo profile (the Venmo app on phones). */
export function VenmoLink({ handle, compact = false }: { handle: string | null | undefined; compact?: boolean }) {
  const u = useUnits();
  if (!handle || u.credits) return null;   // play credits: nothing to pay
  return (
    <a
      href={`https://venmo.com/u/${encodeURIComponent(handle)}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Pay @${handle} on Venmo`}
      className={`pill shrink-0 bg-[#e8f3fc] text-[#0b5fa5] ${compact ? "" : "min-h-9 px-3"}`}
    >
      Venmo
    </a>
  );
}
