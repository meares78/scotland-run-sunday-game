import { Card, Funnel } from "@/components/analytics/charts";
import { ctxFrom, rpc, type Search } from "@/lib/analytics/server";

type Step = { step: string; n: number; median_hours?: number | null };
interface Funnels {
  activation: { steps: Step[]; immature: number };
  game_ops: { steps: Step[]; cancelled: number; pending: number; abandoned: number };
  participation: { steps: Step[]; withdrew: number; pending: number };
  bets: { steps: Step[]; declined: number; withdrawn: number; pending: number; expired: number; team: number };
  scoring: { steps: Step[] };
  club_onboarding: { steps: Step[] };
}
interface Paths { screens: { screen: string; views: number }[]; previous: { screen: string; n: number }[]; next: { screen: string; n: number }[]; exits: number }

export default async function Journeys({ searchParams }: { searchParams: Search }) {
  const { period, club } = await ctxFrom(searchParams);
  const sp = await searchParams;
  const screen = typeof sp.screen === "string" ? sp.screen : "home";
  const [f, p] = await Promise.all([
    rpc<Funnels>("analytics_funnels", { p_from: period.from, p_to: period.to, p_club: club }),
    rpc<Paths>("analytics_paths", { p_screen: screen, p_from: period.from, p_to: period.to }),
  ]);
  const keep = new URLSearchParams(Object.entries(sp).filter(([k, v]) => k !== "screen" && typeof v === "string") as [string, string][]);
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-forest-900">Journeys <span className="text-base font-normal text-slate">· {period.label}</span></h1>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="New golfer to second game" question="Do new accounts get as far as playing, and playing again?">
          <Funnel steps={f.activation.steps} />
          {f.activation.immature > 0 && <p className="mt-2 text-xs text-slate">{f.activation.immature} signed up in the last 28 days and haven&apos;t played yet: still in their window, not counted as lost.</p>}
        </Card>
        <Card title="Game day, start to finish" question="Where do games stall before results are official?">
          <Funnel steps={f.game_ops.steps} />
          <p className="mt-2 text-xs text-slate">Cancelled (a choice, not drop-off): {f.game_ops.cancelled} · still ahead: {f.game_ops.pending} · past their date without results: <b>{f.game_ops.abandoned}</b></p>
        </Card>
        <Card title="Sign-up to a counted round" question="Of the golfers who sign up, how many end up with a card in an official game?">
          <Funnel steps={f.participation.steps} />
          <p className="mt-2 text-xs text-slate">Dropped out before the lock: {f.participation.withdrew} · games still ahead: {f.participation.pending}</p>
        </Card>
        <Card title="Live scoring" question="Do cards get finished, submitted and signed?">
          <Funnel steps={f.scoring.steps} />
        </Card>
        <Card title="Bets" question="Offered bets that get accepted and settled">
          <Funnel steps={f.bets.steps} />
          <p className="mt-2 text-xs text-slate">Declined: {f.bets.declined} · withdrawn: {f.bets.withdrawn} · waiting for an answer: {f.bets.pending} · never answered before the game finished: <b>{f.bets.expired}</b> · team bets: {f.bets.team}</p>
        </Card>
        <Card title="New club to first game" question="Clubs created in the period">
          <Funnel steps={f.club_onboarding.steps} />
        </Card>
      </div>
      <Card title="Paths through the app" question="Where do people come from and go next on a screen?">
        <form className="mb-3 flex flex-wrap items-end gap-2 text-sm">
          {[...keep.entries()].map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <label className="flex flex-col gap-1"><span className="text-xs font-semibold text-slate">Screen</span>
            <select name="screen" defaultValue={screen} className="rounded-lg border border-line px-2 py-1.5">
              {[screen, ...p.screens.map((s) => s.screen).filter((s) => s !== screen)].map((s) => <option key={s} value={s}>{s.replaceAll("_", " ")}</option>)}
            </select></label>
          <button className="rounded-lg bg-forest-700 px-3 py-1.5 font-semibold text-white">Show</button>
        </form>
        {p.previous.length + p.next.length === 0 ? <p className="text-sm text-slate">No screen views recorded for this screen in the period (screen tracking starts when this release goes live).</p> : (
          <div className="grid gap-4 sm:grid-cols-2 text-sm">
            <div><h3 className="mb-1 font-semibold">Came from</h3><ol className="space-y-1">{p.previous.map((x) => <li key={x.screen} className="flex justify-between"><span>{x.screen.replaceAll("_", " ")}</span><span className="tabular-nums">{x.n}</span></li>)}</ol></div>
            <div><h3 className="mb-1 font-semibold">Went to</h3><ol className="space-y-1">{p.next.map((x) => <li key={x.screen} className="flex justify-between"><span>{x.screen.replaceAll("_", " ")}</span><span className="tabular-nums">{x.n}</span></li>)}</ol>
              <p className="mt-2 text-xs text-slate">Sessions that ended here: {p.exits}</p></div>
          </div>
        )}
      </Card>
    </div>
  );
}
