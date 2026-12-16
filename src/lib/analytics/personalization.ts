/**
 * Personalization measurement helpers (pure, so they can be tested without a browser).
 *
 * - Impressions: a component counts as seen when at least half of it is visible for a full second, once per
 *   component per decision. A card that flashes past while scrolling isn't an impression.
 * - Tasks: what a golfer set out to do from a personalized surface, and the database outcome that proves it was done.
 *   A tap starts a task; only the outcome completes it (a tap is never a completed transaction).
 *
 * These are universal (any app with a decisioning surface); the task list below is Member Game's.
 */

export const IMPRESSION_MIN_RATIO = 0.5;
export const IMPRESSION_MIN_MS = 1000;

export const FALLBACK_REASONS = ["off", "club_off", "user_off", "engine_error", "timeout", "stale", "offline"] as const;
export type FallbackReason = (typeof FALLBACK_REASONS)[number];

/** Member Game tasks and the outcome events that complete them (all are existing database events). */
export const TASK_OUTCOMES = {
  register: ["game_registration_completed"],
  sign_card: ["scorecard_signed"],
  enter_scores: ["score_submission_succeeded"],
  submit_card: ["scorecard_submitted"],
  publish_groups: ["groups_published"],
  finalize_game: ["game_completed"],
  answer_bet: ["bet_accepted", "bet_declined", "bet_countered"],
  complete_profile: ["profile_completed"],
} as const;
export type Task = keyof typeof TASK_OUTCOMES;
/** A start with no outcome inside this window is an abandoned task. */
export const TASK_WINDOW_MS = 30 * 60 * 1000;

export function isTask(v: unknown): v is Task {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(TASK_OUTCOMES, v);
}

/** Does this outcome event finish this task, within the window after it started? */
export function completesTask(task: Task, startedAt: number, outcome: { event_name: string; at: number }): boolean {
  const names: readonly string[] = TASK_OUTCOMES[task];
  return names.includes(outcome.event_name) && outcome.at >= startedAt && outcome.at - startedAt <= TASK_WINDOW_MS;
}

/**
 * Decides when components become impressions. Feed it visibility changes (from an IntersectionObserver in the app)
 * and clock ticks; it returns the keys that just qualified, each only once.
 */
export class ImpressionTimer {
  private visibleSince = new Map<string, number>();
  private counted = new Set<string>();

  constructor(private minRatio = IMPRESSION_MIN_RATIO, private minMs = IMPRESSION_MIN_MS) {}

  /** A component's visible share changed. Returns keys that qualified (normally none: qualifying takes time). */
  update(key: string, ratio: number, now: number): string[] {
    if (this.counted.has(key)) return [];
    if (ratio >= this.minRatio) { if (!this.visibleSince.has(key)) this.visibleSince.set(key, now); }
    else this.visibleSince.delete(key);
    return this.tick(now);
  }

  /** Time passed. Returns keys that have now been visible long enough. */
  tick(now: number): string[] {
    const out: string[] = [];
    for (const [key, since] of this.visibleSince) {
      if (now - since >= this.minMs) { out.push(key); this.counted.add(key); this.visibleSince.delete(key); }
    }
    return out;
  }

  /** The page went to the background: nothing is being seen. */
  hideAll() { this.visibleSince.clear(); }

  /** A new decision: components may be counted again. */
  reset() { this.visibleSince.clear(); this.counted.clear(); }
}
