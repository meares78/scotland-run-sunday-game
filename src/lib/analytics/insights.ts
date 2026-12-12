/**
 * Automated product insights: plain, explainable rules over the same numbers the dashboards show.
 * No AI service, no causal claims. Every rule has a minimum sample and a minimum size of change (both configurable
 * in analytics.settings), and every insight says what happened, why it may matter, the evidence, its limits,
 * what to look at next, and where the report is.
 */
export interface Insight {
  id: string;
  tone: "positive" | "concern" | "watch";
  title: string;
  why: string;
  evidence: string;
  sample: number;
  limits: string;
  next: string;
  link: string;
}
export interface InsightInput {
  period: { from: string; to: string; prevFrom: string; prevTo: string; days: number };
  thresholds: { minSample: number; minChangePct: number };
  kpis: { current: Record<string, number | null>; previous: Record<string, number | null> };
  features: { key: string; name: string; eligible: number; users: number; repeat_users: number; prev_users: number; released_on: string | null; measured_by: string }[];
  health: { current: Record<string, number | null>; previous: Record<string, number | null> };
  funnels?: { game_ops?: { steps: { step: string; n: number }[]; abandoned: number }; bets?: { expired: number; steps: { n: number }[] } };
  clubs?: { id: string; name: string; insufficient: boolean; active: number; members: number; health: number | null }[];
  clubsPrev?: Record<string, number>;   // club id -> active members in the previous period
}

const pct = (a: number, b: number) => (b > 0 ? (100 * a) / b : 0);
const r1 = (n: number) => Math.round(n * 10) / 10;

export function insights(x: InsightInput, q: string): Insight[] {
  const out: Insight[] = [];
  const { minSample, minChangePct } = x.thresholds;
  const span = `${x.period.from} to ${x.period.to} vs ${x.period.prevFrom} to ${x.period.prevTo}`;
  const smallPrint = "Compared with the previous period of the same length. Weather, the season and the game schedule move these numbers too.";

  // 1. headline metrics that moved a lot (both directions)
  const names: Record<string, [string, string]> = {
    golfers_completing: ["Golfers completing games", "/analytics"], wau: ["Weekly active users", "/analytics"],
    active_organizers: ["Active organizers", "/analytics"], games_completed: ["Completed games", "/analytics/journeys"],
  };
  for (const [k, [label, link]] of Object.entries(names)) {
    const cur = x.kpis.current[k] ?? 0, prev = x.kpis.previous[k] ?? 0;
    if (prev < minSample && cur < minSample) continue;
    const ch = prev > 0 ? pct(cur - prev, prev) : null;
    if (ch == null || Math.abs(ch) < minChangePct) continue;
    out.push({ id: `kpi-${k}`, tone: ch > 0 ? "positive" : "concern", title: `${label} ${ch > 0 ? "up" : "down"} ${Math.abs(Math.round(ch))}%`,
      why: ch > 0 ? "More of the club is getting value from the app." : "Fewer people are getting value from the app; worth checking whether it's the schedule or the product.",
      evidence: `${prev} → ${cur} (${span})`, sample: Math.max(cur, prev), limits: smallPrint,
      next: ch > 0 ? "Check which features grew with it on Feature usage." : "Check Journeys for where games or golfers stalled, and Clubs for which club drove it.",
      link: `${link}?${q}` });
  }

  // 2. features: wide reach but little repeat; adoption jump after a release; decline in repeat users
  for (const f of x.features) {
    if (f.users >= minSample && f.eligible > 0) {
      const adoption = pct(f.users, f.eligible), repeat = pct(f.repeat_users, f.users);
      if (adoption >= 40 && repeat < 25 && x.period.days >= 14) {
        out.push({ id: `tried-${f.key}`, tone: "watch", title: `${f.name}: tried widely, rarely kept`,
          why: "Lots of people try it but few come back to it, which often means it's hard to use or not useful enough.",
          evidence: `${r1(adoption)}% of ${f.eligible} eligible used it; only ${r1(repeat)}% of them on 2+ days.`, sample: f.users,
          limits: "Some features are naturally occasional (profile, alerts). Judge against how often it should be used.",
          next: "Open the feature to see first-time vs repeat users by week.", link: `/analytics/features/${f.key}?${q}` });
      }
    }
    if (f.prev_users >= minSample) {
      const ch = pct(f.users - f.prev_users, f.prev_users);
      if (Math.abs(ch) >= minChangePct * 1.5) {
        const released = f.released_on && f.released_on >= x.period.prevFrom && f.released_on <= x.period.to;
        out.push({ id: `feat-${f.key}`, tone: ch > 0 ? "positive" : "concern",
          title: `${f.name} users ${ch > 0 ? "up" : "down"} ${Math.abs(Math.round(ch))}%${released ? " since its release" : ""}`,
          why: ch > 0 ? "A feature gaining users is worth understanding so it can be repeated." : "A feature losing users may have a problem or may have been replaced.",
          evidence: `${f.prev_users} → ${f.users} users (${span})`, sample: Math.max(f.users, f.prev_users),
          limits: released ? "Released inside this window: a before/after change is consistent with the release, not proof of it." : smallPrint,
          next: "Look at the feature's errors and usage by club.", link: `/analytics/features/${f.key}?${q}` });
      }
    }
  }

  // 3. health: score save failures, error sessions, slower saves
  const hc = x.health.current, hp = x.health.previous;
  if ((hc.score_saves ?? 0) >= minSample * 5) {
    const rate = pct(hc.score_failures ?? 0, hc.score_saves ?? 0);
    if (rate >= 2) out.push({ id: "score-fail", tone: "concern", title: `${r1(rate)}% of hole saves were refused`,
      why: "Refused saves mean two people scored the same golfer, or a correction raced another save. Golfers have to re-enter scores.",
      evidence: `${hc.score_failures} of ${hc.score_saves} saves.`, sample: hc.score_saves ?? 0,
      limits: "A refusal protects the right score; a few are expected when two scorekeepers overlap.", next: "Check groups with two scorekeepers.", link: `/analytics/health?${q}` });
  }
  if ((hc.sessions ?? 0) >= minSample * 3) {
    const cur = pct(hc.sessions_with_error ?? 0, hc.sessions ?? 0), prev = hp.sessions ? pct(hp.sessions_with_error ?? 0, hp.sessions) : null;
    if (cur >= 5 && (prev == null || cur - prev >= 2)) out.push({ id: "errors", tone: "concern", title: `${r1(cur)}% of sessions hit an app error`,
      why: "Errors interrupt golfers mid-task and erode trust in the scores.", evidence: `${hc.sessions_with_error} of ${hc.sessions} sessions${prev != null ? ` (was ${r1(prev)}%)` : ""}.`,
      sample: hc.sessions ?? 0, limits: "Some errors come from browser extensions or very old phones.", next: "Product health → Errors, grouped: start with the most people affected.", link: `/analytics/health?${q}` });
  }
  if ((hc.save_p95 ?? 0) > 0 && (hp.save_p95 ?? 0) > 0 && (hc.save_p95 ?? 0) > (hp.save_p95 ?? 0) * 1.5 && (hc.save_p95 ?? 0) > 2000) {
    out.push({ id: "save-latency", tone: "concern", title: `Hole saves got slower (p95 ${r1((hc.save_p95 ?? 0) / 1000)}s, was ${r1((hp.save_p95 ?? 0) / 1000)}s)`,
      why: "Slow saves on the course lead to double taps and missed holes.", evidence: "95th percentile, tap to confirmed save.", sample: hc.score_saves ?? 0,
      limits: "Course signal varies; compare by app version to separate a release from bad coverage.", next: "Product health → By app version.", link: `/analytics/health?${q}` });
  }

  // 4. journeys: games left without results; bets nobody answered
  const g = x.funnels?.game_ops;
  if (g && g.abandoned >= 1 && (g.steps[0]?.n ?? 0) >= 2) {
    out.push({ id: "games-stalled", tone: "concern", title: `${g.abandoned} game${g.abandoned === 1 ? "" : "s"} passed their date without official results`,
      why: "Golfers don't get results or payouts until the organizer finishes the game.", evidence: `${g.abandoned} of ${g.steps[0].n} games with sign-ups.`,
      sample: g.steps[0].n, limits: "Rain-outs that weren't cancelled in the app look the same.", next: "Journeys → Game day: see the last step they reached.", link: `/analytics/journeys?${q}` });
  }
  const b = x.funnels?.bets;
  if (b && (b.steps[0]?.n ?? 0) >= minSample && b.expired / b.steps[0].n >= 0.2) {
    out.push({ id: "bets-unanswered", tone: "watch", title: `${Math.round((100 * b.expired) / b.steps[0].n)}% of bet offers were never answered`,
      why: "Offers that go unanswered may mean people don't see them.", evidence: `${b.expired} of ${b.steps[0].n} offers.`, sample: b.steps[0].n,
      limits: "Some golfers ignore offers on purpose.", next: "Check whether those golfers have alerts on.", link: `/analytics/journeys?${q}` });
  }

  // 5. clubs: a meaningful drop in active members
  for (const c of x.clubs ?? []) {
    const prev = x.clubsPrev?.[c.id];
    if (c.insufficient || prev == null || prev < minSample) continue;
    const ch = pct(c.active - prev, prev);
    if (ch <= -minChangePct) out.push({ id: `club-${c.id}`, tone: "concern", title: `${c.name}: active members down ${Math.abs(Math.round(ch))}%`,
      why: "A club cooling off is easier to win back early.", evidence: `${prev} → ${c.active} active members (last 28 days vs the 28 before).`, sample: prev,
      limits: "Season and weather; check whether the club still had games.", next: "Clubs → check organizer activity and last game.", link: `/analytics/clubs?${q}` });
  }

  const order = { concern: 0, watch: 1, positive: 2 } as const;
  return out.sort((a, b) => order[a.tone] - order[b.tone] || b.sample - a.sample);
}
