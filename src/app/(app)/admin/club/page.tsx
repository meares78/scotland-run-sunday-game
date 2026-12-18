import Link from "next/link";
import { notFound } from "next/navigation";
import { getViewer } from "@/lib/data";
import { dbFail } from "@/lib/dbError";
import { closeFromOffset, diffClubConfig, gameDaysFromSeries, type ClubConfig } from "@/lib/clubConfig";
import type { ClubSettings } from "@/lib/club";
import { ActionButton } from "@/components/ActionButton";
import { ClubSettingsForm } from "./ClubSettingsForm";
import { unitsFor } from "@/lib/units";
import { getSettings } from "@/lib/exchange";
import { discardClubDraft, publishClubDraft, restoreClubVersion, setClubPreview } from "./actions";

export const metadata = { title: "Club settings" };

type Version = {
  version: number; status: "draft" | "published" | "archived"; time_zone: string; settings: ClubSettings; note: string | null;
  based_on: number | null; created_at: string; updated_at: string; published_at: string | null;
  author: { first_name: string; last_name: string } | null; publisher: { first_name: string; last_name: string } | null;
};

const when = (ts: string | null, tz: string) => (ts ? new Date(ts).toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const who = (p: { first_name: string; last_name: string } | null) => (p ? `${p.first_name} ${p.last_name}`.trim() : "setup");

export default async function ClubSettingsPage() {
  const { supabase, isAdmin, club } = await getViewer();
  if (!isAdmin) notFound();
  const [{ data, error }, { data: days }, exchange] = await Promise.all([
    supabase.from("club_config_versions")
      .select("version, status, time_zone, settings, note, based_on, created_at, updated_at, published_at, author:profiles!club_config_versions_created_by_fkey ( first_name, last_name ), publisher:profiles!club_config_versions_published_by_fkey ( first_name, last_name )")
      .eq("club_id", club.id).order("version", { ascending: false }),
    supabase.from("game_series").select("id, name, short_name, day_of_week, active, sort_order, registration_close_offset").eq("club_id", club.id).order("sort_order"),
    getSettings(),
  ]);
  if (error) dbFail(error);
  const versions = (data ?? []) as unknown as Version[];
  const live = versions.find((v) => v.status === "published");
  const draft = versions.find((v) => v.status === "draft");
  if (!live) return <p className="card p-5 text-slate">This club has no published settings yet.</p>;
  const series = (days ?? []).map((d) => ({ id: d.id, label: d.short_name }));
  // settings saved before game days were a setting: fill them in from the club's day records
  const fill = gameDaysFromSeries((days ?? []).filter((d) => d.active), live.settings.primary_series_id);
  // and sign-up close times: days without one show the time their games close today
  const closeOf = (day: number) => closeFromOffset((days ?? []).find((d) => d.active && d.day_of_week === day)?.registration_close_offset as string | undefined);
  const asConfig = (v: Version): ClubConfig => {
    // (a club with no weekly days, like a trip, has nothing to fill in)
    const s = v.settings.game_days || fill.game_days.length === 0 ? v.settings : { ...v.settings, ...fill };
    const game_days = s.game_days?.map((d) => (d.closes ? d : (() => { const c = closeOf(d.day); return c ? { ...d, closes: c } : d; })()));
    // and formats: older versions without them keep whatever is live
    return { timeZone: v.time_zone, settings: { ...s, ...(game_days ? { game_days } : {}), formats: v.settings.formats ?? live.settings.formats } };
  };
  const changes = draft ? diffClubConfig(asConfig(live), asConfig(draft), series, unitsFor(club.moneyMode)) : [];
  const tz = club.timeZone;

  return (
    <div className="space-y-4">
      <Link href="/admin" className="text-sm font-semibold text-forest-700">← Admin</Link>
      <header>
        <p className="eyebrow">Administration</p>
        <h1 className="font-display text-3xl text-forest-900">Club settings</h1>
        <p className="text-sm text-slate">Changes are saved as a draft first. Preview it, then publish when it looks right. Every version is kept, so you can go back.</p>
      </header>

      <section className="card space-y-1 p-4 text-sm">
        <p><span className="pill mr-2 bg-forest-100 text-forest-800">Live</span>Version {live.version}, published {when(live.published_at, tz)} by {who(live.publisher)}</p>
        {live.note && <p className="text-slate">“{live.note}”</p>}
      </section>

      {draft && (
        <section className="card space-y-3 border-2 border-gold-500 p-4">
          <p className="text-sm"><span className="pill mr-2 bg-gold-500 text-forest-950">Draft</span>Version {draft.version}, saved {when(draft.updated_at, tz)} by {who(draft.author)}
            {draft.based_on && draft.based_on !== live.version ? ` (started from version ${draft.based_on})` : ""}</p>
          {draft.note && <p className="text-sm text-slate">“{draft.note}”</p>}
          {changes.length ? (
            <ul className="space-y-0.5 text-sm">{changes.map((c) => <li key={c.what}><b>{c.what}:</b> {c.from} → {c.to}</li>)}</ul>
          ) : <p className="text-sm text-slate">The draft is the same as what&apos;s live.</p>}
          <div className="grid grid-cols-2 gap-2">
            {club.preview
              ? <ActionButton action={setClubPreview.bind(null, false)} label="Stop previewing" className="btn-outline w-full" />
              : <ActionButton action={setClubPreview.bind(null, true)} label="👀 Preview the app" className="btn-outline w-full" />}
            <ActionButton action={discardClubDraft} label="Discard draft" className="btn-quiet w-full border border-line"
              confirm="Throw away this draft? What's live stays as it is." confirmLabel="Discard" />
          </div>
          <ActionButton action={publishClubDraft} label={`Publish version ${draft.version}`}
            confirm={`Publish now? Every golfer sees ${changes.length ? "these changes" : "this version"} right away. You can restore the current version later from the history.`}
            confirmLabel="Publish" />
          {club.preview && <p className="text-xs text-slate">You&apos;re seeing the draft across the app (names, Home, menus). Only you can see it. Settings the database enforces, like which bet types are allowed, switch over when you publish.</p>}
        </section>
      )}

      <ClubSettingsForm key={`${draft?.version ?? live.version}-${draft?.updated_at ?? live.published_at}`}
        initial={asConfig(draft ?? live)} base={asConfig(live)} series={series} exchangeOn={exchange ? exchange.enabled : null} />

      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate">History</h2>
        <ol className="card divide-y divide-line">
          {versions.filter((v) => v.status !== "draft").map((v) => (
            <li key={v.version} className="flex items-center justify-between gap-3 p-3 text-sm">
              <span>
                <b>Version {v.version}</b>{v.status === "published" ? " · live" : ""}
                <span className="block text-xs text-slate">{when(v.published_at, tz)} · {who(v.publisher)}{v.note ? ` · “${v.note}”` : ""}</span>
              </span>
              {v.status === "archived" && (
                <div className="w-32 shrink-0">
                  <ActionButton action={restoreClubVersion.bind(null, v.version)} label="Restore" className="btn-outline min-h-10 w-full px-3 text-sm"
                    confirm={`Copy version ${v.version} into the draft${draft ? " (replacing the current draft)" : ""}? Nothing goes live until you publish.`} confirmLabel="Copy to draft" />
                </div>
              )}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
