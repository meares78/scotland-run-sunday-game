"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { FEATURES, RANK_BY, TIME_ZONES, WEEKDAYS, diffClubConfig, examplePayout, fullRules, validateClubConfig, type ClubConfig, type FullRules, type SeriesOption } from "@/lib/clubConfig";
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
  const changes = useMemo(() => diffClubConfig(base, check.ok ? check.config : c, series), [base, c, check, series]);
  const unsaved = JSON.stringify(c) !== JSON.stringify(initial);
  const days = c.settings.game_days ?? [];
  const rules = fullRules(c.settings.rules);
  const setRule = <K extends keyof FullRules>(k: K, v: FullRules[K]) => setC({ ...c, settings: { ...c.settings, rules: { ...rules, [k]: v } } });
  const [field, setField] = useState(12);
  const ex = examplePayout(rules, field);
  const $ = (cents: number) => `$${(cents / 100).toLocaleString("en-US")}`;
  // a number box that keeps what's typed and stores it as the rule's unit
  const num = (id: string, label: string, value: number, set: (n: number) => void, opts: { min: number; max: number; step?: number; prefix?: string; suffix?: string; help?: string; fill?: boolean }) => (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <div className="flex min-w-0 items-center gap-1.5">
        {opts.prefix && <span className="text-slate">{opts.prefix}</span>}
        <input id={id} type="number" inputMode="numeric" className={`field ${opts.fill ? "w-full min-w-0 px-3" : "w-28"}`} min={opts.min} max={opts.max} step={opts.step ?? 1}
          aria-describedby={opts.help ? `${id}-help` : undefined} value={Number.isFinite(value) ? value : ""}
          onChange={(e) => set(e.target.value === "" ? NaN : Number(e.target.value))} />
        {opts.suffix && <span className="text-sm text-slate">{opts.suffix}</span>}
      </div>
      {opts.help && <p id={`${id}-help`} className="mt-1 text-xs text-slate">{opts.help}</p>}
    </div>
  );
  const setDays = (game_days: typeof days, main_day = c.settings.main_day) => {
    const sorted = [...game_days].sort((x, y) => ((x.day + 6) % 7) - ((y.day + 6) % 7));
    const main = sorted.some((d) => d.day === main_day) ? main_day : sorted[0]?.day;
    setC({ ...c, settings: { ...c.settings, game_days: sorted, main_day: main } });
  };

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
          <p className="mb-2 text-xs text-slate">Switch on the days your club plays, name each game, and pick the main one (Home opens on it and the test game copies it). New days start with the main day&apos;s course, rules and sign-up cutoff. Switching a day off stops new games; games people already signed up for stay.</p>
          <ul className="divide-y divide-line rounded-xl border border-line">
            {WEEKDAYS.map((w) => {
              const d = days.find((x) => x.day === w.day);
              return (
                <li key={w.day} className="space-y-2 p-3">
                  <label className="flex items-center justify-between gap-3">
                    <span className="font-semibold">{w.name}</span>
                    <input type="checkbox" role="switch" aria-label={`Play on ${w.name}`} className="h-6 w-6 accent-forest-700" checked={Boolean(d)}
                      onChange={(e) => setDays(e.target.checked ? [...days, { day: w.day, name: `${w.name} Game` }] : days.filter((x) => x.day !== w.day))} />
                  </label>
                  {d && (
                    <div className="flex items-center gap-3">
                      <input className="field min-h-10 flex-1 py-1" maxLength={40} aria-label={`${w.name} game name`} value={d.name}
                        onChange={(e) => setDays(days.map((x) => (x.day === w.day ? { ...x, name: e.target.value } : x)))} />
                      <label className="flex shrink-0 items-center gap-2 text-sm">
                        <input type="radio" name="main_day" className="h-5 w-5 accent-forest-700" aria-label={`${w.name} is the main day`}
                          checked={c.settings.main_day === w.day} onChange={() => setDays(days, w.day)} />
                        Main
                      </label>
                    </div>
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
        {exchangeOn !== null && (
          // the exchange has its own controls: switches take effect at once and each one is logged with a reason
          <Link href="/admin/exchange" className="flex items-start justify-between gap-3 py-1">
            <span><span className="block font-semibold">Betting Exchange</span>
              <span className="block text-xs text-slate">Play credits only. Switched on and off on its own screen, right away (no draft), with markets and limits.</span></span>
            <span className={`pill mt-1 shrink-0 ${exchangeOn ? "bg-forest-100 text-forest-800" : "bg-line text-slate"}`}>{exchangeOn ? "On" : "Off"} ›</span>
          </Link>
        )}
      </div>

      <div className="space-y-4">
        <h2 className="font-display text-xl text-forest-900">Game rules</h2>
        <p className="-mt-2 text-xs text-slate">Changes apply to future games and to games still open for sign-up. Games already underway or finished keep the rules they were played under.</p>
        <div className="grid grid-cols-3 gap-3">
          {num("r-lownet", "Low net", rules.feeLowNetCents / 100, (n) => setRule("feeLowNetCents", Math.round(n * 100)), { min: 0, max: 1000, prefix: "$", fill: true })}
          {num("r-skins", "Skins", rules.feeSkinsCents / 100, (n) => setRule("feeSkinsCents", Math.round(n * 100)), { min: 0, max: 1000, prefix: "$", fill: true })}
          {num("r-twos", "Twos", rules.feeTwosCents / 100, (n) => setRule("feeTwosCents", Math.round(n * 100)), { min: 0, max: 1000, prefix: "$", fill: true })}
        </div>
        <p className="-mt-2 text-xs text-slate">Entry fees per golfer, whole dollars. Set one to $0 to drop that pot.</p>
        {num("r-min", "Golfers needed for an official game", rules.minPlayers, (n) => setRule("minPlayers", n), { min: 2, max: 60, suffix: "golfers", help: "Below this, the round is played but nothing is paid out." })}
        {num("r-paid", "Low net places paid", Math.round(rules.paidFraction * 100), (n) => setRule("paidFraction", n / 100), { min: 5, max: 50, step: 5, suffix: "% of the field", help: "Rounded up: 25% of 10 golfers pays 3 places." })}
        {num("r-curve", "Last paid place gets", Math.round(rules.payoutLastToFirst * 100), (n) => setRule("payoutLastToFirst", n / 100), { min: 5, max: 100, step: 5, suffix: "% of first place", help: "With 2 to 5 places paid, the standard splits are used (e.g. 50/30/20)." })}
        <fieldset>
          <legend className="label">Skins</legend>
          <div className="flex gap-6">
            {(["gross", "net"] as const).map((b) => (
              <label key={b} className="flex min-h-11 items-center gap-2"><input type="radio" name="skinsBasis" className="h-5 w-5 accent-forest-700"
                checked={rules.skinsBasis === b} onChange={() => setRule("skinsBasis", b)} />{b === "gross" ? "Gross" : "Net"}</label>
            ))}
          </div>
          <label className="flex min-h-11 items-center justify-between gap-3">
            <span>A skin needs a birdie or better</span>
            <input type="checkbox" role="switch" aria-label="A skin needs a birdie or better" className="h-6 w-6 accent-forest-700"
              checked={rules.skinsMaxToPar === -1} onChange={(e) => setRule("skinsMaxToPar", e.target.checked ? -1 : null)} />
          </label>
        </fieldset>
        <label className="flex min-h-11 items-center justify-between gap-3">
          <span><span className="block">Twos count on par 3s only</span><span className="block text-xs text-slate">Off: a 2 on any hole counts.</span></span>
          <input type="checkbox" role="switch" aria-label="Twos count on par 3s only" className="h-6 w-6 accent-forest-700"
            checked={rules.twosParThreesOnly} onChange={(e) => setRule("twosParThreesOnly", e.target.checked)} />
        </label>
        {num("r-allow", "Handicap allowance", rules.allowancePct, (n) => setRule("allowancePct", n), { min: 50, max: 100, suffix: "% of course handicap", help: "100% = full handicap. Used when the organizer locks in handicaps." })}
        {num("r-group", "Golfers from the game in each group, at least", rules.minGolfersPerGroup, (n) => setRule("minGolfersPerGroup", n), { min: 1, max: 4, help: "Others in the group can be playing their own round." })}

        <div className="rounded-xl bg-cream p-3 text-sm">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="r-example" className="font-semibold text-forest-900">Example: a field of</label>
            <input id="r-example" type="number" className="field min-h-9 w-20 py-1" min={2} max={80} value={field}
              onChange={(e) => setField(Math.max(2, Math.min(80, Number(e.target.value) || 2)))} />
          </div>
          {ex.official ? (
            <ul className="mt-2 space-y-0.5">
              {rules.feeLowNetCents > 0 && <li><b>Low net</b> {$(ex.lowNet)}: {ex.places.map($).join(" · ")}</li>}
              {rules.feeSkinsCents > 0 && <li><b>Skins</b> {$(ex.skins)}, split among the skins won</li>}
              {rules.feeTwosCents > 0 && <li><b>Twos</b> {$(ex.twos)}, split among the twos made</li>}
            </ul>
          ) : <p className="mt-2 text-slate">Below the {rules.minPlayers}-golfer minimum: no official payouts.</p>}
        </div>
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
