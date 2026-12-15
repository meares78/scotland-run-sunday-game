import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { isPlatformHost } from "@/lib/club";
import { ROOT_DOMAIN } from "@/lib/hosts";
import { TryDemo } from "@/components/TryDemo";
import { SiteFooter, SiteHeader } from "@/components/marketing/SiteChrome";
import {
  dollars, FORM_PLANS, FOUNDING_CLUB, foundingFirstYearSavings, isIntent, monthlyCeiling, onboardingLabel, planByKey, PLANS, PRICING_INTRO,
  type EnquiryIntent, type Plan,
} from "@/lib/pricing";
import { PricingCalculator } from "./PricingCalculator";
import { PricingEnquiryForm } from "./PricingEnquiryForm";
import { Faq } from "./Faq";

/* Prices, limits and the Founding Club offer live in src/lib/pricing.ts. This file is layout and words. */

const from = planByKey("game").annualPrice;
export const metadata: Metadata = {
  title: { absolute: "Pricing · Members Game" },
  description: `Simple annual pricing for golf games and clubs, from ${dollars(from)} a year. No individual player fees and no per-round charges.`,
  alternates: { canonical: `https://${ROOT_DOMAIN}/pricing` },
  openGraph: {
    title: "Members Game pricing",
    description: `${PRICING_INTRO.supporting} Plans from ${dollars(from)} a year.`,
    url: `https://${ROOT_DOMAIN}/pricing`, siteName: "Members Game", type: "website",
  },
};

const FAQ = [
  { q: "Do individual golfers need to pay?", a: "No. Your subscription covers all participating golfers within your selected plan's member limit." },
  { q: "Are there any per-round fees?", a: "No. All subscription plans include unlimited rounds." },
  { q: "Who pays for the subscription?", a: "A game organizer, golf club, association or group of golfers can purchase the subscription." },
  { q: "Can I use Members Game without my golf club purchasing it?", a: "Yes. The Game plan is designed for independent organizers who want to manage their own recurring golf game." },
  { q: "What is considered a recurring game group?", a: "A regular organized game with its own participating players, rules and schedule. For example, a Tuesday game and a Sunday game would be considered two recurring game groups." },
  { q: "What does onboarding include?", a: "Club onboarding includes course configuration, initial member import, game setup, administrator training and assistance with your first live round." },
  { q: "Can we upgrade as our group grows?", a: "Yes. Contact us to transition to a larger subscription plan." },
  { q: "Can we try Members Game before subscribing?", a: "Absolutely. Explore our interactive demo club or schedule a personalized walkthrough." },
  { q: "Do you support GHIN and tee sheet integrations?", a: "These integrations are part of our planned Club Pro offering and are subject to provider approval and availability." },
  { q: "Can you accommodate our club's unique game formats?", a: "Contact us to discuss your requirements. Additional configuration or custom development may be available." },
];

const WHY: { title: string; text: string; icon: keyof typeof ICONS }[] = [
  { title: "Eliminate endless group text messages", text: "Sign-ups, groups and tee times go to every phone. Nobody has to chase replies.", icon: "chat" },
  { title: "Simplify registration and pairings", text: "Golfers sign up in a tap; groups and scorekeepers are set in one place.", icon: "people" },
  { title: "Replace paper scorecards and spreadsheets", text: "Scores go in hole by hole on the phone, with strokes applied for each golfer.", icon: "card" },
  { title: "Calculate results and payouts automatically", text: "Low net, skins and twos are worked out to the dollar, ties split your way.", icon: "calc" },
  { title: "Keep players informed throughout the round", text: "A live leaderboard and phone alerts keep the whole field up to date.", icon: "bell" },
  { title: "Maintain season-long standings", text: "Every round counts toward the season table, kept automatically.", icon: "trophy" },
  { title: "Give organizers their time back", text: "Sign-ups, groups, scoring and payouts run in one place instead of five.", icon: "clock" },
];

const href = (plan: string, intent: EnquiryIntent) => `/pricing?plan=${plan}&intent=${intent}#get-started`;

export default async function PricingPage({ searchParams }: { searchParams: Promise<{ plan?: string; intent?: string }> }) {
  // pricing is on membersgame.com only, never inside a club's app. Test sites (Vercel previews, which carry the
  // TEST SITE banner) show it on any address so it can be reviewed before release.
  const isTestSite = process.env.VERCEL_ENV === "preview" || process.env.VERCEL_ENV === "development";
  if (!isTestSite && !(await isPlatformHost())) redirect("/");
  const sp = await searchParams;
  const plan = FORM_PLANS.some((p) => p.value === sp.plan) ? sp.plan! : "not_sure";
  const intent: EnquiryIntent = isIntent(sp.intent ?? "") ? (sp.intent as EnquiryIntent) : "general";

  return (
    <div className="bg-white text-charcoal">
      <SiteHeader current="pricing" />

      {/* 1. introduction */}
      <section className="bg-forest-950 text-white">
        <div className="mx-auto max-w-6xl px-5 pb-36 pt-12 text-center sm:px-8 md:pt-20">
          <p className="eyebrow text-gold-500!">Pricing</p>
          <h1 className="mx-auto mt-3 max-w-3xl font-display text-5xl leading-[1.05] sm:text-6xl">{PRICING_INTRO.headline}</h1>
          <p className="mx-auto mt-6 max-w-2xl text-lg leading-relaxed text-forest-100">{PRICING_INTRO.subheadline}</p>
          <p className="mx-auto mt-6 inline-flex flex-wrap justify-center gap-x-2 rounded-full border border-forest-600 px-5 py-2 text-sm font-semibold text-gold-100">{PRICING_INTRO.supporting}</p>
        </div>
      </section>

      {/* 2. plans */}
      <section aria-label="Plans" className="mx-auto -mt-24 max-w-6xl px-5 sm:px-8">
        <div className="mx-auto grid max-w-xl gap-6 lg:max-w-none lg:grid-cols-3 lg:items-start">
          {PLANS.map((p) => <PlanCard key={p.key} plan={p} />)}
        </div>
      </section>

      {/* 3. founding club */}
      {FOUNDING_CLUB.enabled && <FoundingClub />}

      {/* 4. calculator */}
      <section className="bg-forest-50" aria-labelledby="calc-h">
        <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
          <h2 id="calc-h" className="font-display text-4xl text-forest-900">What does it cost per player?</h2>
          <p className="mt-3 max-w-2xl text-lg text-slate">One subscription covers everyone in your game. Put in your numbers and see what it works out to.</p>
          <div className="mt-10"><PricingCalculator /></div>
        </div>
      </section>

      {/* 5. why */}
      <section aria-labelledby="why-h" className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
        <div className="grid gap-12 lg:grid-cols-[1.4fr_1fr] lg:items-center">
          <div>
            <h2 id="why-h" className="font-display text-4xl text-forest-900">Spend less time running the game. More time playing it.</h2>
            <ul className="mt-10 grid gap-x-8 gap-y-7 sm:grid-cols-2">
              {WHY.map((w) => (
                <li key={w.title} className="flex gap-4">
                  <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-forest-950 text-gold-500">{ICONS[w.icon]}</span>
                  <div>
                    <h3 className="font-semibold text-forest-900">{w.title}</h3>
                    <p className="mt-1 leading-relaxed text-slate">{w.text}</p>
                  </div>
                </li>
              ))}
            </ul>
            <div className="mt-10 flex flex-wrap items-center gap-4" data-analytics="pricing:open_demo">
              <TryDemo label="Explore the Pine Hollow demo" className="btn-primary" />
              <p className="text-sm text-slate">A made-up club with a finished game and one open for sign-ups.</p>
            </div>
          </div>
          <div className="flex justify-center gap-4">
            {[
              { src: "/landing/leaderboard.webp", alt: "The app's final leaderboard with net scores and winnings", cls: "mt-10" },
              { src: "/landing/scorecard.webp", alt: "A golfer's scorecard in the app, hole by hole", cls: "" },
            ].map((s) => (
              <div key={s.src} className={`w-1/2 max-w-[220px] overflow-hidden rounded-[1.75rem] border-8 border-forest-950 bg-white shadow-xl ${s.cls}`}>
                <Image src={s.src} alt={s.alt} width={780} height={1400} className="h-auto w-full" />
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 6. faq */}
      <section aria-labelledby="faq-h" className="bg-cream">
        <div className="mx-auto max-w-4xl px-5 py-20 sm:px-8">
          <h2 id="faq-h" className="font-display text-4xl text-forest-900">Frequently asked questions</h2>
          <div className="mt-10"><Faq items={FAQ} /></div>
        </div>
      </section>

      {/* 7. final call to action */}
      <section className="bg-forest-950 text-white">
        <div className="mx-auto max-w-6xl px-5 py-20 text-center sm:px-8">
          <h2 className="font-display text-4xl sm:text-5xl">Ready to make your next game easier?</h2>
          <p className="mx-auto mt-4 max-w-xl text-lg text-forest-100">See how Members Game can simplify everything from the first sign-up to the final payout.</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link href={`/pricing?plan=${plan}&intent=demo#get-started`} data-analytics="pricing:request_demo" className="btn-gold px-7">Schedule a Demo</Link>
            <div data-analytics="pricing:open_demo">
              <TryDemo label="Explore the Demo" className="btn min-h-12 border border-forest-600 px-7 text-white hover:bg-forest-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold-500" />
            </div>
          </div>
        </div>
      </section>

      {/* 8. lead capture */}
      <section id="get-started" aria-labelledby="form-h" className="mx-auto grid max-w-6xl scroll-mt-6 gap-12 px-5 py-20 sm:px-8 lg:grid-cols-[1fr_1.6fr]">
        <div>
          <h2 id="form-h" className="font-display text-4xl text-forest-900">{intent === "waitlist" ? "Join the Club Pro waitlist" : intent === "demo" ? "Schedule a demo" : intent === "founding" ? "Apply to become a Founding Club" : "Tell us about your game"}</h2>
          <p className="mt-4 text-lg leading-relaxed text-slate">We&apos;ll set it up with you: your course, your formats, your golfers. Nothing is charged online; we&apos;ll be in touch to get started.</p>
        </div>
        <PricingEnquiryForm plan={plan} intent={intent} />
      </section>

      <SiteFooter />
    </div>
  );
}

function PlanCard({ plan: p }: { plan: Plan }) {
  const soon = p.status === "coming_soon";
  const rec = p.recommended;
  const cta = rec ? "btn-gold w-full" : soon ? "btn-outline w-full" : "btn-primary w-full";
  return (
    <article aria-labelledby={`plan-${p.key}`}
      className={`relative flex flex-col rounded-3xl bg-white p-7 sm:p-8 ${rec ? "z-10 border-2 border-gold-500 shadow-2xl lg:-mt-4" : "border border-line shadow-lg"} ${soon ? "bg-forest-50/60" : ""}`}>
      {rec && <p className="absolute -top-3.5 left-1/2 -translate-x-1/2 rounded-full bg-gold-500 px-4 py-1 text-xs font-bold uppercase tracking-[0.12em] text-forest-950">Most Popular</p>}
      <div className="flex items-center justify-between gap-3">
        <h2 id={`plan-${p.key}`} className="font-display text-3xl text-forest-900">{p.name}</h2>
        {soon && <span className="pill bg-forest-900 text-gold-100">Coming soon</span>}
      </div>
      <p className="mt-2 min-h-12 text-slate">{p.description}</p>
      <p className="mt-6 flex items-baseline gap-1 text-forest-900">
        {p.priceIsFrom && <span className="mr-1 text-sm font-semibold text-slate">Starting at</span>}
        <span className="font-display text-5xl">{dollars(p.annualPrice)}</span><span className="font-semibold text-slate">/year</span>
      </p>
      <p className="mt-1 text-sm text-slate">{p.priceIsFrom ? "Billed annually" : `Less than ${dollars(monthlyCeiling(p.annualPrice))}/month, billed annually`}</p>
      <p className={`mt-3 text-sm font-semibold ${p.onboardingFee ? "text-forest-900" : "text-forest-700"}`}>{onboardingLabel(p)}</p>
      <Link href={href(p.key, p.cta.intent)} data-analytics={`pricing:select_${p.key}`} className={`${cta} mt-6`}>{p.cta.label}</Link>
      {p.designedFor && <p className="mt-6 text-sm text-slate"><span className="font-semibold text-forest-900">Designed for: </span>{p.designedFor}</p>}
      <h3 className="mt-6 eyebrow">{p.featuresLabel}</h3>
      <ul className="mt-3 grid gap-2.5">
        {p.features.map((f) => (
          <li key={f} className="flex gap-3 leading-snug">
            <svg aria-hidden viewBox="0 0 20 20" className={`mt-0.5 h-5 w-5 shrink-0 ${soon ? "text-slate" : "text-gold-600"}`} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              {soon ? <circle cx="10" cy="10" r="3" /> : <path d="M4.5 10.5l3.5 3.5 7.5-8" />}
            </svg>
            {f}
          </li>
        ))}
      </ul>
      {p.valueStatement && <p className="mt-6 rounded-xl bg-forest-50 px-4 py-3 text-sm font-semibold text-forest-900">{p.valueStatement}</p>}
      {p.note && <p className="mt-6 text-xs leading-relaxed text-slate">{p.note}</p>}
    </article>
  );
}

function FoundingClub() {
  const f = FOUNDING_CLUB;
  const base = planByKey(f.plan);
  const offer = [
    `Limited to the first ${f.limit} qualifying clubs`,
    `${dollars(f.annualPrice)} per year instead of ${dollars(base.annualPrice)}`,
    ...(f.onboardingWaived && base.onboardingFee ? [`${dollars(base.onboardingFee)} onboarding fee waived`] : []),
    `Annual subscription price protected for ${f.priceProtectedYears === 3 ? "three" : f.priceProtectedYears} years`,
    ...f.extraBenefits,
  ];
  return (
    <section aria-labelledby="founding-h" className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
      <div className="relative overflow-hidden rounded-3xl bg-forest-900 text-white">
        <div aria-hidden className="absolute inset-y-0 left-0 w-2 bg-gold-500" />
        <div className="grid gap-10 p-8 sm:p-12 lg:grid-cols-[1.1fr_1fr] lg:items-center">
          <div>
            <p className="eyebrow text-gold-500!">Founding Club Program</p>
            <h2 id="founding-h" className="mt-3 font-display text-4xl sm:text-5xl">{f.headline}</h2>
            <p className="mt-4 max-w-xl text-lg leading-relaxed text-forest-100">{f.copy}</p>
            <p className="mt-6 font-display text-3xl text-gold-500">Save {dollars(foundingFirstYearSavings())} in your first year.</p>
            <div className="mt-8">
              <Link href={href(f.plan, "founding")} data-analytics="pricing:select_founding" className="btn-gold w-full px-7 text-center sm:w-auto">{f.cta}</Link>
            </div>
            <p className="mt-5 max-w-xl text-sm leading-relaxed text-forest-100">{f.expectations}</p>
          </div>
          <ul className="grid gap-3 rounded-2xl bg-forest-950/60 p-6 sm:p-8">
            {offer.map((o) => (
              <li key={o} className="flex gap-3 text-lg leading-snug">
                <svg aria-hidden viewBox="0 0 20 20" className="mt-1 h-5 w-5 shrink-0 text-gold-500" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M4.5 10.5l3.5 3.5 7.5-8" /></svg>
                {o}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

const svg = (d: React.ReactNode) => (
  <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{d}</svg>
);
const ICONS = {
  chat: svg(<><path d="M4 5h16v10H9l-5 4z" /><path d="M3 3l18 18" /></>),
  people: svg(<><circle cx="9" cy="8" r="3" /><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" /><path d="M16 4.5a3 3 0 010 6M18 14.5c1.8.9 3 2.9 3 5.5" /></>),
  card: svg(<><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8M8 12h8M8 16h5" /></>),
  calc: svg(<><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8 7h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15v3M8 18h.01M12 18h.01" /></>),
  bell: svg(<><path d="M6 16V11a6 6 0 0112 0v5l2 2H4z" /><path d="M10 20a2 2 0 004 0" /></>),
  trophy: svg(<><path d="M8 4h8v5a4 4 0 01-8 0z" /><path d="M8 6H5a3 3 0 003 4M16 6h3a3 3 0 01-3 4M12 13v4M8 21h8M9 17h6" /></>),
  clock: svg(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>),
};
