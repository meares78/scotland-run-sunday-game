/**
 * Where a visit came from: the other site that linked here (its host only, never the full address) and any campaign
 * tags on the link (utm_source, utm_medium, utm_campaign). Kept on the visitor's device for 30 days, newest source
 * wins, and sent with any enquiry they make so an enquiry can be traced to the link that brought them.
 *
 * Visits from our own addresses (membersgame.com, club addresses, the page itself) and visits with no referrer and no
 * tags are "direct" and change nothing.
 */
import { hostOf, isApex, subdomainOf } from "@/lib/hosts";

export interface Attribution {
  landing: string;
  referrer_host?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  /** When this source was seen (ms). */
  at: number;
}

export const ATTRIBUTION_DAYS = 30;
const DAY = 86_400_000;
const TAGS = ["utm_source", "utm_medium", "utm_campaign"] as const;

/** Tags are free text on a link: keep a short, plain slug so nothing personal or odd can ride along. */
export function cleanTag(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  if (v.includes("@")) return undefined;                       // looks like an email: drop it
  const s = v.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return s || undefined;
}

const bare = (h: string) => hostOf(h).replace(/^www\./, "");
const isOurs = (host: string, here: string) => host === bare(here) || isApex(host) || subdomainOf(host) !== null;

/** The source of this page load, or null for a direct/internal visit. */
export function touchFrom(href: string, referrer: string, landing: string, now: number): Attribution | null {
  let url: URL;
  try { url = new URL(href); } catch { return null; }
  const out: Attribution = { landing, at: now };
  for (const t of TAGS) { const v = cleanTag(url.searchParams.get(t)); if (v) out[t] = v; }
  if (referrer) {
    try {
      const host = bare(new URL(referrer).hostname);
      if (host && !isOurs(host, url.hostname)) out.referrer_host = host.slice(0, 100);
    } catch { /* not a URL */ }
  }
  return out.referrer_host || out.utm_source || out.utm_medium || out.utm_campaign ? out : null;
}

/** The stored source if it's still within 30 days. */
export function stillValid(a: Attribution | null | undefined, now: number): Attribution | null {
  return a && typeof a.at === "number" && now - a.at < ATTRIBUTION_DAYS * DAY ? a : null;
}

/**
 * Same source as last time (a reload, or the same link opened again soon): don't count it twice, and keep the first
 * record. A reload often arrives without the referrer, so a missing referrer with the same tags is the same source.
 */
export function sameTouch(a: Attribution | null, b: Attribution, withinMs = 30 * 60_000): boolean {
  if (!a) return false;
  return b.at - a.at < withinMs && (a.referrer_host === b.referrer_host || !b.referrer_host) && TAGS.every((t) => a[t] === b[t]);
}

/** Only the parts that go into an event or an enquiry (no timestamp). */
export function attributionProps(a: Attribution | null): Omit<Attribution, "at"> | null {
  if (!a) return null;
  const { at: _at, ...rest } = a;
  void _at;
  return rest;
}

/** Re-checks what a form sent (the browser can send anything). */
export function parseAttribution(raw: unknown): Omit<Attribution, "at"> | null {
  if (typeof raw !== "string" || !raw || raw.length > 600) return null;
  let o: Record<string, unknown>;
  try { o = JSON.parse(raw); } catch { return null; }
  if (!o || typeof o !== "object") return null;
  const out: Omit<Attribution, "at"> = { landing: cleanTag(o.landing) ?? "other" };
  for (const t of TAGS) { const v = cleanTag(o[t]); if (v) out[t] = v; }
  const host = typeof o.referrer_host === "string" ? o.referrer_host.toLowerCase().split(/[/?#:@]/)[0].replace(/[^a-z0-9.-]/g, "").slice(0, 100) : "";
  if (host) out.referrer_host = host;
  return out.referrer_host || out.utm_source || out.utm_medium || out.utm_campaign ? out : null;
}
