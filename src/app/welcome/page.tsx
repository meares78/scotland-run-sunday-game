import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { isPlatformHost } from "@/lib/club";
import { TryDemo } from "@/components/TryDemo";
import { SiteFooter, SiteHeader } from "@/components/marketing/SiteChrome";
import { dollars, PLANS, PRICING_INTRO } from "@/lib/pricing";
import { EnquiryForm } from "./EnquiryForm";

export const metadata: Metadata = {
  title: { absolute: "Members Game · Your club's game, members only" },
  description: "Sign-ups, handicaps, groups, live scoring and payouts for your club's weekly game, in one private app only your members can open.",
};

const GAME_DAY = [
  { when: "Saturday, 6:00 PM", what: "Sign-ups close", text: "The field locks. Each member's handicap comes from their index and the tees they play, so nobody has to look anything up." },
  { when: "Sunday, 7:00 AM", what: "Groups go out", text: "Groups, tee times and scorekeepers are set and sent to every phone. Guests are slotted in like anyone else." },
  { when: "On the course", what: "Scores go in hole by hole", text: "One scorekeeper per group. Everyone follows the live leaderboard, net and gross, from the cart." },
  { when: "In the grill room", what: "Cards signed, payouts done", text: "Low net, skins and twos are worked out to the dollar, with ties split the way your club splits them." },
];

const FORMATS = [
  "Low net, skins and twos",
  "Stableford",
  "Two-man and four-man better ball",
  "Low net and low gross",
  "A different format any week, set before groups go out",
  "Side bets: Nassau, team bets and Vegas",
  "Season standings",
  "Your course: every tee, rating and slope, and holes that change from week to week",
];

const GATE = [
  { title: "Only members get in", text: "Upload your club roster. Anyone whose email isn't on it waits for an admin to approve them." },
  { title: "Your own address", text: "yourclub.membersgame.com, kept out of search engines. Nothing about your game is public." },
  { title: "Guests welcome, app not required", text: "A member brings a guest; the guest plays the game without an account." },
  { title: "Your rules, your admins", text: "Club admins set the formats, days and fees, and can suspend or remove a member in a tap. History stays." },
  { title: "Score, not money", text: "The app keeps score and shows who's owed what. It never holds or moves money." },
];

export default async function Welcome({ searchParams }: { searchParams: Promise<{ demo?: string }> }) {
  if (!(await isPlatformHost())) redirect("/");
  // never name or link a real club here: members sign in (header), and the sign-in page sends them on to their own club
  const demoDown = (await searchParams).demo === "unavailable";

  return (
    <div className="bg-white text-charcoal">
      <SiteHeader current="home" />

      {/* hero: the game itself */}
      <section className="bg-forest-950 text-white">
        <div className="mx-auto grid max-w-6xl gap-12 px-5 pb-20 pt-10 sm:px-8 md:grid-cols-[1.1fr_1fr] md:items-center md:pb-28 md:pt-16">
          <div>
            <h1 className="font-display text-5xl leading-[1.05] sm:text-6xl">Your club&apos;s game.<br />Members only.</h1>
            <p className="mt-6 max-w-lg text-lg leading-relaxed text-forest-100">
              Members Game runs the weekly game at private clubs: sign-ups, handicaps, groups, live scoring and payouts, in one app that only your members can open.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a href="#enquire" className="min-h-12 rounded-lg bg-gold-500 px-6 py-3 font-semibold text-forest-950 hover:bg-gold-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">Bring it to your club</a>
              <TryDemo className="min-h-12 rounded-lg border border-forest-600 px-6 py-3 font-semibold text-white hover:bg-forest-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-500 disabled:opacity-70" />
            </div>
            <p className="mt-4 max-w-md text-sm text-forest-100">
              {demoDown ? "The demo isn't available right now. Try again in a few minutes." : "The demo opens Pine Hollow, a made-up club with a finished game and one open for sign-ups. Tap around and keep score: it puts itself back every few hours."}
            </p>
          </div>
          <ScorecardHero />
        </div>
      </section>

      {/* game day, in order */}
      <section className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
        <h2 className="font-display text-4xl text-forest-900">Game day, handled</h2>
        <p className="mt-3 max-w-2xl text-lg text-slate">From the Saturday sign-up sheet to the last payout, the whole game runs in one place. The organizer stops doing math on a napkin.</p>
        <ol className="mt-12 grid gap-10 md:grid-cols-4 md:gap-6">
          {GAME_DAY.map((s) => (
            <li key={s.when} className="border-t-2 border-gold-500 pt-5">
              <p className="text-sm font-semibold text-gold-600">{s.when}</p>
              <h3 className="mt-1 font-display text-xl text-forest-900">{s.what}</h3>
              <p className="mt-2 leading-relaxed text-slate">{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* the app */}
      <section className="bg-forest-50">
        <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
          <h2 className="font-display text-4xl text-forest-900">On every member&apos;s phone</h2>
          <p className="mt-3 max-w-2xl text-lg text-slate">Members add it to their home screen from the browser in a few seconds. No app store needed.</p>
          <div className="mt-12 grid gap-10 sm:grid-cols-3">
            {[
              { src: "/landing/leaderboard.webp", alt: "Final leaderboard with net scores and winnings", caption: "The leaderboard, live and final" },
              { src: "/landing/payouts.webp", alt: "Payouts for each golfer after the entry fee", caption: "Payouts, settled to the dollar" },
              { src: "/landing/scorecard.webp", alt: "A golfer's scorecard with strokes received", caption: "Every card, hole by hole" },
            ].map((s) => (
              <figure key={s.src}>
                <div className="mx-auto max-w-[280px] overflow-hidden rounded-[2rem] border-[10px] border-forest-950 bg-white shadow-xl">
                  <Image src={s.src} alt={s.alt} width={780} height={1400} className="h-auto w-full" />
                </div>
                <figcaption className="mt-4 text-center font-semibold text-forest-900">{s.caption}</figcaption>
              </figure>
            ))}
          </div>
        </div>
      </section>

      {/* formats */}
      <section className="mx-auto grid max-w-6xl gap-10 px-5 py-20 sm:px-8 md:grid-cols-[1fr_1.4fr]">
        <div>
          <h2 className="font-display text-4xl text-forest-900">Played the way your club plays</h2>
          <p className="mt-3 text-lg text-slate">Every club&apos;s game is a little different. Set yours up once; change it any week.</p>
        </div>
        <ul className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {FORMATS.map((f) => (
            <li key={f} className="flex gap-3 text-lg leading-snug">
              <span aria-hidden className="mt-2 h-2 w-2 shrink-0 rounded-full bg-gold-500" />{f}
            </li>
          ))}
        </ul>
      </section>

      {/* privacy */}
      <section className="bg-forest-900 text-white">
        <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
          <h2 className="font-display text-4xl">Behind the gate</h2>
          <p className="mt-3 max-w-2xl text-lg text-forest-100">Your game belongs to your members. Members Game is built to keep it that way.</p>
          <dl className="mt-12 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
            {GATE.map((g) => (
              <div key={g.title}>
                <dt className="font-display text-xl text-gold-100">{g.title}</dt>
                <dd className="mt-2 leading-relaxed text-forest-100">{g.text}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* pricing teaser (prices from src/lib/pricing.ts) */}
      <section aria-labelledby="pricing-h" className="bg-forest-50">
        <div className="mx-auto grid max-w-6xl gap-10 px-5 py-20 sm:px-8 md:grid-cols-[1.2fr_1fr] md:items-center">
          <div>
            <h2 id="pricing-h" className="font-display text-4xl text-forest-900">Simple annual pricing</h2>
            <p className="mt-3 max-w-xl text-lg text-slate">{PRICING_INTRO.supporting} Plans for a single weekly game and for every game at your club.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/pricing" data-analytics="welcome:see_pricing" className="btn-primary px-7">See plans and pricing</Link>
            </div>
          </div>
          <ul className="grid gap-3">
            {PLANS.map((p) => (
              <li key={p.key} className={`flex items-center justify-between gap-4 rounded-2xl bg-white px-5 py-4 ${p.recommended ? "border-2 border-gold-500" : "border border-line"}`}>
                <span className="font-display text-xl text-forest-900">{p.name}{p.status === "coming_soon" && <span className="ml-2 align-middle font-sans text-xs font-semibold text-slate">Coming soon</span>}</span>
                <span className="font-semibold text-forest-900">{p.priceIsFrom ? "from " : ""}{dollars(p.annualPrice)}<span className="font-normal text-slate">/year</span></span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* enquire */}
      <section id="enquire" className="mx-auto grid max-w-6xl scroll-mt-6 gap-12 px-5 py-20 sm:px-8 md:grid-cols-[1fr_1.5fr]">
        <div>
          <h2 className="font-display text-4xl text-forest-900">Bring Members Game to your club</h2>
          <p className="mt-4 text-lg leading-relaxed text-slate">Tell us how your game works today. We&apos;ll set your club up with you: your course, your formats, your members.</p>
          <p className="mt-4 text-lg leading-relaxed text-slate">Plans start at {dollars(Math.min(...PLANS.map((p) => p.annualPrice)))} a year. <Link href="/pricing" className="font-semibold text-forest-700 underline underline-offset-4">See pricing</Link>.</p>
        </div>
        <EnquiryForm />
      </section>

      <SiteFooter />
    </div>
  );
}

/** The opening image: a final leaderboard card, as the app shows it (made-up golfers). */
function ScorecardHero() {
  const rows = [
    { pos: "1", name: "J. Whitmore", net: "−4", gross: 74, won: "$120" },
    { pos: "2", name: "R. Castellano", net: "−2", gross: 81, won: "$70" },
    { pos: "T3", name: "D. Okafor", net: "E", gross: 79, won: "$25" },
    { pos: "T3", name: "M. Brennan", net: "E", gross: 88, won: "$25" },
    { pos: "5", name: "T. Lindqvist", net: "+1", gross: 84, won: "" },
  ];
  const holes = [4, 3, 5, 4, 4, 3, 4, 5, 4];
  const card = [4, 2, 5, 5, 4, 3, 3, 5, 4];
  return (
    <div className="mx-auto w-full max-w-md rotate-1 rounded-2xl bg-white p-5 text-charcoal shadow-2xl ring-1 ring-black/5 md:rotate-2">
      <div className="flex items-baseline justify-between border-b-2 border-gold-500 pb-3">
        <p className="font-display text-2xl text-forest-900">Sunday Game</p>
        <p className="text-sm font-semibold text-slate">Final</p>
      </div>
      <table className="mt-3 w-full text-left text-[15px]">
        <thead className="text-xs text-slate"><tr><th className="py-1 font-semibold">Pos</th><th className="font-semibold">Golfer</th><th className="text-right font-semibold">Net</th><th className="text-right font-semibold">Gross</th><th className="text-right font-semibold">Won</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className="border-t border-line">
              <td className="py-2 text-slate">{r.pos}</td>
              <td className="font-semibold text-forest-900">{r.name}</td>
              <td className={`text-right font-semibold ${r.net.startsWith("−") ? "text-birdie" : ""}`}>{r.net}</td>
              <td className="text-right text-slate">{r.gross}</td>
              <td className="text-right font-semibold">{r.won}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-4 rounded-lg bg-forest-50 p-3">
        <p className="text-xs font-semibold text-slate">J. Whitmore, front nine</p>
        <div className="mt-2 grid grid-cols-9 gap-1 text-center text-sm">
          {holes.map((par, i) => <span key={`p${i}`} className="text-xs text-slate">{par}</span>)}
          {card.map((s, i) => (
            <span key={`s${i}`} className={`mx-auto flex h-7 w-7 items-center justify-center font-semibold ${s < holes[i] ? "rounded-full ring-2 ring-birdie text-birdie" : s > holes[i] ? "ring-1 ring-bogey text-bogey" : ""}`}>{s}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
