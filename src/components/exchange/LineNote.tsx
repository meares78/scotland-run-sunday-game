import { betPlayers, type BetView } from "@/lib/bets";

export type LineInfo = {
  markets: Record<string, { p_a: number; a: number; b: number }>;
  golfers: { id: string; index: number; rounds: number; uses_form: boolean; form_vs_usual: number | null }[];
  model: { handicap_weight: number; recent_rounds: number; min_rounds: number };
};

/** How the app set the odds, in plain words, with each golfer's inputs. */
export function LineNote({ bet, line }: { bet: BetView; line: LineInfo }) {
  const name = (id: string) => betPlayers(bet).find((p) => p.id === id)?.first_name ?? "Golfer";
  const hw = Math.round(line.model.handicap_weight * 100);
  return (
    <div className="space-y-1">
      <p>The app sets the odds: {hw}% handicap, {100 - hw}% each golfer&apos;s last {line.model.recent_rounds} rounds here. No house cut.</p>
      <ul className="space-y-0.5">
        {line.golfers.map((g) => (
          <li key={g.id}>
            <b>{name(g.id)}</b> · {g.index.toFixed(1)} index ·{" "}
            {g.uses_form && g.form_vs_usual != null
              ? Math.abs(g.form_vs_usual) < 0.5 ? "playing to their usual level" : `playing ${Math.abs(g.form_vs_usual).toFixed(1)} ${g.form_vs_usual < 0 ? "better" : "worse"} than usual`
              : `handicap only (fewer than ${line.model.min_rounds} rounds)`}
          </li>
        ))}
      </ul>
    </div>
  );
}
