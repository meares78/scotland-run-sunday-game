/**
 * The app's analytics collector (browser only). One place for every measurement call:
 *   analytics.track(name, props)    any registered event
 *   analytics.screen(pathname)      a screen the golfer opened
 *   analytics.featureUsed(f, a)     a meaningful tap that saves nothing
 *   analytics.error(...)            an app error (grouped, nothing personal)
 *   analytics.setClub(id)           the club being shown (the server checks membership)
 *   analytics.setEntry(entry)       how the next screen is being reached (tab bar, homepage card, push alert)
 *   analytics.reset()               sign-out: deliver what's queued, start a fresh session
 * Identity is never sent: the server reads the sign-in. Nothing here can throw into the app or slow it down:
 * every public method swallows its own errors, and sending happens in the background.
 */
import { type ClientEventName, type ClientEvents, screenNameFor } from "./registry";
import { type QueuedEvent, acknowledge, backoffMs, cleanProps, enqueue, nextBatch } from "./queue";
import { type SessionState, activeIncrement, nextSession } from "./session";
import { type Attribution, attributionProps, sameTouch, stillValid, touchFrom } from "./attribution";
import { type Entry, type PendingEntry, isEntry, resolveEntry } from "./entry";

const Q_KEY = "mg_aq";
const S_KEY = "mg_as";
const A_KEY = "mg_aid";
const T_KEY = "mg_attr";
const ENDPOINT = "/api/analytics";
const TICK_MS = 5000;

type Listener = (e: QueuedEvent) => void;

function uuid(): string {
  try { return crypto.randomUUID(); } catch { return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16)); }
}
function load<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
function save(key: string, v: unknown) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* full or blocked: keep in memory */ }
}

class Analytics {
  private queue: QueuedEvent[] = [];
  private session: SessionState | null = null;
  private anonId = "";
  private clubId: string | null = null;
  private screenName: string | null = null;
  private activeMs = 0;
  private lastInteraction = 0;
  private failures = 0;
  private nextTry = 0;
  private sending = false;
  private inflight: QueuedEvent[] = [];
  private offlineSince: number | null = null;
  private heldOffline = 0;
  private started = false;
  private listeners: Listener[] = [];
  private pendingEntry: PendingEntry | null = null;
  private screenEntry: Entry | null = null;
  private hadScreen = false;

  /** Called once by <AnalyticsProvider>. */
  start() {
    if (this.started || typeof window === "undefined") return;
    this.started = true;
    try {
      this.queue = load<QueuedEvent[]>(Q_KEY, []);
      this.session = load<SessionState | null>(S_KEY, null);
      this.anonId = load<string>(A_KEY, "") || uuid();
      save(A_KEY, this.anonId);
      this.captureSource();
      this.lastInteraction = Date.now();
      const touch = () => { this.lastInteraction = Date.now(); };
      for (const t of ["pointerdown", "keydown", "scroll", "touchstart"]) window.addEventListener(t, touch, { passive: true, capture: true });
      window.setInterval(() => this.tick(), TICK_MS);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") { this.flushEngagement(); this.send(true); }
        else this.lastInteraction = Date.now();
      });
      window.addEventListener("pagehide", () => { this.flushEngagement(); this.send(true); });
      window.addEventListener("offline", () => { this.offlineSince = Date.now(); this.track("offline_mode_entered", {}); });
      window.addEventListener("online", () => {
        const since = this.offlineSince; this.offlineSince = null;
        this.track("offline_mode_exited", { offline_ms: since ? Date.now() - since : 0 });
        this.failures = 0; this.nextTry = 0; this.send();
      });
      if (!navigator.onLine) this.offlineSince = Date.now();
    } catch { /* analytics never breaks the app */ }
  }

  setClub(id: string | null) { this.clubId = id; }

  /** The next screen opened within a few seconds was reached this way. Unknown values are ignored. */
  setEntry(entry: string) {
    try { if (isEntry(entry)) this.pendingEntry = { entry, at: Date.now() }; } catch { /* never throws */ }
  }

  /** Where this visitor last came from (another site or a tagged link), if within 30 days. For enquiry forms. */
  attribution(): Omit<Attribution, "at"> | null {
    try { return attributionProps(stillValid(load<Attribution | null>(T_KEY, null), Date.now())); } catch { return null; }
  }

  /** On each page load: a visit from another site or a tagged link becomes the visitor's source, counted once. */
  private captureSource() {
    try {
      const landing = screenNameFor(location.pathname, location.hostname);
      const touch = touchFrom(location.href, document.referrer, landing, Date.now());
      if (!touch) return;
      if (sameTouch(load<Attribution | null>(T_KEY, null), touch)) return;
      save(T_KEY, touch);
      this.track("visit_attributed", attributionProps(touch)!);
    } catch { /* never throws */ }
  }

  /** For the development debugger. */
  subscribe(fn: Listener): () => void {
    this.listeners.push(fn);
    return () => { this.listeners = this.listeners.filter((l) => l !== fn); };
  }

  track<N extends ClientEventName>(name: N, props: ClientEvents[N], extra: { game_id?: string; workflow_id?: string } = {}) {
    try {
      if (typeof window === "undefined") return;
      const now = Date.now();
      const { session, isNew } = nextSession(this.session, now, uuid);
      this.session = session;
      save(S_KEY, session);
      if (isNew && name !== "session_started") {
        this.push({ event_id: uuid(), event_name: "session_started", event_ts: new Date(now).toISOString(),
          screen_name: this.screenName ?? screenNameFor(location.pathname, location.hostname), props: { entry: this.screenName ?? screenNameFor(location.pathname, location.hostname) } });
      }
      this.push({ event_id: uuid(), event_name: name, event_ts: new Date(now).toISOString(), screen_name: this.screenName ?? undefined,
        connection_state: navigator.onLine ? "online" : "offline", props: cleanProps(props as Record<string, unknown>), ...extra });
    } catch { /* never throws */ }
  }

  /** A screen the golfer opened. Automatic refreshes never call this, so they never count as views. */
  screen(pathname: string) {
    try {
      const name = screenNameFor(pathname, location.hostname);
      if (name === this.screenName) return;
      this.flushEngagement();
      const previous = this.screenName;
      this.screenName = name;
      const now = Date.now();
      const entry = resolveEntry(this.pendingEntry, now, !this.hadScreen);
      this.pendingEntry = null;
      this.hadScreen = true;
      this.screenEntry = entry;
      const { session, isNew } = nextSession(this.session, now, uuid);
      this.session = session;
      save(S_KEY, session);
      if (isNew) this.push({ event_id: uuid(), event_name: "session_started", event_ts: new Date(now).toISOString(), screen_name: name, props: { entry: name } });
      const game = pathname.match(/\/games\/([0-9a-f-]{36})/)?.[1];
      this.push({ event_id: uuid(), event_name: "screen_viewed", event_ts: new Date(now).toISOString(), screen_name: name,
        previous_screen: isNew ? undefined : previous ?? undefined, game_id: game, connection_state: navigator.onLine ? "online" : "offline",
        props: { entry } });
    } catch { /* never throws */ }
  }

  featureUsed(feature: string, action: string) {
    this.track("feature_used", this.screenEntry ? { feature, action, entry: this.screenEntry } : { feature, action });
  }

  error(kind: ClientEvents["application_error"]["kind"], message: string) {
    this.track("application_error", { kind, message });
  }

  /** Sign-out: deliver what belongs to the person signing out, then start over. */
  reset() {
    try {
      this.flushEngagement();
      this.send(true);
      this.session = null;
      save(S_KEY, null);
      this.screenName = null;
    } catch { /* never throws */ }
  }

  private push(e: QueuedEvent) {
    this.queue = enqueue(this.queue, e);
    save(Q_KEY, this.queue);
    if (!navigator.onLine) this.heldOffline++;
    for (const l of this.listeners) try { l(e); } catch { /* ignore */ }
    if (this.queue.length >= 10) this.send();
  }

  private flushEngagement() {
    if (this.screenName && this.activeMs >= 1000) {
      const ms = this.activeMs;
      this.activeMs = 0;
      this.push({ event_id: uuid(), event_name: "screen_engagement", event_ts: new Date().toISOString(), screen_name: this.screenName, props: { active_ms: ms } });
    }
    this.activeMs = 0;
  }

  private tick() {
    try {
      const now = Date.now();
      const add = activeIncrement(document.visibilityState === "visible", now, this.lastInteraction, TICK_MS);
      if (add > 0) {
        this.activeMs += add;
        if (this.session) { this.session.lastAt = now; save(S_KEY, this.session); }
      }
      if (this.queue.length) this.send();
    } catch { /* never throws */ }
  }

  private context() {
    return { session_id: this.session?.id, anonymous_id: this.anonId, club_id: this.clubId };
  }

  /** Send the next batch. `beacon` is for page close: fire and forget, the queue stays until a later confirmed send. */
  private send(beacon = false) {
    try {
      if (beacon && this.inflight.length) {
        // a send already on its way uses keepalive, which the browser finishes after the page closes:
        // count it as delivered so the next page doesn't send it again
        this.queue = acknowledge(this.queue, this.inflight); save(Q_KEY, this.queue); this.inflight = [];
      }
      if (!this.queue.length || !navigator.onLine) return;
      const batch = nextBatch(this.queue);
      const body = JSON.stringify({ events: batch, ctx: this.context() });
      if (beacon) {
        // The browser promises to deliver a beacon it accepts, so those events leave the queue. If it refuses, they
        // stay and go with the next normal send (the server would drop any repeat by event id anyway).
        let accepted = false;
        try { accepted = navigator.sendBeacon?.(ENDPOINT, new Blob([body], { type: "application/json" })) ?? false; } catch { /* ignore */ }
        if (accepted) { this.queue = acknowledge(this.queue, batch); save(Q_KEY, this.queue); }
        return;
      }
      if (this.sending || Date.now() < this.nextTry) return;
      this.sending = true;
      this.inflight = batch;
      fetch(ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: body.length < 60000 })
        .then((r) => {
          if (!r.ok && r.status >= 500) throw new Error(String(r.status));
          // 2xx and 4xx both end the attempt: a 4xx batch would never succeed, and Data Quality records why
          this.queue = acknowledge(this.queue, batch);
          save(Q_KEY, this.queue);
          this.failures = 0;
          if (this.heldOffline > 0 && !this.queue.length) {
            const n = this.heldOffline; this.heldOffline = 0;
            this.track("offline_sync_completed", { queued: n });
          }
        })
        .catch(() => { this.failures++; this.nextTry = Date.now() + backoffMs(this.failures); })
        .finally(() => { this.sending = false; this.inflight = []; if (this.queue.length && this.failures === 0) setTimeout(() => this.send(), 250); });
    } catch { this.sending = false; }
  }
}

export const analytics = new Analytics();
