/**
 * Plain-English reasons for a decision, for the viewer ("Why is this here?") and the admin Explorer.
 * The engine's own reasons live here; an app adds the reasons for its own contexts.
 */
export const ENGINE_REASONS: Record<string, string> = {
  obligation: "There's something here for you to do.",
  pinned: "You pinned this.",
  your_order: "You put this here.",
  default_order: "Its usual place.",
  hidden_by_you: "You hid this.",
  wagering_pin_only: "Bets show here only when someone is waiting for your answer, or if you pin them.",
  not_relevant_now: "It shows up when it applies to you.",
  club_feature_off: "Your club has this switched off.",
  no_permission: "It's for organizers or admins.",
  personalized_only: "Part of the personalized homepage.",
};

/** The first reason that has words, from the app's texts first, then the engine's. */
export function explain(reasons: string[], appTexts: Record<string, string>): string {
  for (const r of reasons) {
    const t = appTexts[r] ?? ENGINE_REASONS[r];
    if (t) return t;
  }
  return ENGINE_REASONS.default_order;
}
