/**
 * Plain-English metric definitions shown beside every number. The calculations live in the database
 * (analytics.metric_definitions and the analytics.* functions); these sentences must say the same thing.
 */
export const METRIC_HELP = {
  golfers_completing: "Registered golfers who played in a game that was made official in this period and had a submitted card. Participation, not app use: a golfer scored by someone else still counts. Guests are counted separately.",
  active_organizers: "People who did organizer work in the period: locking the field, handicaps, groups, scorekeepers, results, payments, guests, member list, courses or club settings.",
  wau: "People with intentional activity (opened a screen, tapped a feature or did something) in the 7 days ending on the last day of the period. Automatic refreshes and background work don't count.",
  mau: "Same as weekly active, over the 30 days ending on the last day of the period.",
  games_completed: "Games whose results were made official in the period (club time zone).",
  avg_participants: "Average active players (guests included) in games made official in the period.",
  retention_4w: "Of the people active in the four weeks before the latest four, the share who were active again in the latest four. Off-season clubs will look low here.",
  completion_rate: "Of the games dated in the period that had sign-ups and are over (finalized, cancelled, or past their date), the share made official.",
  adoption: "Eligible active people who used the feature (not just looked at it), out of active people who were allowed to use it: their role, their club's switches, and after its release date.",
  repeat: "Feature users who used it on two or more different days in the period.",
  hours_to_final: "Median hours from the start of play to results being made official, over games made official. Start of play is the first hole score saved in the game; if no score was saved in the app, the earliest published tee time in the club's time zone. Games with neither show as not available; it is never negative.",
} as const;

export const fmtPct = (v: number | null | undefined, digits = 0) => (v == null || !Number.isFinite(v) ? "–" : `${v.toFixed(digits)}%`);
