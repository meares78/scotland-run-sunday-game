"use client";

import { useUnits } from "@/components/Units";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { FEATURES, RANK_BY, TIME_ZONES, WEEKDAYS, closeLabel, diffClubConfig, featureOn, validateClubConfig, type ClubConfig, type SeriesOption } from "@/lib/clubConfig";
import { FormatsEditor } from "./FormatsEditor";
import { saveClubDraft } from "./actions";

/** Edit the club's settings. Saving makes (or updates) a draft; publishing happens separately. */
export function ClubSettingsForm({ initial, base, series, exchangeOn }: { initial: ClubConfig; base: ClubConfig; series: SeriesOption[]; exchangeOn: boolean | null }) {
  const router = useRouter();
  const [c, setC] = useState<ClubConfig>(structuredClone(initial));
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const b = c.settings.branding ?? {};
  const setBranding = (k: keyof NonNullable<typeof b>, v: string) => setC({ ...c, settings: { ...c.settings, branding: { ...b, [k]: v } } });
  const check = validateClubConfig(c, series.map((s) => s.id));
  const u = useUnits();
  const changes = useMemo(() => diffClubConfig(base, check.ok ? check.config : c, series, u), [base, c, check, series, u]);
  const unsaved = JSON.stringify(c) !== JSON.stringify(initial);
  const days = c.settings.game_days ?? [];
  const setDays = (game_days: typeof days, main_day = c.settings.main_day) => {
    const sorted = [...game_days].sort((x, y) => ((x.day + 6) % 7) - ((y.day + 6) % 7));
    const main = sorted.some((d) => d.day === main_day) ? main_day : sorted[0]?.day;
    setC({ ...c, settings: { ...c.settings, game_days: sorted, main_day: main } });
  };
  // new days start with the main day's sign-up close (or the day before at 6 PM)
  const defaultClose = days.find((x) => x.day === c.settings.main_day)?.closes ?? days.find((x) => x.closes)?.closes ?? { days_before: 1, time: "18:00" };
  const setClose = (day: number, closes: { days_before: number; time: string }) => setDays(days.map((x) => (x.day === day ? { ...x, closes } : x)));
  const formats = c.settings.formats ?? [];
  const usedBy: Record<string, string[]> = {};
  for (const d of days) if (d.format) usedBy[d.format] = [...(usedBy[d.format] ?? []), WEEKDAYS.find((w) => w.day === d.day)!.name];
  const text = (k: "club_name" | "app_name" | "full_name" | "description", label: string, help: string, max: number) => (
    <div>
      <label className="label" htmlFor={`cs-${k}`}>{label}</label>
      {k === "description"
        ? <textarea id={`cs-${k}`} aria-describedby={`cs-${k}-help`} className="field min-h-20" maxLength={max} value={b[k] ?? ""} onChange={(e) => setBranding(k, e.target.value)} />
        : <input id={`cs-${k}`} aria-describedby={`cs-${k}-help`} className="field" maxLength={max} value={b[k] ?? ""} onChange={(e) => setBranding(k, e.target.value)} />}
      <p id={`cs-${k}-help`} className="mt-1 text-xs text-slate">{help}</p>
    </div>
  );

  return (
    <section className="card space-y-5 p-5">
      <div className="space-y-3">
        <h2 className="font-display text-xl text-forest-900">Names</h2>
        {text("club_name", "Club name", "Shown small above the app name, e.g. “Scotland Run”.", 60)}
        {text("app_name", "App name", "The big name on the sign-in page, header and home-screen icon, e.g. “Sunday Game”.", 30)}
        {text("full_name", "Full name", "Used when the app is installed, e.g. “Scotland Run Sunday Game”. Leave blank to combine the two.", 80)}
        {text("description", "Description", "One line for search results and link previews.", 200)}
      </div>

      <div className="space-y-3">
        <h2 className="font-display text-xl text-forest-900">Schedule</h2>
        <div>
          <label className="label" htmlFor="cs-tz">Time zone</label>
          <select id="cs-tz" aria-describedby="cs-tz-help" className="field" value={c.timeZone} onChange={(e) => setC({ ...c, timeZone: e.target.value })}>
            {!TIME_ZONES.some((z) => z.id === c.timeZone) && <option value={c.timeZone}>{c.timeZone}</option>}
            {TIME_ZONES.map((z) => <option key={z.id} value={z.id}>{z.label} ({z.id})</option>)}
          </select>
          <p id="cs-tz-help" className="mt-1 text-xs text-slate">Sign-up close times, new games and the exchange cutoff follow this.</p>
        </div>
        <fieldset>
          <legend className="label">Game days</legend>
          <p className="mb-2 text-xs text-slate">Switch on the days your club plays, name each game, and pick the main one (Home opens on it and the test game copies it). New days start with the main day&apos;s course, rules and sign-up close. A new close time also moves this week&apos;s game if its sign-ups are still open; a field the organizer has locked stays locked. Switching a day off stops new games; games people already signed up for stay.</p>
          <ul className="divide-y divide-line rounded-xl border border-line">
            {WEEKDAYS.map((w) => {
              const d = days.find((x) => x.day === w.day);
              return (
                <li key={w.day} className="space-y-2 p-3">
                  <label className="flex items-center justify-between gap-3">
                    <span className="font-semibold">{w.name}</span>
                    <input type="checkbox" role="switch" aria-label={`Play on ${w.name}`} className="h-6 w-6 accent-forest-700" checked={Boolean(d)}
                      onChange={(e) => setDays(e.target.checked ? [...days, { day: w.day, name: `${w.name} Game`, format: formats[0]?.key ?? null, closes: { ...defaultClose } }] : days.filter((x) => x.day !== w.day))} />
                  </label>
                  {d && (
                    <>
                      <div className="flex items-center gap-3">
                        <input className="field min-h-10 flex-1 py-1" maxLength={40} aria-label={`${w.name} game name`} value={d.name}
                          onChange={(e) => setDays(days.map((x) => (x.day === w.day ? { ...x, name: e.target.value } : x)))} />
                        <label className="flex shrink-0 items-center gap-2 text-sm">
                          <input type="radio" name="main_day" className="h-5 w-5 accent-forest-700" aria-label={`${w.name} is the main day`}
                            checked={c.settings.main_day === w.day} onChange={() => setDays(days, w.day)} />
                          Main
                        </label>
                      </div>
                      <select className="field min-h-10 py-1 text-sm" aria-label={`${w.name} usual format`} value={d.format ?? ""}
                        onChange={(e) => setDays(days.map((x) => (x.day === w.day ? { ...x, format: e.target.value || null } : x)))}>
                        {formats.map((f) => <option key={f.key} value={f.key}>Usually: {f.name}</option>)}
                        <option value="">Its own game (not scored in the app)</option>
                      </select>
                      {d.closes && (
                        <div className="space-y-1">
                          <p className="text-sm font-semibold">Sign-ups close</p>
                          <div className="flex gap-2">
                            <select className="field min-h-10 flex-1 py-1 text-sm" aria-label={`${w.name} sign-ups close: which day`} value={d.closes.days_before}
                              onChange={(e) => setClose(w.day, { ...d.closes!, days_before: Number(e.target.value) })}>
                              {[0, 1, 2, 3, 4, 5, 6].map((n) => (
                                <option key={n} value={n}>{n === 0 ? `Game day (${w.name})` : `${n === 1 ? "The day" : `${n} days`} before (${WEEKDAYS.find((x) => x.day === (w.day - n + 7) % 7)!.name})`}</option>
                              ))}
                            </select>
                            <input type="time" step={900} required className="field min-h-10 w-32 py-1 text-sm" aria-label={`${w.name} sign-ups close: time`} value={d.closes.time}
                              onChange={(e) => e.target.value && setClose(w.day, { ...d.closes!, time: e.target.value.slice(0, 5) })} />
                          </div>
                          <p className="text-xs text-slate">Closes {closeLabel(w.day, d.closes)}. Golfers can sign up or drop out until then.</p>
                        </div>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </fieldset>
      </div>

      <div className="space-y-2">
        <h2 className="font-display text-xl text-forest-900">Features</h2>
        {FEATURES.map((f) => {
          const on = featureOn(c.settings, f.key);
          const needsBets = !["bets", "season", "live_scoring"].includes(f.key) && c.settings.features?.bets === false;
          return (
            <label key={f.key} className="flex items-start justify-between gap-3 py-1">
              <span><span className="block font-semibold">{f.label}</span>
                <span className="block text-xs text-slate">{f.help}{needsBets ? " (Needs Side bets on.)" : ""}</span></span>
              <input type="checkbox" role="switch" aria-label={f.label} className="mt-1 h-6 w-6 shrink-0 accent-forest-700" checked={on}
                onChange={(e) => setC({ ...c, settings: { ...c.settings, features: { ...c.settings.features, [f.key]: e.target.checked } } })} />
            </label>
          );
        })}
        {exchangeOn !== null && (
          // the exchange has its own controls: switches take effect at once and each one is logged with a reason
          <Link href="/admin/exchange" className="flex items-start justify-between gap-3 py-1">
            <span><span className="block font-semibold">Betting Exchange</span>
              <span className="block text-xs text-slate">Play credits only. Switched on and off on its own screen, right away (no draft), with markets and limits.</span></span>
            <span className={`pill mt-1 shrink-0 ${exchangeOn ? "bg-forest-100 text-forest-800" : "bg-line text-slate"}`}>{exchangeOn ? "On" : "Off"} ›</span>
          </Link>
        )}
      </div>

      <div className="space-y-2">
        <h2 className="font-display text-xl text-forest-900">Formats</h2>
        <p className="-mt-1 text-xs text-slate">The games your club plays, each with its own fees and payout rules. Give each game day its usual format above; the organizer can pick a different one for any week before groups are made. Changes apply to future games and games still open for sign-up. Games underway or finished keep their rules.</p>
        <FormatsEditor formats={formats} usedBy={usedBy} onChange={(f) => setC({ ...c, settings: { ...c.settings, formats: f } })} />
      </div>

      <fieldset className="space-y-1">
        <legend className="font-display text-xl text-forest-900">Season leaderboard ranks by</legend>
        {RANK_BY.map((r) => (
          <label key={r.key} className="flex min-h-11 items-center gap-3">
            <input type="radio" name="rank_by" className="h-5 w-5 accent-forest-700" checked={(c.settings.season?.rank_by ?? "winnings") === r.key}
              onChange={() => setC({ ...c, settings: { ...c.settings, season: { rank_by: r.key } } })} />
            {r.label}
          </label>
        ))}
      </fieldset>

      <div className="rounded-xl bg-cream p-3 text-sm">
        <p className="font-semibold text-forest-900">{changes.length ? `Compared with what's live: ${changes.length} change${changes.length === 1 ? "" : "s"}` : "Same as what's live"}</p>
        {changes.length > 0 && (
          <ul className="mt-1 space-y-0.5">
            {changes.map((ch) => <li key={ch.what}><b>{ch.what}:</b> {ch.from} → {ch.to}</li>)}
          </ul>
        )}
      </div>
      {!check.ok && <p role="alert" className="text-sm font-semibold text-bogey">{check.errors.join(" ")}</p>}

      <label className="block">
        <span className="label">Note (optional, kept in the history)</span>
        <input className="field" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Turning on Vegas for the member-guest" />
      </label>
      <button className="btn-primary w-full" disabled={pending || !check.ok || (!unsaved && !note)}
        onClick={() => start(async () => {
          setMsg(null);
          const r = await saveClubDraft(c, note);
          setMsg({ ok: r.ok, text: r.ok ? r.message ?? "Saved." : r.error });
          // the form reloads with the saved draft; the draft card at the top confirms it
          if (r.ok) { setNote(""); router.refresh(); document.getElementById("app-scroll")?.scrollTo({ top: 0, behavior: "smooth" }); }
        })}>
        {pending ? "Saving…" : "Save as draft"}
      </button>
      {msg && <p role="status" className={`text-sm font-semibold ${msg.ok ? "text-forest-700" : "text-bogey"}`}>{msg.text}</p>}
    </section>
  );
}
