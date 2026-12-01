"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { setGameFormat, setHomeSeries } from "@/app/(app)/actions";

export type DayChip = { id: string; short: string; nextDate: string | null; isHome: boolean };

/** Tue / Fri / Sat / Sun switcher at the top of Home. */
export function DayPicker({ days, selected, basePath = "/" }: { days: DayChip[]; selected: string; basePath?: string }) {
  return (
    <nav aria-label="Choose a game" className="grid grid-cols-4 gap-1.5">
      {days.map((d) => {
        const on = d.id === selected;
        return (
          <Link key={d.id} href={`${basePath}?day=${d.short.toLowerCase()}`} aria-current={on ? "page" : undefined}
            className={`flex min-h-16 flex-col items-center justify-center rounded-xl border px-1 text-center ${on ? "border-forest-800 bg-forest-800 text-white" : "border-line bg-paper text-forest-900"}`}>
            <span className="text-sm font-bold">{d.short.slice(0, 3)}{d.isHome ? " ★" : ""}</span>
            <span className={`text-[11px] ${on ? "text-forest-100" : "text-slate"}`}>{d.nextDate ?? "–"}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export function HomeGameButton({ seriesId, short, isHome }: { seriesId: string; short: string; isHome: boolean }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  if (isHome) return <p className="text-center text-xs text-slate">★ {short} is your home game: Home opens here.</p>;
  return (
    <div className="text-center">
      <button className="text-xs font-semibold text-forest-700 underline" disabled={pending}
        onClick={() => start(async () => { const r = await setHomeSeries(seriesId); setErr(r.ok ? null : r.error); })}>
        {pending ? "Saving…" : `Make ${short} my home game`}
      </button>
      {err && <p role="alert" className="text-xs text-birdie">{err}</p>}
    </div>
  );
}

/** Organizer/admin switch: this week's Tue/Fri/Sat game uses Sunday Game rules, or its own format. */
export function FormatSwitch({ gameId, short, format }: { gameId: string; short: string; format: "sunday_game" | "day_format" }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const next = format === "sunday_game" ? "day_format" : "sunday_game";
  return (
    <div className="space-y-1">
      <button className={format === "sunday_game" ? "btn-quiet w-full border border-line text-sm" : "btn-outline w-full"} disabled={pending}
        onClick={() => start(async () => { const r = await setGameFormat(gameId, next); setErr(r.ok ? null : r.error); })}>
        {pending ? "Switching…" : format === "sunday_game" ? `Switch back to the ${short} format` : "Play Sunday Game rules this week"}
      </button>
      {err && <p role="alert" className="text-sm font-semibold text-birdie">{err}</p>}
    </div>
  );
}
