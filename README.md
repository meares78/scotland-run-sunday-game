# Scotland Run Sunday Game

Mobile-first web app for the recurring Sunday game at Scotland Run Golf Club: sign-ups, groups, live scoring, handicaps, skins, twos, payouts and history.

- **App:** Next.js (App Router) + TypeScript + Tailwind, hosted on Vercel (deploys on every push to `main`).
- **Data & auth:** Supabase (Postgres with row-level security). Migrations in `supabase/migrations`.
- **Competition engine:** `src/engine` — pure, deterministic, unit-tested (`npm test`).

## Develop

```bash
cp .env.example .env.local
npm install
npm run dev
npm test
```

Database tests: see `supabase/README.md`.
