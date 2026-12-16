import { Fragment } from "react";
import type { BetHole } from "@/engine/nassau";

/** Hole-by-hole card for a bet: both golfers' scores, who won each hole, and how each match stood. */
export function BetScorecard({ holes, aName, bName, net, leo }: { holes: BetHole[]; aName: string; bName: string; net: boolean; leo?: "leo" | "leo18" }) {
  let ai = aName.slice(0, 1).toUpperCase(), bi = bName.slice(0, 1).toUpperCase();
  if (ai === bi) { ai = aName.slice(0, 2); bi = bName.slice(0, 2); }
  const status = (lead: number | null) => (lead == null ? "" : lead === 0 ? "AS" : lead > 0 ? `${ai}${lead}` : `${bi}${-lead}`);
  const nines = [holes.filter((h) => h.number <= 9), holes.filter((h) => h.number >= 10)];

  const scoreCell = (gross: number | null, strokes: number, won: boolean, par: number, x = false) => (
    <td className={`px-0.5 py-1.5 text-center ${won ? "bg-forest-700 font-bold text-white" : x ? "font-bold text-bogey" : gross != null && gross < par ? "text-birdie" : ""}`}>
      {x ? "X" : gross ?? "–"}
      {strokes > 0 && <sup className={`text-[8px] ${won ? "text-gold-100" : "text-forest-700"}`}>{"●".repeat(strokes)}</sup>}
    </td>
  );

  return (
    <section className="card overflow-hidden">
      <div className="flex items-baseline justify-between px-4 pt-3">
        <h2 className="font-semibold text-forest-900">Hole by hole</h2>
        <p className="text-xs text-slate">{net ? "Gross scores, ● = stroke" : "Gross scores"}</p>
      </div>
      {nines.map((nine, n) => (
        <div key={n} className="overflow-x-auto">
          <table className="mt-2 w-full min-w-[340px] table-fixed text-sm">
            <colgroup><col className="w-16" />{nine.map((h) => <col key={h.number} />)}</colgroup>
            <thead>
              <tr className="bg-forest-50 text-xs text-slate">
                <th className="py-1.5 pl-3 text-left font-semibold">Hole</th>
                {nine.map((h) => <th key={h.number} className="text-center font-semibold">{h.number}</th>)}
              </tr>
            </thead>
            <tbody>
              <tr className="text-xs text-slate">
                <td className="py-1 pl-3">Par</td>
                {nine.map((h) => <td key={h.number} className="text-center">{h.par}</td>)}
              </tr>
              <tr className="border-t border-line">
                <td className="truncate py-1.5 pl-3 font-semibold">{aName}</td>
                {nine.map((h) => <Fragment key={h.number}>{scoreCell(h.aGross, h.aStrokes, h.winner === "a", h.par, h.aX)}</Fragment>)}
              </tr>
              <tr className="border-t border-line">
                <td className="truncate py-1.5 pl-3 font-semibold">{bName}</td>
                {nine.map((h) => <Fragment key={h.number}>{scoreCell(h.bGross, h.bStrokes, h.winner === "b", h.par, h.bX)}</Fragment>)}
              </tr>
              {leo !== "leo18" && (
              <tr className="border-t border-line text-xs">
                <td className="py-1.5 pl-3 text-slate">{n ? "Back" : "Front"}</td>
                {nine.map((h) => <td key={h.number} className="text-center font-semibold text-forest-800">{status(h.nineLead)}</td>)}
              </tr>
              )}
              {leo !== "leo" && (
              <tr className="border-t border-line text-xs">
                <td className="py-1.5 pl-3 text-slate">18</td>
                {nine.map((h) => <td key={h.number} className="text-center font-semibold text-forest-800">{status(h.overallLead)}</td>)}
              </tr>
              )}
            </tbody>
          </table>
        </div>
      ))}
      <p className="border-t border-line px-4 py-2 text-xs text-slate">
        Green = won the hole{net ? " (net of strokes)" : ""}. X = picked up (loses the hole). {leo === "leo18" ? "The 18 row shows who's up in the match being played, starting again at each new match" : <>{leo === "leo" ? "Nine rows" : "Match rows"} show who&apos;s up after each hole</>}: {ai}1 = {aName} 1 up, {bi}2 = {bName} 2 up, AS = all square.
        A blank means that match was already decided.
      </p>
    </section>
  );
}

