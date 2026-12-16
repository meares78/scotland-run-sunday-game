import Link from "next/link";
import { getViewer } from "@/lib/data";
import { hasFeature, type ClubFeature } from "@/lib/club";
import { getState } from "@/apps/member-game/adaptive/home";
import { REASON_TEXTS } from "@/apps/member-game/adaptive/context";
import { explain } from "@/platform/adaptive/explain";
import { ActionButton } from "@/components/ActionButton";
import { CardControls } from "./CardControls";
import { pinCard, resetHome, setPersonalized, showCard } from "./actions";

/** The golfer's own homepage settings: keep at top, hide, show again, reset, turn off, and why each card is there. */
export default async function CustomizePage() {
  const { supabase, club } = await getViewer();
  const state = await getState(supabase, club.id);

  if (!state || !state.available) {
    return (
      <div className="space-y-4">
        <h1 className="font-display text-2xl text-forest-900">Your homepage</h1>
        <p className="card p-5 text-slate">The personalized homepage isn&apos;t switched on for {club.name} yet. Your homepage works as usual.</p>
        <Link href="/" className="btn-quiet w-full border border-line">Back to Home</Link>
      </div>
    );
  }

  const reg = new Map(state.registry.map((r) => [r.feature_key, r]));
  const prefs = state.prefs;
  const visible = (k: string) => {
    const r = reg.get(k);
    return r && (!r.club_feature || hasFeature(club, r.club_feature as ClubFeature));
  };
  const last = (state.last?.selected ?? []) as { key: string; band: string; reasons: string[] }[];
  // what's on the homepage now (from the last time it was shown), obligations aside: they always come first
  const onHome = last.filter((x) => x.band !== "mandatory" && visible(x.key));
  const fallbackOrder = state.registry.filter((r) => !r.mandatory && !r.wagering && visible(r.feature_key) && r.required_permission === "member" && !r.eligible_contexts.length)
    .map((r) => ({ key: r.feature_key, band: "default", reasons: ["default_order"] }));
  const list = onHome.length ? onHome : fallbackOrder;
  const hidden = Object.keys(prefs.dismissed).filter(visible);   // "_intro" and other notes aren't cards
  const changed = prefs.pinned.length > 0 || prefs.manual_order.length > 0 || hidden.length > 0;
  const shown = new Set([...list.map((x) => x.key), ...hidden]);
  const addable = state.registry.filter((r) => r.pinnable && !shown.has(r.feature_key) && visible(r.feature_key)
    && r.required_permission === "member" && !r.eligible_contexts.length);

  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-forest-900">Your homepage</h1>

      <section className="card space-y-3 p-5">
        <p className="font-semibold text-forest-900">{prefs.enabled ? "Personalized for you" : "Standard homepage"}</p>
        <p className="text-sm text-slate">
          {prefs.enabled
            ? "Home puts what you need right now at the top: a card to sign, scores to enter, your tee time, sign-ups closing. Keep a card at the top if you always want it there, or hide one you never use."
            : "Everyone's homepage, in the usual order. Turn personalization back on whenever you like."}
        </p>
        <ActionButton action={setPersonalized.bind(null, !prefs.enabled)} label={prefs.enabled ? "Use the standard homepage" : "Personalize my homepage"}
          className={prefs.enabled ? "btn-outline w-full" : "btn-primary w-full"} />
      </section>

      {prefs.enabled && (
        <>
          <section className="space-y-2">
            <h2 className="eyebrow">On your homepage</h2>
            <ul className="space-y-2">
              {list.map((x) => {
                const r = reg.get(x.key)!;
                return (
                  <li key={x.key} className="card p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold text-forest-900">{prefs.pinned.includes(x.key) ? "📌 " : ""}{r.display}</p>
                        <p className="text-sm text-slate">Why it&apos;s here: {explain(x.reasons, REASON_TEXTS)}</p>
                      </div>
                    </div>
                    <CardControls cardKey={x.key} pinned={prefs.pinned.includes(x.key)} pinnable={r.pinnable} dismissible={r.dismissible} />
                  </li>
                );
              })}
            </ul>
          </section>

          {hidden.length > 0 && (
            <section className="space-y-2">
              <h2 className="eyebrow">Hidden</h2>
              <ul className="space-y-2">
                {hidden.map((k) => (
                  <li key={k} className="card flex items-center justify-between gap-3 p-4">
                    <span className="font-semibold text-forest-900">{reg.get(k)?.display ?? k}</span>
                    <div className="w-28 shrink-0"><ActionButton action={showCard.bind(null, k)} label="Show" className="btn-outline w-full" /></div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {addable.length > 0 && (
            <section className="space-y-2">
              <h2 className="eyebrow">Add to your homepage</h2>
              <ul className="space-y-2">
                {addable.map((r) => (
                  <li key={r.feature_key} className="card flex items-center justify-between gap-3 p-4">
                    <span className="min-w-0">
                      <span className="block font-semibold text-forest-900">{r.display}</span>
                      {r.wagering && <span className="block text-sm text-slate">Bets show only when someone&apos;s waiting for your answer, unless you pin them.</span>}
                    </span>
                    <div className="w-36 shrink-0"><ActionButton action={pinCard.bind(null, r.feature_key, true)} label="Keep at top" className="btn-outline w-full" /></div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {changed && (
            <section className="card space-y-2 p-5">
              <p className="text-sm text-slate">Start over: nothing kept at top, nothing hidden.</p>
              <ActionButton action={resetHome} label="Reset my homepage" confirm="Stop keeping cards at top and show hidden ones again?" className="btn-outline w-full" />
            </section>
          )}
        </>
      )}
      <p className="text-center text-xs text-slate">Every feature stays in the tabs below, whatever is on your homepage.</p>
      <Link href="/" className="btn-quiet w-full border border-line">Back to Home</Link>
    </div>
  );
}
