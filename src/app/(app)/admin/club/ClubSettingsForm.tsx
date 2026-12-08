"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FEATURES, RANK_BY, TIME_ZONES, diffClubConfig, validateClubConfig, type ClubConfig, type SeriesOption } from "@/lib/clubConfig";
import { saveClubDraft } from "./actions";

/** Edit the club's settings. Saving makes (or updates) a draft; publishing happens separately. */
export function ClubSettingsForm({ initial, base, series }: { initial: ClubConfig; base: ClubConfig; series: SeriesOption[] }) {
  const router = useRouter();
  const [c, setC] = useState<ClubConfig>(structuredClone(initial));
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const b = c.settings.branding ?? {};
  const setBranding = (k: keyof NonNullable<typeof b>, v: string) => setC({ ...c, settings: { ...c.settings, branding: { ...b, [k]: v } } });
  const check = validateClubConfig(c, series.map((s) => s.id));
  const changes = useMemo(() => diffClubConfig(base, check.ok ? check.config : c, series), [base, c, check, series]);
  const unsaved = JSON.stringify(c) !== JSON.stringify(initial);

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
        <div>
          <label className="label" htmlFor="cs-day">Main game day</label>
          <select id="cs-day" aria-describedby="cs-day-help" className="field" value={c.settings.primary_series_id ?? ""} onChange={(e) => setC({ ...c, settings: { ...c.settings, primary_series_id: e.target.value || undefined } })}>
            {series.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          <p id="cs-day-help" className="mt-1 text-xs text-slate">Home opens on this day, the test game copies it, and the tee list comes from its course.</p>
        </div>
      </div>

      <div className="space-y-2">
        <h2 className="font-display text-xl text-forest-900">Features</h2>
        {FEATURES.map((f) => {
          const on = c.settings.features?.[f.key] !== false;
          const needsBets = f.key !== "bets" && f.key !== "season" && c.settings.features?.bets === false;
          return (
            <label key={f.key} className="flex items-start justify-between gap-3 py-1">
              <span><span className="block font-semibold">{f.label}</span>
                <span className="block text-xs text-slate">{f.help}{needsBets ? " (Needs Side bets on.)" : ""}</span></span>
              <input type="checkbox" role="switch" aria-label={f.label} className="mt-1 h-6 w-6 shrink-0 accent-forest-700" checked={on}
                onChange={(e) => setC({ ...c, settings: { ...c.settings, features: { ...c.settings.features, [f.key]: e.target.checked } } })} />
            </label>
          );
        })}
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
