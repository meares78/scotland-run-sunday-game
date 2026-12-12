/** Sessions and active time (pure, so they can be tested without a browser). */
export interface SessionState { id: string; startedAt: number; lastAt: number }

export const SESSION_TIMEOUT_MS = 30 * 60 * 1000;   // matches analytics.settings.session_timeout_minutes
export const ACTIVE_WINDOW_MS = 60 * 1000;          // a minute without a touch and the time stops counting

/** The session for an event at `now`: the current one, or a new one after 30 minutes without activity. */
export function nextSession(prev: SessionState | null, now: number, newId: () => string, timeoutMs = SESSION_TIMEOUT_MS): { session: SessionState; isNew: boolean } {
  if (prev && now - prev.lastAt < timeoutMs && now >= prev.lastAt - 60_000) return { session: { ...prev, lastAt: now }, isNew: false };
  return { session: { id: newId(), startedAt: now, lastAt: now }, isNew: true };
}

/**
 * Active time: counted only while the screen is visible and the golfer touched it in the last minute.
 * A phone left open in a cart for a four-hour round adds a minute per touch, not four hours.
 */
export function activeIncrement(visible: boolean, now: number, lastInteraction: number, tickMs: number): number {
  if (!visible) return 0;
  const since = now - lastInteraction;
  if (since >= ACTIVE_WINDOW_MS) return 0;
  return Math.min(tickMs, ACTIVE_WINDOW_MS - since);
}
