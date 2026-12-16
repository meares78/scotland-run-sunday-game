import { Fragment } from "react";
import type { TeamBetHole } from "@/engine/nassau";

/**
 * Hole-by-hole card for a 2v2 better-ball bet: all four golfers' gross scores, which ball counted for each team,
 * who won the hole, and how each match stood. names = [A1, A2, B1, B2] first names.
 */
export function TeamScorecard({ holes, names, aName, bName, net, leo }: { holes: TeamBetHole[]; names: string[]; aName: string; bName: string; net: boolean; leo?: "leo" | "leo18" }) {
  const ai = "A", bi = "B";
  const status = (lead: number | null) => (lead == null ? "" : lead === 0 ? "AS" : lead > 0 ? `${ai}${lead}` : `${bi}${-lead}`);
  const nines = [holes.filter((h) => h.number <= 9), holes.filter((h) => h.number >= 10)];

  const cell = (h: TeamBetHole, p: number) => {
    const g = h.gross[p];
    const x = Boolean(h.x?.[p]);
    const side = p < 2 ? "a" : "b";
    const counted = h.counted[p];
    const won = counted && h.winner === side;
    return (
      <td key={h.number} className={`px-0.5 py-1.5 text-center ${won ? "bg-forest-700 font-bold text-white" : counted ? "font-bold underline decoration-2 underline-offset-2" : "text-slate"} ${!won && g != null && g < h.par ? "!text-birdie" : ""}`}>
        {x ? "X" : g ?? "–"}
        {h.strokes[p] > 0 && <sup className={`text-[8px] ${won ? "text-gold-100" : "text-forest-700"}`}>{"●".repeat(h.strokes[p])}</sup>}
      </td>
    );
  };
  const teamRow = (label: string, key: string) => (
    <tr key={key} className="border-t-2 border-forest-100 bg-forest-50/50 text-[10px] font-semibold uppercase tracking-wider text-slate">
      <td className="py-1 pl-3" colSpan={10}>{label}</td>
    </tr>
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
              {teamRow(`${ai} · ${aName}`, "ta")}
              {[0, 1].map((p) => (
                <tr key={p} className="border-t border-line">
                  <td className="truncate py-1.5 pl-3 font-semibold">{names[p]}</td>
                  {nine.map((h) => <Fragment key={h.number}>{cell(h, p)}</Fragment>)}
                </tr>
              ))}
              {teamRow(`${bi} · ${bName}`, "tb")}
              {[2, 3].map((p) => (
                <tr key={p} className="border-t border-line">
                  <td className="truncate py-1.5 pl-3 font-semibold">{names[p]}</td>
                  {nine.map((h) => <Fragment key={h.number}>{cell(h, p)}</Fragment>)}
                </tr>
              ))}
              {leo !== "leo18" && (
              <tr className="border-t-2 border-forest-100 text-xs">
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
        X = picked up. Underlined = the ball that counted for that team{net ? " (net of strokes)" : ""}; green = that ball won the hole. Match rows show who&apos;s up:
        A1 = {aName} 1 up, B2 = {bName} 2 up, AS = all square. A blank means that match was already decided.
      </p>
    </section>
  );
}
