import type { VegasHole } from "@/engine/vegas";

/**
 * Vegas card: all four gross scores, each team's number for the hole (↺ = flipped by the other team's birdie,
 * ×2 = flipped and doubled), the points on the hole and the running total. names = [A1, A2, B1, B2].
 */
export function VegasScorecard({ holes, names, aName, bName }: { holes: VegasHole[]; names: string[]; aName: string; bName: string }) {
  const nines = [holes.filter((h) => h.number <= 9), holes.filter((h) => h.number >= 10)];
  const pts = (v: number | null) => (v == null ? "–" : v === 0 ? "0" : v > 0 ? `A+${v}` : `B+${-v}`);
  const scoreCell = (h: VegasHole, p: number) => {
    const g = h.gross[p];
    return <td key={h.number} className={`px-0.5 py-1.5 text-center ${g != null && g < h.par ? "font-bold text-birdie" : "text-slate"}`}>{g ?? "–"}</td>;
  };
  const numberCell = (h: VegasHole, side: "a" | "b") => {
    const n = side === "a" ? h.aNumber : h.bNumber;
    const flipped = side === "a" ? h.aFlipped : h.bFlipped;
    const doubled = side === "a" ? h.aDoubled : h.bDoubled;
    const won = h.points != null && ((side === "a" && h.points > 0) || (side === "b" && h.points < 0));
    return (
      <td key={h.number} className={`px-0.5 py-1.5 text-center text-xs font-bold ${won ? "bg-forest-700 text-white" : ""} ${flipped ? "underline decoration-bogey decoration-2" : ""}`}>
        {n ?? "–"}{doubled ? "×" : ""}
      </td>
    );
  };
  return (
    <section className="card overflow-hidden">
      <div className="flex items-baseline justify-between px-4 pt-3">
        <h2 className="font-semibold text-forest-900">Vegas, hole by hole</h2>
        <p className="text-xs text-slate">Gross</p>
      </div>
      {nines.map((nine, n) => (
        <div key={n} className="overflow-x-auto">
          <table className="mt-2 w-full min-w-[360px] table-fixed text-sm">
            <colgroup><col className="w-16" />{nine.map((h) => <col key={h.number} />)}</colgroup>
            <thead>
              <tr className="bg-forest-50 text-xs text-slate">
                <th className="py-1.5 pl-3 text-left font-semibold">Hole</th>
                {nine.map((h) => <th key={h.number} className="text-center font-semibold">{h.number}</th>)}
              </tr>
            </thead>
            <tbody>
              <tr className="text-xs text-slate"><td className="py-1 pl-3">Par</td>{nine.map((h) => <td key={h.number} className="text-center">{h.par}</td>)}</tr>
              {[0, 1].map((p) => <tr key={p} className="border-t border-line"><td className="truncate py-1.5 pl-3 font-semibold">{names[p]}</td>{nine.map((h) => scoreCell(h, p))}</tr>)}
              <tr className="border-t border-line bg-forest-50/50"><td className="truncate py-1.5 pl-3 text-xs font-semibold uppercase text-slate">A · {aName}</td>{nine.map((h) => numberCell(h, "a"))}</tr>
              {[2, 3].map((p) => <tr key={p} className="border-t-2 border-forest-100"><td className="truncate py-1.5 pl-3 font-semibold">{names[p]}</td>{nine.map((h) => scoreCell(h, p))}</tr>)}
              <tr className="border-t border-line bg-forest-50/50"><td className="truncate py-1.5 pl-3 text-xs font-semibold uppercase text-slate">B · {bName}</td>{nine.map((h) => numberCell(h, "b"))}</tr>
              <tr className="border-t-2 border-forest-100 text-xs"><td className="py-1.5 pl-3 text-slate">Points</td>{nine.map((h) => <td key={h.number} className="text-center font-semibold">{pts(h.points)}</td>)}</tr>
              <tr className="border-t border-line text-xs"><td className="py-1.5 pl-3 text-slate">Total</td>{nine.map((h) => <td key={h.number} className="text-center font-semibold text-forest-800">{pts(h.running)}</td>)}</tr>
            </tbody>
          </table>
        </div>
      ))}
      <p className="border-t border-line px-4 py-2 text-xs text-slate">
        Green = the lower number, which won the hole. Red underline = flipped by the other team&apos;s birdie; × = flipped and doubled (two under).
        Points: A+10 = {aName} won 10 on the hole. Birdies are in red.
      </p>
    </section>
  );
}
