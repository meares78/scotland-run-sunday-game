"use client";

import Link from "next/link";
import { useState } from "react";
import type { CompetitionResult, PlayerLine } from "@/engine/competition";
import { dollars } from "@/engine/money";
import { formatHandicap } from "@/engine/handicap";
import { money } from "@/lib/format";
import { PaidCheckbox } from "./PaidCheckbox";

const TABS = ["Low net", "Skins", "Twos", "Money"] as const;
const toPar = (n: number) => (n === 0 ? "E" : n > 0 ? `+${n}` : `${n}`);

/** gameId: when given, each golfer's name links to their hole-by-hole scorecard. */
export function Leaderboard({ result, final, meId, tees = {}, gameId, paidOut = [], canMarkPaid = false }: {
  result: CompetitionResult; final: boolean; meId: string; tees?: Record<string, string>; gameId?: string;
  /** Golfers the organizer has marked as paid out (shaded green for everyone). */
  paidOut?: string[];
  /** Organizer on a final game: show the paid-out checkboxes. */
  canMarkPaid?: boolean;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Low net");
  const name = (id: string | null) => result.players.find((p) => p.id === id)?.name ?? "—";
  const projected = final ? "" : " (if it ended now)";

  const ranked = result.players
    .filter((p) => p.status === "active")
    .sort((a, b) => (a.position ?? 999) - (b.position ?? 999) || (b.holesPlayed - a.holesPlayed) || a.name.localeCompare(b.name));
  const out = result.players.filter((p) => p.status !== "active");
  const r = result.reconciliation;

  return (
    <div className="space-y-3">
      {result.status === "below_minimum" && (
        <p className="rounded-xl bg-gold-100 p-3 text-sm text-forest-950">{r.pendingReasons[0]}</p>
      )}
      <div role="tablist" className="grid grid-cols-4 gap-1 rounded-xl bg-line p-1">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={`min-h-10 rounded-lg text-sm font-semibold ${tab === t ? "bg-paper text-forest-900 shadow-sm" : "text-slate"}`}>
            {t}
          </button>
        ))}
      </div>

      {tab === "Low net" && (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-forest-50 text-left text-xs text-slate">
              <tr><th className="py-2 pl-3 font-semibold">Pos</th><th className="font-semibold">Golfer</th><th className="text-right font-semibold">Thru</th><th className="text-right font-semibold">Net</th><th className="text-right font-semibold">Gross</th><th className="pr-3 text-right font-semibold">$</th></tr>
            </thead>
            <tbody>
              {ranked.map((p) => <Row key={p.id} p={p} me={p.id === meId} tee={tees[p.id]} href={gameId ? `/games/${gameId}/card?golfer=${p.id}&from=results` : undefined} />)}
              {out.map((p) => (
                <tr key={p.id} className="border-t border-line text-slate">
                  <td className="py-2.5 pl-3 text-xs font-bold uppercase">{p.status}</td>
                  <td>{p.name}</td><td className="text-right">{p.holesPlayed}</td><td /><td className="text-right">{p.holesPlayed ? p.grossTotal : "–"}</td><td className="pr-3" />
                </tr>
              ))}
            </tbody>
          </table>
          {gameId && <p className="border-t border-line px-3 py-2 text-xs text-slate">Tap a name to see that golfer&apos;s scorecard.</p>}
          {result.official && (
            <p className="border-t border-line px-3 py-2 text-xs text-slate">
              Top {result.paidPositions} paid{projected}: {result.positionPayoutsCents.map((c) => dollars(c)).join(" · ")}. Ties split the places they cover.
            </p>
          )}
        </div>
      )}

      {tab === "Skins" && (
        <div className="card divide-y divide-line">
          <p className="px-4 py-2 text-xs text-slate">Gross skins: the lowest score on a hole wins it outright; a tie means no skin.{final ? "" : " Values change as more skins are won."}</p>
          {result.skins.filter((s) => s.status !== "no_scores").length === 0 && <p className="p-4 text-slate">No scores yet.</p>}
          {result.skins.filter((s) => s.status !== "no_scores").map((s) => (
            <div key={s.hole} className="flex min-h-12 items-center justify-between gap-2 px-4 text-sm">
              <span className="w-14 shrink-0 font-semibold text-slate">Hole {s.hole}</span>
              <span className="min-w-0 flex-1 truncate">
                {s.status === "won" ? <><b>{name(s.winnerId)}</b> · {s.winningGross}</> : s.status === "tied" ? `Tied at ${s.lowScore}` : "No qualifying score"}
                {!s.confirmed && <span className="ml-1 text-xs text-slate">({s.scoresIn}/{s.scoresExpected} in)</span>}
              </span>
              <span className="font-semibold">{s.status === "won" && s.valueCents ? dollars(s.valueCents) : ""}</span>
            </div>
          ))}
        </div>
      )}

      {tab === "Twos" && (
        <div className="card divide-y divide-line">
          <p className="px-4 py-2 text-xs text-slate">Any gross 2 on any hole shares the twos pot.</p>
          {result.twos.length === 0 ? <p className="p-4 text-slate">No twos yet.</p> : result.twos.map((t, i) => (
            <div key={i} className="flex min-h-12 items-center justify-between px-4 text-sm">
              <span><b>{name(t.playerId)}</b> · hole {t.hole}</span>
              <span className="font-semibold">{t.valueCents ? dollars(t.valueCents) : ""}</span>
            </div>
          ))}
        </div>
      )}

      {tab === "Money" && (
        <div className="space-y-3">
          <div className="card divide-y divide-line">
            {[...result.players].sort((a, b) => b.totalWinningsCents - a.totalWinningsCents || a.name.localeCompare(b.name)).map((p) => {
              const paid = final && p.totalWinningsCents > 0 && paidOut.includes(p.id);
              return (
                <div key={p.id} className={`flex min-h-12 items-center justify-between gap-2 px-4 text-sm ${paid ? "bg-forest-100" : p.id === meId ? "bg-gold-100" : ""}`}>
                  <span className="min-w-0">
                    <span className={`block truncate font-semibold ${paid ? "text-forest-800" : ""}`}>{p.name}</span>
                    {paid && <span className="block text-xs font-semibold text-forest-700">✓ Paid out</span>}
                  </span>
                  <span className="flex items-center gap-1 text-right">
                    <span>
                      <b>{dollars(p.totalWinningsCents)}</b>
                      <span className={`ml-2 text-xs ${p.netResultCents > 0 ? "text-forest-700" : "text-slate"}`}>{money(p.netResultCents)} after {dollars(p.entryFeeCents)} entry</span>
                    </span>
                    {canMarkPaid && gameId && p.totalWinningsCents > 0 && (
                      <PaidCheckbox gameId={gameId} golferId={p.id} name={p.name} kind="payout" checked={paidOut.includes(p.id)} />
                    )}
                  </span>
                </div>
              );
            })}
          </div>
          {final && (() => {
            const winners = result.players.filter((p) => p.totalWinningsCents > 0);
            const done = winners.filter((p) => paidOut.includes(p.id)).length;
            return winners.length > 0 && (canMarkPaid || done > 0) ? (
              <p className="px-1 text-xs text-slate">
                <span className="mr-1 inline-block h-3 w-3 rounded-sm bg-forest-100 align-middle" /> Paid out {done} of {winners.length}
                {canMarkPaid ? ". Tick the box once you've paid someone. Everyone sees the green; only you see the boxes." : ""}
              </p>
            ) : null;
          })()}
          <div className="card space-y-1 p-4 text-sm">
            <p className="font-semibold text-forest-900">The pot{projected}</p>
            <p>{r.fieldSize} golfers × {dollars(result.players[0]?.entryFeeCents ?? 0)} = <b>{dollars(r.entryFeesCents)}</b></p>
            {result.official && <p className="text-slate">Low net {dollars(r.lowNetPoolCents)} · Skins {dollars(r.skinsPoolCents)} · Twos {dollars(r.twosPoolCents)}</p>}
            {r.rollovers.map((x) => <p key={x} className="text-slate">{x}</p>)}
            {r.pendingCents > 0 && result.official && <p className="text-slate">Held for the organizer: {dollars(r.pendingCents)}</p>}
            {final && <p className="text-xs text-slate">{r.balanced ? "✓ Payouts add up to the entry fees." : "⚠ Payouts don't add up. Tell the organizer."}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

function Row({ p, me, tee, href }: { p: PlayerLine; me: boolean; tee?: string; href?: string }) {
  return (
    <tr className={`border-t border-line ${me ? "bg-gold-100" : ""}`}>
      <td className="py-2.5 pl-3 font-semibold">{p.position == null ? "–" : `${p.tied ? "T" : ""}${p.position}`}</td>
      <td className="py-1.5 pr-1">
        {href && p.holesPlayed ? (
          <Link href={href} className="block font-semibold leading-tight text-forest-900 underline decoration-line decoration-2 underline-offset-2">{p.name}</Link>
        ) : (
          <span className="block font-semibold leading-tight">{p.name}</span>
        )}
        <span className="block text-xs text-slate">{tee ? `${tee} · ` : ""}{formatHandicap(p.playingHandicap)}</span>
      </td>
      <td className="text-right">{p.complete ? "F" : p.holesPlayed || "–"}</td>
      <td className={`text-right font-bold ${p.netToPar < 0 ? "text-birdie" : ""}`}>{p.holesPlayed ? toPar(p.netToPar) : "–"}</td>
      <td className="text-right">{p.holesPlayed ? p.grossTotal : "–"}</td>
      <td className="pr-3 text-right font-semibold">{p.lowNetCents ? dollars(p.lowNetCents) : ""}</td>
    </tr>
  );
}
