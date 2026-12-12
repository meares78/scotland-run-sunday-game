/** The event queue: kept on the phone until the server confirms, so events survive no signal and page closes. */
export interface QueuedEvent {
  event_id: string;               // made once; retries reuse it, so the server can drop duplicates
  event_name: string;
  event_ts: string;               // when it happened (kept through offline delays)
  screen_name?: string;
  previous_screen?: string;
  game_id?: string;
  workflow_id?: string;
  connection_state?: string;
  props?: Record<string, string | number | boolean>;
  attempts?: number;
}

export const MAX_QUEUE = 500;
export const BATCH_SIZE = 25;

/** Add to the queue, oldest dropped first when it's full. */
export function enqueue(queue: QueuedEvent[], e: QueuedEvent): QueuedEvent[] {
  const q = [...queue, e];
  return q.length > MAX_QUEUE ? q.slice(q.length - MAX_QUEUE) : q;
}

/** Take the next batch to send. */
export function nextBatch(queue: QueuedEvent[]): QueuedEvent[] {
  return queue.slice(0, BATCH_SIZE);
}

/** After a confirmed send, remove exactly what was sent (anything added meanwhile stays). */
export function acknowledge(queue: QueuedEvent[], sent: QueuedEvent[]): QueuedEvent[] {
  const ids = new Set(sent.map((e) => e.event_id));
  return queue.filter((e) => !ids.has(e.event_id));
}

/** Waiting time before the next try after `failures` failures in a row: 2s, 4s, 8s ... up to 5 minutes. */
export function backoffMs(failures: number): number {
  return Math.min(300_000, 2000 * 2 ** Math.max(0, failures - 1));
}

/** Plain values only, short, nothing that looks personal. Mirrors the server's own scrubbing. */
export function cleanProps(props: Record<string, unknown> | undefined): Record<string, string | number | boolean> | undefined {
  if (!props) return undefined;
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(props)) {
    if (/(password|token|secret|auth|cookie|email|phone|name|address|venmo|ghin|card)/i.test(k)) continue;
    if (typeof v === "number" && Number.isFinite(v)) out[k] = Math.round(v);
    else if (typeof v === "boolean") out[k] = v;
    else if (typeof v === "string") out[k] = v.slice(0, 200);
  }
  return out;
}
