/**
 * Picking up (X). The database stores an X as gross 0; the engines take gross null plus an x flag, so a
 * missed conversion can only look like "not entered yet", never like a hole-in-none.
 */
export const PICKED_UP = 0;

/** Stored scores (0 = X) -> engine scores (null) and the X flags. */
export function splitPickUps(stored: (number | null | undefined)[]): { gross: (number | null)[]; x: boolean[] } {
  return {
    gross: stored.map((g) => (g == null || g === PICKED_UP ? null : g)),
    x: stored.map((g) => g === PICKED_UP),
  };
}
