/** The whole group's card, hole by hole, so everyone can check their scores during the round. gross 0 = picked up (X). */
export function GroupCard({ holes, players, open = true }: {
  holes: { number: number; par: number }[];
  players: { id: string; name: string; scores: ({ gross: number } | null)[]; strokes: number[] }[];
  open?: boolean;
}) {
  const first = (n: string) => n.split(" ")[0];
  const sum = (p: (typeof players)[number], from: number, to: number) => {
    let t = 0, n = 0, x = false;
    for (let i = from; i < to; i++) { const s = p.scores[i]; if (!s) continue; if (s.gross === 0) x = true; else { t += s.gross; n++; } }
    return x ? "X" : n ? String(t) : "–";
  };
  const par = (from: number, to: number) => holes.slice(from, to).reduce((a, h) => a + h.par, 0);
  const total = (label: string, from: number, to: number) => (
    <tr className="border-t-2 border-forest-100 bg-cream font-semibold">
      <td className="py-1.5 pl-3">{label}</td>
      <td className="text-center text-slate">{par(from, to)}</td>
      {players.map((p) => <td key={p.id} className="text-center">{sum(p, from, to)}</td>)}
    </tr>
  );
  const row = (i: number) => {
    const h = holes[i];
    return (
      <tr key={h.number} className="border-t border-line">
        <td className="py-1.5 pl-3 font-semibold">{h.number}</td>
        <td className="text-center text-slate">{h.par}</td>
        {players.map((p) => {
          const g = p.scores[i]?.gross;
          return (
            <td key={p.id} className={`text-center ${g == null ? "text-slate/50" : g === 0 ? "font-bold text-bogey" : g < h.par ? "font-bold text-birdie" : g > h.par ? "text-bogey" : ""}`}>
              {g == null ? "–" : g === 0 ? "X" : g}
              {p.strokes[i] > 0 && <sup className="ml-0.5 text-[9px] text-forest-700">{"•".repeat(p.strokes[i])}</sup>}
            </td>
          );
        })}
      </tr>
    );
  };
  return (
    <details open={open} className="card overflow-hidden">
      <summary className="cursor-pointer px-4 py-3 font-semibold text-forest-900">Every hole, every golfer</summary>
      <table className="w-full text-sm">
        <thead>
          <tr className="bg-forest-50 text-xs text-slate">
            <th className="py-1.5 pl-3 text-left font-semibold">Hole</th>
            <th className="font-semibold">Par</th>
            {players.map((p) => <th key={p.id} className="font-semibold text-charcoal">{first(p.name)}</th>)}
          </tr>
        </thead>
        <tbody>
          {holes.slice(0, 9).map((_, i) => row(i))}
          {total("Out", 0, 9)}
          {holes.slice(9, 18).map((_, i) => row(i + 9))}
          {total("In", 9, 18)}
          {total("Total", 0, 18)}
        </tbody>
      </table>
      <p className="px-4 py-2 text-xs text-slate">Gross scores. • = a stroke on that hole. X = picked up. See something wrong? Tell your scorekeeper now so it&apos;s fixed before you sign.</p>
    </details>
  );
}
