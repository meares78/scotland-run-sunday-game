import Link from "next/link";
import { formatHandicap } from "@/engine/handicap";
import { holesCompleted, isSigned, nameOf, type GameDay } from "@/lib/gameModel";

/** Published groups with tee times, scorekeeper and progress; each links to its live card. */
export function GroupsList({ day, highlightMine = true }: { day: GameDay; highlightMine?: boolean }) {
  // Until you've signed your card you only see your own group's scores.
  const visible = day.groups.filter((g) => g.published && (day.canSeeAll || g.members.includes(day.userId)));
  const golfer = (u: string) => day.field.find((f) => f.golfer.id === u)?.golfer;
  return (
    <ul className="space-y-3">
      {visible.map((g) => {
        const mine = highlightMine && g.members.includes(day.userId);
        const thru = Math.min(...g.members.map((u) => holesCompleted(day.cards[u])));
        const submitted = g.members.every((u) => day.cards[u]?.status === "submitted");
        const signed = g.members.filter((u) => isSigned(day.cards[u])).length;
        return (
          <li key={g.id}>
            <Link href={`/games/${day.game.id}/score/${g.id}`} className={`card block p-4 ${mine ? "border-gold-500 ring-2 ring-gold-500/30" : ""}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-lg text-forest-900">{g.name}{mine ? " · You" : ""}</span>
                <span className="text-sm text-slate">
                  {g.tee_time ? g.tee_time.slice(0, 5) : ""}{g.start_hole !== 1 ? ` · starts #${g.start_hole}` : ""}
                </span>
              </div>
              <ul className="mt-1 text-sm">
                {g.members.map((u) => {
                  const p = golfer(u);
                  const s = day.snapshots[u];
                  const tee = s && day.tees.find((t) => t.id === s.tee_set_id)?.label;
                  return (
                    <li key={u} className="flex justify-between gap-2">
                      <span>{p ? nameOf(p) : "Golfer"}{u === g.scorekeeperId ? <span className="ml-1 text-xs font-semibold text-gold-600">✎ scorekeeper</span> : null}</span>
                      <span className="shrink-0 text-slate">{tee ? `${tee} · ` : ""}<b className="text-charcoal">{s ? formatHandicap(s.playing_handicap) : ""}</b></span>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-1 text-xs font-semibold text-forest-700">
                {submitted ? `✓ Cards submitted · ${signed}/${g.members.length} signed` : thru > 0 ? `Thru ${thru} · watch live →` : "Not started · open card →"}
              </p>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
