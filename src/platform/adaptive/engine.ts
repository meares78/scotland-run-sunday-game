/**
 * The decision engine: which components a viewer sees, in what order, and why. Pure and deterministic.
 *
 * Order of precedence (highest first):
 *   1. Gates: active, on this surface, permission held, club feature on, an eligible context true.
 *      Fails = never shown. Nothing below can override a gate.
 *   2. Obligations (mandatory components): always first, in their fixed default order.
 *   3. The viewer's pins, then the viewer's own order.
 *   4. Ranking: weighted factors (context, role, time of day; behavior scaled by profile confidence).
 *   5. Default priority breaks ties, and is the whole order when personalization is off.
 * Wagering components are never ranked: when personalized they appear only as obligations or when pinned.
 *
 * Stability: if the situation hasn't changed since the last decision (same signature, within reuse_hours), the last
 * order is kept, and for hold_minutes after any decision it is kept even if the situation changed (an action on the
 * screen refreshes it; cards shouldn't jump under the golfer's thumb). Otherwise scores within the same bucket keep
 * their previous relative order. Obligations, pins and the golfer's own order always apply.
 */
import { BEHAVIORAL, FACTORS, type Band, type Decision, type DecidedItem, type DecisionInput, type RegistryEntry } from "./types";

const clamp01 = (n: number | undefined) => (typeof n === "number" && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

/** Why a component isn't eligible, or null if it is. */
export function gate(r: RegistryEntry, input: Pick<DecisionInput, "surface" | "permissions" | "contexts" | "clubFeature" | "personalized">): string | null {
  if (!r.active) return "inactive";
  if (!r.surfaces.includes(input.surface)) return "other_surface";
  if (r.personalized_only && !input.personalized) return "personalized_only";
  if (!input.permissions.has(r.required_permission)) return "no_permission";
  if (r.club_feature && !input.clubFeature(r.club_feature)) return "club_feature_off";
  if (r.eligible_contexts.length && !r.eligible_contexts.some((c) => input.contexts.has(c))) return "not_relevant_now";
  return null;
}

/** Weighted score, 0..100 when weights sum to 100. Behavioral factors count only as far as the profile is trusted. */
export function score(factors: Partial<Record<string, number>>, weights: Record<string, number>, profileConfidence = 0, wagering = false): number {
  let s = 0;
  for (const f of FACTORS) {
    let v = clamp01(factors[f]);
    if (BEHAVIORAL.includes(f)) v *= clamp01(profileConfidence);
    if (wagering && f !== "context") v = 0;   // bets never gain from behavior, role, timing or discovery
    s += (weights[f] ?? 0) * v;
  }
  return Math.round(s * 10) / 10;
}

function isHidden(key: string, prefs: DecisionInput["prefs"], now: Date): boolean {
  if (!(key in prefs.dismissed)) return false;
  const until = prefs.dismissed[key];
  return until == null || new Date(until).getTime() > now.getTime();
}

/** A short, stable description of the situation. The same signature means nothing worth reordering for has changed. */
export function signatureOf(parts: { eligible: string[]; contexts: Iterable<string>; prefsUpdatedAt?: string | null; configVersion: number | null }): string {
  return [
    `v${parts.configVersion ?? 0}`,
    `p${parts.prefsUpdatedAt ?? "-"}`,
    `c:${[...parts.contexts].sort().join(",")}`,
    `e:${[...parts.eligible].sort().join(",")}`,
  ].join("|").slice(0, 400);
}

export function decide(input: DecisionInput): Decision {
  const { registry, prefs, config, now } = input;
  const left_out: Decision["left_out"] = [];
  const eligible: RegistryEntry[] = [];
  for (const r of registry) {
    const why = gate(r, input);
    if (why) { if (why !== "other_surface" && why !== "inactive") left_out.push({ key: r.feature_key, why }); }
    else eligible.push(r);
  }
  const byDefault = (a: RegistryEntry, b: RegistryEntry) => b.default_priority - a.default_priority || a.feature_key.localeCompare(b.feature_key);
  const tags = [...input.contexts].sort();

  // ---- standard experience: default order, nothing hidden, nothing new
  if (!input.personalized) {
    const items = [...eligible].sort(byDefault).map((r, i): DecidedItem => ({
      key: r.feature_key, position: i + 1, band: r.mandatory ? "mandatory" : "default", score: 0, reasons: [r.mandatory ? "obligation" : "default_order"], kind: r.kind,
    }));
    return { decisionId: input.decisionId, surface: input.surface, personalized: false, configVersion: input.configVersion, items,
      order: items.map((i) => i.key), left_out, signature: "", reused: false, tags, since: now.toISOString() };
  }

  // ---- personalized
  const pinned = new Set(prefs.pinned);
  const shown: RegistryEntry[] = [];
  for (const r of eligible) {
    if (!r.mandatory && r.dismissible && isHidden(r.feature_key, prefs, now)) { left_out.push({ key: r.feature_key, why: "hidden_by_you" }); continue; }
    if (r.wagering && !r.mandatory && !(r.pinnable && pinned.has(r.feature_key))) { left_out.push({ key: r.feature_key, why: "wagering_pin_only" }); continue; }
    shown.push(r);
  }

  const assessed = new Map(shown.map((r) => {
    const a = input.assess(r.feature_key);
    return [r.feature_key, { r, reasons: a.reasons, score: r.mandatory ? 0 : score(a.factors, config.weights, input.profileConfidence ?? 0, r.wagering) }];
  }));

  const mandatory = shown.filter((r) => r.mandatory).sort(byDefault);
  const rest = shown.filter((r) => !r.mandatory);
  const manualIdx = new Map(prefs.manual_order.map((k, i) => [k, i]));
  const pinIdx = new Map(prefs.pinned.map((k, i) => [k, i]));
  const pins = rest.filter((r) => r.pinnable && pinned.has(r.feature_key))
    .sort((a, b) => (manualIdx.get(a.feature_key) ?? 1e6 + pinIdx.get(a.feature_key)!) - (manualIdx.get(b.feature_key) ?? 1e6 + pinIdx.get(b.feature_key)!));
  const unpinned = rest.filter((r) => !pins.includes(r));
  const yours = unpinned.filter((r) => r.reorderable && manualIdx.has(r.feature_key)).sort((a, b) => manualIdx.get(a.feature_key)! - manualIdx.get(b.feature_key)!);
  const ranked = unpinned.filter((r) => !yours.includes(r));

  const signature = signatureOf({ eligible: shown.map((r) => r.feature_key), contexts: input.contexts, prefsUpdatedAt: prefs.updated_at, configVersion: input.configVersion });
  const prev = input.previous;
  const fresh = prev && now.getTime() - new Date(prev.created_at).getTime() <= config.reuse_hours * 3600_000;
  const age = prev ? now.getTime() - new Date(prev.created_at).getTime() : Infinity;
  const since = prev ? new Date(prev.since ?? prev.created_at).getTime() : now.getTime();
  // don't reorder under someone's thumb, but never hold one order for more than five hold windows in a row
  const held = age >= 0 && age <= (config.hold_minutes ?? 0) * 60_000 && now.getTime() - since <= 5 * (config.hold_minutes ?? 0) * 60_000;
  const reused = Boolean(prev && ((fresh && prev.signature === signature) || held));
  const prevIdx = new Map((prev?.order ?? []).map((k, i) => [k, i]));
  const bucket = Math.max(1, config.score_bucket);

  ranked.sort((a, b) => {
    if (reused) {
      const pa = prevIdx.get(a.feature_key), pb = prevIdx.get(b.feature_key);
      if (pa != null && pb != null) return pa - pb;
      if (pa != null) return -1;
      if (pb != null) return 1;
    }
    const sa = assessed.get(a.feature_key)!.score, sb = assessed.get(b.feature_key)!.score;
    const ba = Math.floor(sa / bucket), bb = Math.floor(sb / bucket);
    if (ba !== bb) return bb - ba;
    const pa = prevIdx.get(a.feature_key), pb = prevIdx.get(b.feature_key);   // same bucket: keep the last order
    if (pa != null && pb != null && pa !== pb) return pa - pb;
    return byDefault(a, b);
  });

  const items: DecidedItem[] = [];
  const add = (list: RegistryEntry[], band: Band, extra: string) => {
    for (const r of list) {
      const a = assessed.get(r.feature_key)!;
      items.push({ key: r.feature_key, position: items.length + 1, band, score: a.score, kind: r.kind,
        reasons: band === "ranked" ? (a.reasons.length ? a.reasons : ["default_order"]) : [extra, ...a.reasons] });
    }
  };
  add(mandatory, "mandatory", "obligation");
  add(pins, "pinned", "pinned");
  add(yours, "yours", "your_order");
  add(ranked, "ranked", "");

  return { decisionId: input.decisionId, surface: input.surface, personalized: true, configVersion: input.configVersion, items,
    order: items.map((i) => i.key), left_out, signature, reused, tags,
    since: reused && prev ? (prev.since ?? prev.created_at) : now.toISOString() };
}

/** Consecutive tiles render side by side. Returns the decided items grouped for layout. */
export function layout<T extends { kind: "card" | "tile" }>(items: T[]): (T | T[])[] {
  const out: (T | T[])[] = [];
  for (const it of items) {
    const last = out[out.length - 1];
    if (it.kind === "tile") { if (Array.isArray(last)) last.push(it); else out.push([it]); }
    else out.push(it);
  }
  return out;
}
