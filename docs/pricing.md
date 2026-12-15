# Pricing (membersgame.com/pricing)

**Change prices, limits, fees or the Founding Club offer in one file: `src/lib/pricing.ts`.**
The pricing page, calculator, enquiry form, homepage teaser and Platform screen all read from it.
`npm test` (`src/lib/pricing.test.ts`) checks that the copy still matches the numbers (e.g. "Less than $25/month",
"Save $799"); if you change a price, update the value statements it flags.

| To change | In `src/lib/pricing.ts` |
|---|---|
| A plan's price, onboarding fee or golfer limit | `PLANS[].annualPrice`, `onboardingFee`, `maxGolfers` |
| Plan wording, features, button text | `PLANS[].description`, `features`, `valueStatement`, `cta` |
| Turn the Founding Club offer off | `FOUNDING_CLUB.enabled = false` (hides the section, form checkbox and calculator option) |
| Founding price, limit, years protected | `FOUNDING_CLUB.annualPrice`, `limit`, `priceProtectedYears` |
| Page headline and intro | `PRICING_INTRO` |
| Calculator starting values | `CALCULATOR_DEFAULTS` |
| Form choices (roles, game counts) | `ROLES`, `GAME_COUNTS` |

FAQ and the "Why Members Game" copy are in `src/app/pricing/page.tsx`.

## What's not here on purpose
- No payments, Stripe, billing or plan enforcement. Limits are marketing terms; the app doesn't count golfers per plan.
- The Exchange and anything to do with real-money wagering stay off the pricing page pending legal review.
- Pricing shows only on membersgame.com. On a club's address `/pricing` sends people to the club's app.

## Enquiries
The form saves to `club_enquiries` (migration 45 adds name split, role, games, plan, founding interest, intent, source)
and emails the owner when `RESEND_API_KEY` is set. Before migration 45 is applied, the form falls back to the
homepage function and writes the extra answers into the message. Enquiries show on the Platform screen.
