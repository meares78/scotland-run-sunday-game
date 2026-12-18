import Link from "next/link";
import { notFound } from "next/navigation";
import { getViewer } from "@/lib/data";
import { dbFail } from "@/lib/dbError";
import { ActionButton } from "@/components/ActionButton";
import { CreateClub } from "./CreateClub";
import { clubAddress } from "@/lib/hosts";
import { FORM_PLANS } from "@/lib/pricing";
import { markEnquiryHandled, setClubExchange, setMoneyMode, switchClub } from "./actions";

export const metadata = { title: "Platform" };

type Row = {
  id: string; slug: string; name: string; time_zone: string; created_at: string; members: number; admins: string[];
  pending_invites: number; exchange_on: boolean; game_days: number; has_course: boolean; i_am_member: boolean; money_mode: "money" | "credits";
};

export default async function PlatformPage() {
  const { supabase, userId, club } = await getViewer();
  const { data: owner } = await supabase.from("platform_owners").select("user_id").eq("user_id", userId).maybeSingle();
  if (!owner) notFound();
  const { data, error } = await supabase.rpc("platform_clubs");
  if (error) dbFail(error);
  const rows = (data ?? []) as Row[];
  const { data: enquiries } = await supabase.from("club_enquiries").select("*").order("created_at", { ascending: false }).limit(30);
  const open = (enquiries ?? []).filter((e) => !e.handled);
  return (
    <div className="space-y-4">
      <Link href="/more" className="text-sm font-semibold text-forest-700">← More</Link>
      <header>
        <p className="eyebrow">Platform owner</p>
        <h1 className="font-display text-3xl text-forest-900">Clubs</h1>
        <p className="text-sm text-slate">Every club on the app. You see a club&apos;s golfers and games only if you&apos;re a member of it.</p>
      </header>
      <a href="/analytics" className="card flex items-center justify-between p-4">
        <span><span className="block font-semibold text-forest-900">📊 Analytics</span><span className="text-sm text-slate">Usage, features, retention and health across every club</span></span>
        <span aria-hidden className="text-gold-600">›</span>
      </a>
      <section className={`card space-y-3 p-4 ${open.length ? "border-2 border-gold-500" : ""}`}>
        <h2 className="font-semibold text-forest-900">✉️ Club enquiries{open.length ? ` (${open.length} new)` : ""}</h2>
        {!(enquiries ?? []).length && <p className="text-sm text-slate">None yet. They come from the form on membersgame.com.</p>}
        <ul className="space-y-3">
          {(enquiries ?? []).map((e) => (
            <li key={e.id} className={`space-y-1 rounded-xl p-3 text-sm ${e.handled ? "bg-white ring-1 ring-line" : "bg-forest-50"}`}>
              <p className="font-semibold text-forest-900">{e.club}{e.location ? `, ${e.location}` : ""}</p>
              <p>{e.name} · <a href={`mailto:${e.email}`} className="text-forest-700 underline">{e.email}</a>{e.phone ? <> · <a href={`tel:${e.phone}`} className="text-forest-700 underline">{e.phone}</a></> : null}</p>
              {e.source === "pricing" && (
                <p className="flex flex-wrap gap-1.5">
                  <span className="pill bg-forest-900 text-gold-100">Pricing page</span>
                  {e.plan && <span className="pill bg-gold-100 text-forest-900">{FORM_PLANS.find((p) => p.value === e.plan)?.label ?? e.plan}</span>}
                  {e.intent && e.intent !== "general" && <span className="pill bg-white text-forest-900 ring-1 ring-line">{String(e.intent).replace("_", " ")}</span>}
                  {e.founding_interest && <span className="pill bg-gold-500 text-forest-950">Founding Club interest</span>}
                </p>
              )}
              {(e.referrer_host || e.utm_source || e.utm_campaign) && (
                <p className="text-slate">Came from: {[e.referrer_host, [e.utm_source, e.utm_medium, e.utm_campaign].filter(Boolean).join(" / ")].filter(Boolean).join(" · ")}</p>
              )}
              {(e.role || e.games) && <p className="text-slate">{[e.role, e.games && `${e.games} recurring game${e.games === "1" ? "" : "s"}`].filter(Boolean).join(" · ")}</p>}
              {e.players && <p className="text-slate">{e.source === "pricing" ? "Participating golfers" : "Players in a typical game"}: {e.players}</p>}
              {e.message && <p className="whitespace-pre-line">{e.message}</p>}
              <p className="text-xs text-slate">{new Date(e.created_at).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}{e.emailed ? " · emailed to you" : ""}</p>
              {!e.handled && <div className="w-40"><ActionButton action={markEnquiryHandled.bind(null, e.id)} label="Mark handled" className="btn-quiet min-h-10 w-full px-3 text-sm" /></div>}
            </li>
          ))}
        </ul>
      </section>
      {rows.map((c) => {
        const steps = [c.has_course ? "✓ course" : "no course yet", c.game_days ? `✓ ${c.game_days} game day${c.game_days === 1 ? "" : "s"}` : "no game days yet"];
        return (
          <section key={c.id} className="card space-y-2 p-4 text-sm">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-semibold text-forest-900">{c.name}{c.id === club.id && <span className="pill ml-2 bg-forest-100 text-forest-800">viewing</span>}</h2>
                <p className="text-slate">{c.slug} · {c.time_zone.replace("_", " ")}</p>
                <a href={clubAddress(c.slug)} className="break-all text-sm font-semibold text-forest-700">{clubAddress(c.slug).replace("https://", "")}</a>
              </div>
              {c.i_am_member && c.id !== club.id && (
                <form action={switchClub.bind(null, c.id, true)}><button className="btn-outline min-h-10 px-3 text-sm">Open</button></form>
              )}
            </div>
            <p>{c.members} member{c.members === 1 ? "" : "s"}{c.pending_invites ? ` · ${c.pending_invites} invited, not signed up yet` : ""} · {steps.join(" · ")}</p>
            <p className="text-slate">Admins: {c.admins.length ? c.admins.join(", ") : "none yet"}</p>
            <div className="flex items-center justify-between gap-2 border-t border-line pt-2">
              <span>Amounts: <b>{c.money_mode === "credits" ? "play credits" : "dollars"}</b></span>
              <div className="w-40">
                <ActionButton action={setMoneyMode.bind(null, c.id, c.money_mode === "credits" ? "money" : "credits")}
                  label={c.money_mode === "credits" ? "Use dollars" : "Use credits"} className="btn-quiet min-h-10 w-full px-3 text-sm"
                  confirm={c.money_mode === "credits"
                    ? `Show ${c.name}'s amounts in dollars? Golfers will see $ amounts, Venmo buttons and "paid" boxes.`
                    : `Show ${c.name}'s amounts as play credits? Golfers see credits instead of dollars, and the Venmo buttons and "paid" boxes go away.`} />
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Betting Exchange: <b>{c.exchange_on ? "on" : "off"}</b></span>
              <div className="w-40">
                <ActionButton action={setClubExchange.bind(null, c.id, !c.exchange_on)} label={c.exchange_on ? "Turn off" : "Turn on"}
                  className="btn-quiet min-h-10 w-full px-3 text-sm" confirm={c.exchange_on ? `Turn off ${c.name}'s exchange?` : `Turn on ${c.name}'s exchange? Its admin can also switch it.`} />
              </div>
            </div>
          </section>
        );
      })}
      <CreateClub />
    </div>
  );
}
