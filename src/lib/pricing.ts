/**
 * Members Game pricing: the ONE place to change prices, plan limits, onboarding fees and the Founding Club offer.
 * The /pricing page, the calculator, the enquiry form and the homepage teaser all read from here.
 *
 * This is marketing information only. Nothing here charges anyone, enforces a limit or changes what a club can do in
 * the app (there is no billing yet). Copy describes what the app does today; planned work is marked coming soon.
 */

export type PlanKey = "game" | "club" | "club_pro";
/** What a pricing call to action asks for; saved with the enquiry. */
export type EnquiryIntent = "get_started" | "demo" | "waitlist" | "founding" | "general";

export interface Plan {
  key: PlanKey;
  name: string;
  /** "available" plans can be bought now; "coming_soon" plans take waitlist sign-ups only. */
  status: "available" | "coming_soon";
  /** Annual subscription in whole dollars. */
  annualPrice: number;
  /** Shows "Starting at" before the price (Club Pro). */
  priceIsFrom?: boolean;
  /** One-time onboarding fee in whole dollars (0 = none). Never part of recurring cost. */
  onboardingFee: number;
  onboardingIsFrom?: boolean;
  /** Most participating golfers the plan covers; null = no limit. */
  maxGolfers: number | null;
  description: string;
  designedFor?: string;
  /** Heading over the feature list ("Features" or "Planned features"). */
  featuresLabel: string;
  features: string[];
  /** Short line under the features, e.g. cost per player. Checked against the price in pricing.test.ts. */
  valueStatement?: string;
  cta: { label: string; intent: EnquiryIntent };
  /** Most Popular badge and the gold treatment. */
  recommended?: boolean;
  /** Small print under the card. */
  note?: string;
}

export const PLANS: Plan[] = [
  {
    key: "game",
    name: "Game",
    status: "available",
    annualPrice: 299,
    onboardingFee: 0,
    maxGolfers: 40,
    description: "Everything you need to run your regular golf game.",
    designedFor: "Individual game organizers, weekend groups and regular golf games.",
    featuresLabel: "Features",
    features: [
      "Up to 40 active players",
      "One recurring game group",
      "Unlimited rounds",
      "Player registration and sign-ups",
      "Group and pairing management",
      "Handicap management",
      "Live scoring",
      "Digital scorecards",
      "Automated game results",
      "Skins, twos and payout calculations",
      "Season-long leaderboards",
      "Email support",
    ],
    valueStatement: "Just $15 per player per year for a group of 20.",
    cta: { label: "Get Started", intent: "get_started" },
  },
  {
    key: "club",
    name: "Club",
    status: "available",
    annualPrice: 999,
    onboardingFee: 499,
    maxGolfers: 200,
    recommended: true,
    description: "Bring all of your club's recurring golf games together in one place.",
    designedFor: "Private clubs, semi-private clubs, public courses and golf associations.",
    featuresLabel: "Features",
    features: [
      "Everything included in Game",
      "Up to 200 active members",
      // The app allows one recurring game per day of the week today (ARCHITECTURE.md, game days), so this doesn't
      // say "unlimited". Change it back once more than one game a day is supported.
      "A recurring game group for every day of the week",
      "Unlimited rounds",
      "Multiple game administrators",
      // Branding today is the club's name and its own web address; colors and logo aren't per club yet.
      "Club branding: your club's name and its own web address",
      "Centralized member management",
      "Course and tee configuration",
      "Initial member import",
      "Personalized game configuration",
      "Administrator training",
      "Assisted first-round launch",
      "Ongoing email support",
    ],
    valueStatement: "Less than $7 per member per year for a club with 150 players.",
    cta: { label: "Schedule a Demo", intent: "demo" },
  },
  {
    key: "club_pro",
    name: "Club Pro",
    status: "coming_soon",
    annualPrice: 1999,
    priceIsFrom: true,
    onboardingFee: 999,
    onboardingIsFrom: true,
    maxGolfers: null,
    description: "Advanced capabilities for clubs looking to connect Members Game with their existing golf operations.",
    featuresLabel: "Planned features",
    features: [
      "Everything included in Club",
      "Unlimited members",
      "Advanced reporting and analytics",
      "Participation and engagement reporting",
      "Expanded club branding",
      "Priority support",
      "Automated tee sheet integration",
      "GHIN integration, subject to approval and availability",
      "Advanced administrative capabilities",
    ],
    cta: { label: "Join the Waitlist", intent: "waitlist" },
    note: "Club Pro is in development. Third-party licensing, integration availability and custom implementation costs may vary.",
  },
];

/** The Founding Club Program. Set enabled: false to take it off the site (section, form question, calculator option). */
export const FOUNDING_CLUB = {
  enabled: true,
  /** Which plan it discounts. */
  plan: "club" as PlanKey,
  annualPrice: 699,
  onboardingWaived: true,
  /** First qualifying clubs accepted. Shown as a fact, never as a countdown. */
  limit: 10,
  priceProtectedYears: 3,
  headline: "Become a Founding Club.",
  copy: "We're looking for a select group of golf clubs to help shape the future of Members Game. Join early, receive preferred pricing and have a direct voice in what we build next.",
  extraBenefits: ["Direct access to the founder", "Opportunity to influence future features", "Personalized onboarding and training"],
  expectations: "Founding Clubs are asked to share regular product feedback, and may be invited to take part in a customer case study.",
  cta: "Apply to Become a Founding Club",
};

export const PRICING_INTRO = {
  headline: "Simple pricing for better golf games.",
  subheadline: "Whether you're organizing a weekly game with friends or managing every recurring game at your club, Members Game makes it easier to run the game and enjoy the round.",
  supporting: "One annual subscription. No individual player fees. No per-round charges.",
};

/** Calculator starting values. */
export const CALCULATOR_DEFAULTS = { golfers: 100, rounds: 30, plan: "club" as CalculatorPlanKey };

// ------------------------------------------------------------------ derived values (pure, unit-tested)

export const planByKey = (k: PlanKey) => PLANS.find((p) => p.key === k)!;

/** "$1,999" */
export const dollars = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
/** "$0.33" */
export const cents = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Smallest whole dollar the monthly equivalent is strictly under: $299/yr → "Less than $25/month". */
export const monthlyCeiling = (annual: number) => Math.floor(annual / 12) + 1;

export function onboardingLabel(p: Plan): string {
  if (!p.onboardingFee) return "No setup fee";
  return `${p.onboardingIsFrom ? "Starting at " : ""}${dollars(p.onboardingFee)} one-time onboarding`;
}

export const foundingFirstYearSavings = () => {
  const p = planByKey(FOUNDING_CLUB.plan);
  return p.annualPrice + p.onboardingFee - (FOUNDING_CLUB.annualPrice + (FOUNDING_CLUB.onboardingWaived ? 0 : p.onboardingFee));
};

// ------------------------------------------------------------------ calculator

/** Plans in the calculator: the real plans, plus Founding Club pricing while the program is on. */
export type CalculatorPlanKey = PlanKey | "founding";

export interface CalculatorPlan { key: CalculatorPlanKey; label: string; annualPrice: number; onboardingFee: number; maxGolfers: number | null; isFrom: boolean }

export function calculatorPlans(): CalculatorPlan[] {
  const list: CalculatorPlan[] = PLANS.map((p) => ({
    key: p.key,
    label: `${p.name}${p.status === "coming_soon" ? " (coming soon)" : ""}`,
    annualPrice: p.annualPrice,
    onboardingFee: p.onboardingFee,
    maxGolfers: p.maxGolfers,
    isFrom: Boolean(p.priceIsFrom),
  }));
  if (FOUNDING_CLUB.enabled) {
    const base = planByKey(FOUNDING_CLUB.plan);
    list.splice(list.findIndex((p) => p.key === base.key) + 1, 0, {
      key: "founding", label: `${base.name}, Founding Club pricing`, annualPrice: FOUNDING_CLUB.annualPrice,
      onboardingFee: FOUNDING_CLUB.onboardingWaived ? 0 : base.onboardingFee, maxGolfers: base.maxGolfers, isFrom: false,
    });
  }
  return list;
}

export type CalculatorResult =
  | { ok: true; annual: number; perGolfer: number; monthlyPerGolfer: number; perRound: number; firstYear: number; onboarding: number; isFrom: boolean }
  | { ok: false; reason: "invalid" }
  | { ok: false; reason: "over_limit"; limit: number; suggest: CalculatorPlan | null };

export const LIMITS = { golfers: { min: 1, max: 5000 }, rounds: { min: 1, max: 365 } };

/**
 * Subscription cost per golfer. Onboarding is one-time, so it appears only in the first-year total and never in the
 * per-golfer, per-month or per-round figures.
 */
export function calculate(golfers: number, rounds: number, planKey: CalculatorPlanKey): CalculatorResult {
  const plans = calculatorPlans();
  const plan = plans.find((p) => p.key === planKey);
  const whole = (n: number, r: { min: number; max: number }) => Number.isInteger(n) && n >= r.min && n <= r.max;
  if (!plan || !whole(golfers, LIMITS.golfers) || !whole(rounds, LIMITS.rounds)) return { ok: false, reason: "invalid" };
  if (plan.maxGolfers !== null && golfers > plan.maxGolfers) {
    const suggest = plans.find((p) => p.key !== "founding" && (p.maxGolfers === null || p.maxGolfers >= golfers)) ?? null;
    return { ok: false, reason: "over_limit", limit: plan.maxGolfers, suggest };
  }
  const perGolfer = plan.annualPrice / golfers;
  return {
    ok: true,
    annual: plan.annualPrice,
    perGolfer,
    monthlyPerGolfer: perGolfer / 12,
    perRound: perGolfer / rounds,
    onboarding: plan.onboardingFee,
    firstYear: plan.annualPrice + plan.onboardingFee,
    isFrom: plan.isFrom,
  };
}

// ------------------------------------------------------------------ enquiry form choices

export const ROLES = ["Game organizer", "Golf professional or staff", "General manager", "Board or committee member", "Club member", "Other"];
export const GAME_COUNTS = ["1", "2", "3", "4", "5 or more"];
/** Plan choices on the form ("not_sure" for visitors who haven't picked). */
export const FORM_PLANS: { value: PlanKey | "not_sure"; label: string }[] = [
  ...PLANS.map((p) => ({ value: p.key, label: p.status === "coming_soon" ? `${p.name} (waitlist)` : p.name })),
  { value: "not_sure", label: "Not sure yet" },
];
export const isFormPlan = (v: string): v is PlanKey | "not_sure" => FORM_PLANS.some((p) => p.value === v);
export const INTENTS: EnquiryIntent[] = ["get_started", "demo", "waitlist", "founding", "general"];
export const isIntent = (v: string): v is EnquiryIntent => (INTENTS as string[]).includes(v);
