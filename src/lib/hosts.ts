/**
 * Web addresses. membersgame.com is the product's own site; each club lives at <name>.membersgame.com, where the
 * name is its short name without dashes (scotland-run -> scotlandrun.membersgame.com). Clubs can have other
 * addresses too (clubs.domains, e.g. Scotland Run's original vercel.app address).
 */
export const ROOT_DOMAIN = (process.env.PLATFORM_ROOT_DOMAIN ?? "membersgame.com").toLowerCase();

export const hostOf = (h: string | null | undefined) => (h ?? "").split(",")[0].trim().split(":")[0].toLowerCase();

/** membersgame.com or www.membersgame.com: the product site, not a club. */
export const isApex = (host: string) => host === ROOT_DOMAIN || host === `www.${ROOT_DOMAIN}`;

/** "scotlandrun" for scotlandrun.membersgame.com; null for anything else. */
export function subdomainOf(host: string): string | null {
  if (isApex(host) || !host.endsWith(`.${ROOT_DOMAIN}`)) return null;
  const sub = host.slice(0, -(ROOT_DOMAIN.length + 1));
  return /^[a-z0-9-]+$/.test(sub) ? sub : null;
}

export const addressName = (slug: string) => slug.replace(/-/g, "");
export const clubAddress = (slug: string) => `https://${addressName(slug)}.${ROOT_DOMAIN}`;

/** Sign-ins are shared across membersgame.com and every club address on it; other addresses keep their own. */
export const cookieDomainFor = (host: string) => (isApex(host) || subdomainOf(host) ? `.${ROOT_DOMAIN}` : undefined);
