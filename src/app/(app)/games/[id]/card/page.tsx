import { PICKED_UP } from "@/engine/pickup";
import { getUnits } from "@/lib/club";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getGameDay } from "@/lib/gameDay";
import { isSigned, nameOf } from "@/lib/gameModel";
import { formatEastern, formatGameDate } from "@/lib/format";
import { formatHandicap } from "@/engine/handicap";
import { SignPanel } from "./SignPanel";

export const metadata = { title: "Scorecard" };

const toPar = (n: number) => (n === 0 ? "E" : n > 0 ? `+${n}` : `${n}`);

export default async function CardPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ golfer?: string; from?: string }>;
}) {
  const u = await getUnits();
  const { id } = await params;
  const { golfer: golferParam, from } = await searchParams;
  const day = await getGameDay(id);
  if (!day) notFound();
  // Anyone who can see the leaderboard (signed, organizer, or the game is final) can view any golfer's card;
  // the database only returns cards the viewer is allowed to see.
  const golferId = golferParam && (day.canManage || day.canSeeAll || day.game.state === "finalized") ? golferParam : day.userId;
  const fromResults = from === "results";
  const entry = day.field.find((f) => f.golfer.id === golferId);
  const card = day.cards[golferId];
  const snap = day.snapshots[golferId];
  const other = golferId !== day.userId;

  if (!entry || !card || !snap) {
    return (
      <div className="space-y-3">
        <Link href={fromResults ? `/games/${id}/results` : "/live"} className="text-sm font-semibold text-forest-700">← {fromResults ? "Results" : "Live"}</Link>
        <p className="card p-5 text-slate">There&apos;s no scorecard here for {other ? "this golfer" : "you"} yet.</p>
      </div>
    );
  }

  const signedBy = card.signedBy && day.field.find((f) => f.golfer.id === card.signedBy)?.golfer;
  const nines = [day.holes.slice(0, 9), day.holes.slice(9)];
  const total = (hs: typeof day.holes) => {
    let gross = 0, net = 0, par = 0, n = 0, x = 0;
    for (const h of hs) {
      const s = card.scores[h.number - 1];
      if (!s) continue;
      if (s.gross === PICKED_UP) { x++; continue; }
      n++; gross += s.gross; net += s.gross - snap.strokes[h.number - 1]; par += h.par;
    }
    return { gross, net, par, n, x };
  };
  const all = total(day.holes);
  const final = day.game.state === "finalized";
  const signed = isSigned(card);
  const line = (final ? day.official : null)?.players.find((p) => p.id === golferId);

  return (
    <div className="space-y-4">
      <Link href={fromResults ? `/games/${id}/results` : other ? `/games/${id}/manage` : "/live"} className="text-sm font-semibold text-forest-700">
        ← {fromResults ? (final ? "Final results" : "Leaderboard") : other ? "Organizer tools" : "Live"}
      </Link>
      <header>
        <p className="eyebrow">{formatGameDate(day.game.game_date)}{day.game.is_demo ? " · Test game" : ""}</p>
        <h1 className="font-display text-2xl text-forest-900">{other ? `${nameOf(entry.golfer)}'s card` : "Your scorecard"}</h1>
        <p className="text-sm text-slate">{day.tees.find((t) => t.id === snap.tee_set_id)?.label ?? ""} tees · playing handicap {formatHandicap(snap.playing_handicap)} · ● = stroke received</p>
      </header>

      {line && (
        <p className="text-sm font-semibold text-forest-800">
          {line.position != null ? `Finished ${line.tied ? "T" : ""}${line.position}` : ""}
          {line.totalWinningsCents ? ` · won ${u.amount(line.totalWinningsCents)}` : ""}
          {line.totalWinningsCents && day.payments[golferId]?.paidOut ? " · ✓ paid out" : ""}
        </p>
      )}
      {signed ? (
        <p className="rounded-xl bg-forest-50 p-3 text-sm font-semibold text-forest-800">
          ✓ Signed{card.signedAt ? ` ${formatEastern(card.signedAt, true)}` : ""}{signedBy && card.signedBy !== golferId ? ` by ${nameOf(signedBy)} (organizer)` : ""}
        </p>
      ) : card.status !== "submitted" ? (
        <p className="rounded-xl bg-gold-100 p-3 text-sm text-forest-950">
          {card.disputeNote ? <>Sent back to the scorekeeper: “{card.disputeNote}”. You&apos;ll sign once it&apos;s fixed and resubmitted.</> : "Your scorekeeper hasn't submitted the group's cards yet. You'll sign here once they do."}
        </p>
      ) : null}

      <div className="card overflow-hidden">
        {nines.map((nine, i) => {
          const t = total(nine);
          return (
            <table key={i} className="w-full table-fixed text-center text-sm">
              <colgroup><col className="w-16" />{nine.map((h) => <col key={h.number} />)}<col className="w-12" /></colgroup>
              <thead className="bg-forest-50 text-xs text-slate">
                <tr><th className="py-1.5 pl-3 text-left font-semibold">Hole</th>{nine.map((h) => <th key={h.number} className="font-semibold">{h.number}</th>)}<th className="pr-3 font-semibold">{i ? "In" : "Out"}</th></tr>
              </thead>
              <tbody>
                <tr className="text-xs text-slate"><td className="pl-3 text-left">Par</td>{nine.map((h) => <td key={h.number}>{h.par}</td>)}<td className="pr-3">{nine.reduce((a, h) => a + h.par, 0)}</td></tr>
                <tr className="border-t border-line font-bold">
                  <td className="py-2 pl-3 text-left font-semibold">Score</td>
                  {nine.map((h) => {
                    const s = card.scores[h.number - 1]?.gross;
                    const st = snap.strokes[h.number - 1];
                    const skin = line?.skinHoles.includes(h.number);
                    return (
                      <td key={h.number} className={`${s == null ? "text-slate" : s === PICKED_UP ? "text-bogey" : s < h.par ? "text-birdie" : s > h.par ? "text-bogey" : ""} ${skin ? "bg-gold-100" : ""}`}>
                        {s === PICKED_UP ? "X" : s ?? "–"}{st > 0 && <sup className="text-[8px] text-forest-700">{"●".repeat(st)}</sup>}
                      </td>
                    );
                  })}
                  <td className="pr-3">{t.x ? "X" : t.n ? t.gross : "–"}</td>
                </tr>
              </tbody>
            </table>
          );
        })}
        <div className="flex justify-between border-t border-line px-3 py-3 text-sm">
          <span>Gross <b>{all.x ? "X" : all.n ? all.gross : "–"}</b></span>
          <span>Net <b>{all.x ? "X" : all.n ? all.net : "–"}</b>{!all.x && <> ({all.n ? toPar(all.net - all.par) : "–"})</>}</span>
          <span className="text-slate">{all.n + all.x}/18 holes</span>
        </div>
        {all.x > 0 && (
          <p className="border-t border-line px-3 py-2 text-xs text-slate">
            X = picked up ({all.x === 1 ? "1 hole" : `${all.x} holes`}). {day.rules.format?.kind === "stableford"
              ? "Each X scores 0 points."
              : day.rules.format?.kind === "better_ball" ? "Partners' balls count on those holes." : "No total score, so no low net or low gross."} The other holes still count for skins and twos.
          </p>
        )}
        {line && (line.skinHoles.length > 0 || line.twoHoles.length > 0) && (
          <p className="border-t border-line px-3 py-2 text-xs text-slate">
            {line.skinHoles.length > 0 && <><span className="rounded bg-gold-100 px-1">Shaded</span> = skin won (hole {line.skinHoles.join(", ")}). </>}
            {line.twoHoles.length > 0 && <>Twos on hole {line.twoHoles.join(", ")}.</>}
          </p>
        )}
      </div>

      {!final && !fromResults && card.status === "submitted" && !signed && (other ? day.canManage : true) && (
        <SignPanel gameId={id} golferId={golferId} golferName={entry.golfer.first_name} forSomeoneElse={other} />
      )}
      {signed && !other && !fromResults && (
        <Link href={`/games/${id}/results`} className="btn-primary w-full">{final ? "Final results" : "Live leaderboard"}</Link>
      )}
    </div>
  );
}
