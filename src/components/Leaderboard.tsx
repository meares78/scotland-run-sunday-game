"use client";

import Link from "next/link";
import { useState } from "react";
import type { CompetitionResult, PlayerLine } from "@/engine/competition";
import { formatHandicap } from "@/engine/handicap";
import { useUnits } from "./Units";
import { PAID_BETWEEN_GOLFERS } from "@/lib/units";
import { PaidCheckbox } from "./PaidCheckbox";
import { VenmoLink } from "./VenmoLink";

type Tab = "Main" | "Low gross" | "Skins" | "Twos" | "Money";
const toPar = (n: number) => (n === 0 ? "E" : n > 0 ? `+${n}` : `${n}`);

/** gameId: when given, each golfer's name links to their hole-by-hole scorecard. */
export function Leaderboard({ result, final, meId, tees = {}, gameId, paidOut = [], canMarkPaid = false, venmo = {} }: {
  result: CompetitionResult; final: boolean; meId: string; tees?: Record<string, string>; gameId?: string;
  /** Golfers the organizer has marked as paid out (shaded green for everyone). */
  paidOut?: string[];
  /** Organizer on a final game: show the paid-out checkboxes. */
  canMarkPaid?: boolean;
  /** Venmo handles by golfer, for paying out from the Money tab. */
  venmo?: Record<string, string>;
}) {
  const u = useUnits();
  // tabs follow the game's format and pots (results stored before formats = low net, skins and twos)
  const fmt = result.format ?? { kind: "stroke" as const };
  const pots = result.pots ?? { skins: true, twos: true, lowGross: false };
  const mainLabel = fmt.kind === "stableford" ? "Stableford" : fmt.kind === "better_ball" ? "Teams" : "Low net";
  const tabs: { key: Tab; label: string }[] = [
    { key: "Main", label: mainLabel },
    ...(pots.lowGross ? [{ key: "Low gross" as const, label: "Low gross" }] : []),
    ...(pots.skins ? [{ key: "Skins" as const, label: "Skins" }] : []),
    ...(pots.twos ? [{ key: "Twos" as const, label: "Twos" }] : []),
    { key: "Money", label: u.credits ? "Credits" : "Money" },
  ];
  const [tab, setTab] = useState<Tab>("Main");
  const name = (id: string | null) => result.players.find((p) => p.id === id)?.name ?? "—";
  const projected = final ? "" : " (if it ended now)";

  // stroke play: a golfer who picked up (X) is DNF for low net, listed after the field (Stableford: an X is just 0 points)
  const pickedUp = (p: PlayerLine) => fmt.kind === "stroke" && Boolean(p.pickedUp?.length);
  const ranked = result.players
    .filter((p) => p.status === "active" && !pickedUp(p))
    .sort((a, b) => (a.position ?? 999) - (b.position ?? 999) || (b.holesPlayed - a.holesPlayed) || a.name.localeCompare(b.name));
  const xOut = result.players.filter((p) => p.status === "active" && pickedUp(p)).sort((a, b) => a.name.localeCompare(b.name));
  const out = result.players.filter((p) => p.status !== "active");
  const r = result.reconciliation;

  return (
    <div className="space-y-3">
      {result.status === "below_minimum" && (
        <p className="rounded-xl bg-gold-100 p-3 text-sm text-forest-950">{r.pendingReasons[0]}</p>
      )}
      <div role="tablist" className="grid gap-1 rounded-xl bg-line p-1" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
        {tabs.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} data-analytics={`${final ? "game_results" : "live_leaderboard"}:tab_${t.key}`}
            className={`min-h-10 rounded-lg px-1 text-sm font-semibold ${tab === t.key ? "bg-paper text-forest-900 shadow-sm" : "text-slate"}`}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === "Main" && fmt.kind === "better_ball" && (
        <div className="card overflow-hidden">
          <p className="px-3 py-2 text-xs text-slate">
            {fmt.teamSize}-man better ball, {fmt.basis}: {fmt.ballsCount === 1 ? "the best score" : `the best ${fmt.ballsCount} scores`} on each hole count{fmt.ballsCount === 1 ? "s" : ""}.
          </p>
          <table className="w-full text-sm">
            <thead className="bg-forest-50 text-left text-xs text-slate">
              <tr><th className="py-2 pl-3 font-semibold">Pos</th><th className="font-semibold">Team</th><th className="text-right font-semibold">Thru</th><th className="text-right font-semibold">To par</th><th className="pr-3 text-right font-semibold">{u.column}</th></tr>
            </thead>
            <tbody>
              {[...(result.teams ?? [])].sort((a, b) => (a.position ?? 999) - (b.position ?? 999) || b.holesPlayed - a.holesPlayed || a.name.localeCompare(b.name)).map((t) => (
                <tr key={t.id} className={`border-t border-line ${t.memberIds.includes(meId) ? "bg-gold-100" : ""}`}>
                  <td className="py-2.5 pl-3 font-semibold">{t.position == null ? "–" : `${t.tied ? "T" : ""}${t.position}`}</td>
                  <td className="py-1.5 pr-1">
                    <span className="block font-semibold leading-tight">{t.name}</span>
                    <span className="block text-xs text-slate">{t.memberIds.map((id) => name(id)).join(", ")}</span>
                  </td>
                  <td className="text-right">{t.complete ? "F" : t.holesPlayed || "–"}</td>
                  <td className={`text-right font-bold ${t.toPar < 0 ? "text-birdie" : ""}`}>{t.holesPlayed ? toPar(t.toPar) : "–"}</td>
                  <td className="pr-3 text-right font-semibold">{t.cents ? u.short(t.cents) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {result.official && (
            <p className="border-t border-line px-3 py-2 text-xs text-slate">
              Top {result.paidPositions} team{result.paidPositions === 1 ? "" : "s"} paid{projected}: {result.positionPayoutsCents.map((c) => u.amount(c)).join(" · ")}, split evenly between teammates. Ties split the places they cover.
            </p>
          )}
        </div>
      )}

      {tab === "Low gross" && (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-forest-50 text-left text-xs text-slate">
              <tr><th className="py-2 pl-3 font-semibold">Pos</th><th className="font-semibold">Golfer</th><th className="text-right font-semibold">Thru</th><th className="text-right font-semibold">Gross</th><th className="pr-3 text-right font-semibold">{u.column}</th></tr>
            </thead>
            <tbody>
              {result.players.filter((p) => p.status === "active" && !p.pickedUp?.length).sort((a, b) => (a.lowGrossPosition ?? 999) - (b.lowGrossPosition ?? 999) || a.name.localeCompare(b.name)).map((p) => (
                <tr key={p.id} className={`border-t border-line ${p.id === meId ? "bg-gold-100" : ""}`}>
                  <td className="py-2.5 pl-3 font-semibold">{p.lowGrossPosition == null ? "–" : `${p.lowGrossTied ? "T" : ""}${p.lowGrossPosition}`}</td>
                  <td className="font-semibold">{p.name}</td>
                  <td className="text-right">{p.complete ? "F" : p.holesPlayed || "–"}</td>
                  <td className={`text-right font-bold ${p.grossToPar < 0 ? "text-birdie" : ""}`}>{p.holesPlayed ? toPar(p.grossToPar) : "–"}</td>
                  <td className="pr-3 text-right font-semibold">{p.lowGrossCents ? u.short(p.lowGrossCents) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {result.official && result.lowGross && (
            <p className="border-t border-line px-3 py-2 text-xs text-slate">
              Top {result.lowGross.paidPositions} paid{projected}: {result.lowGross.positionPayoutsCents.map((c) => u.amount(c)).join(" · ")}. Nobody is paid in both low net and low gross: they keep the bigger payout and the next golfer gets the other.
            </p>
          )}
        </div>
      )}

      {tab === "Main" && fmt.kind !== "better_ball" && (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-forest-50 text-left text-xs text-slate">
              <tr><th className="py-2 pl-3 font-semibold">Pos</th><th className="font-semibold">Golfer</th><th className="text-right font-semibold">Thru</th><th className="text-right font-semibold">{fmt.kind === "stableford" ? "Pts" : "Net"}</th><th className="text-right font-semibold">Gross</th><th className="pr-3 text-right font-semibold">{u.column}</th></tr>
            </thead>
            <tbody>
              {ranked.map((p) => <Row key={p.id} p={p} me={p.id === meId} tee={tees[p.id]} points={fmt.kind === "stableford"} href={gameId ? `/games/${gameId}/card?golfer=${p.id}&from=results` : undefined} />)}
              {xOut.map((p) => <Row key={p.id} p={p} me={p.id === meId} tee={tees[p.id]} dnf href={gameId ? `/games/${gameId}/card?golfer=${p.id}&from=results` : undefined} />)}
              {out.map((p) => (
                <tr key={p.id} className="border-t border-line text-slate">
                  <td className="py-2.5 pl-3 text-xs font-bold uppercase">{p.status}</td>
                  <td>{p.name}</td><td className="text-right">{p.holesPlayed}</td><td /><td className="text-right">{p.holesPlayed ? p.grossTotal : "–"}</td><td className="pr-3" />
                </tr>
              ))}
            </tbody>
          </table>
          {fmt.kind === "stableford" && <p className="border-t border-line px-3 py-2 text-xs text-slate">{fmt.basis === "net" ? "Net" : "Gross"} Stableford: 5 double eagle, 4 eagle, 3 birdie, 2 par, 1 bogey, 0 worse. Most points wins.</p>}
          {gameId && <p className="border-t border-line px-3 py-2 text-xs text-slate">Tap a name to see that golfer&apos;s scorecard.</p>}
          {result.official && (
            <p className="border-t border-line px-3 py-2 text-xs text-slate">
              Top {result.paidPositions} paid{projected}: {result.positionPayoutsCents.map((c) => u.amount(c)).join(" · ")}. Ties split the places they cover.
            </p>
          )}
        </div>
      )}

      {tab === "Skins" && (
        <div className="card divide-y divide-line">
          <p className="px-4 py-2 text-xs text-slate">Gross skins: the lowest score on a hole wins it outright; a tie means no skin.{final ? "" : " Values change as more skins are won."}</p>
          {result.skins.filter((s) => s.status !== "no_scores").length === 0 && <p className="p-4 text-slate">No scores yet.</p>}
          {result.skins.filter((s) => s.status !== "no_scores").map((s) => (
            <div key={s.hole} className="flex min-h-12 items-start justify-between gap-2 px-4 py-3 text-sm">
              <span className="w-14 shrink-0 font-semibold text-slate">Hole {s.hole}</span>
              <span className="min-w-0 flex-1">
                {s.status === "won" ? <><b>{name(s.winnerId)}</b> · {s.winningGross}</> : s.status === "tied" ? `Tied at ${s.lowScore}${s.lowIds ? ` · ${s.lowIds.length} golfers` : ""}` : "No qualifying score"}
                {!s.confirmed && <span className="ml-1 text-xs text-slate">({s.scoresIn}/{s.scoresExpected} in)</span>}
                {s.status === "tied" && s.lowIds && (
                  <span className="mt-0.5 block text-xs leading-snug text-slate">{s.lowIds.map((id) => name(id)).sort((a, b) => a.localeCompare(b)).join(", ")}</span>
                )}
              </span>
              <span className="font-semibold">{s.status === "won" && s.valueCents ? u.amount(s.valueCents) : ""}</span>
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
              <span className="font-semibold">{t.valueCents ? u.amount(t.valueCents) : ""}</span>
            </div>
          ))}
        </div>
      )}

      {tab === "Money" && (
        <div className="space-y-3">
          <div className="card divide-y divide-line">
            {[...result.players].sort((a, b) => b.totalWinningsCents - a.totalWinningsCents || a.name.localeCompare(b.name)).map((p) => {
              const paid = !u.credits && final && p.totalWinningsCents > 0 && paidOut.includes(p.id);
              return (
                <div key={p.id} className={`flex min-h-12 items-center justify-between gap-2 px-4 text-sm ${paid ? "bg-forest-100" : p.id === meId ? "bg-gold-100" : ""}`}>
                  <span className="min-w-0">
                    <span className={`block truncate font-semibold ${paid ? "text-forest-800" : ""}`}>{p.name}</span>
                    {paid && <span className="block text-xs font-semibold text-forest-700">✓ Paid out</span>}
                    {final && !u.credits && p.totalWinningsCents > 0 && p.id !== meId && venmo[p.id] && <span className="mt-1 block"><VenmoLink handle={venmo[p.id]} compact /></span>}
                  </span>
                  <span className="flex items-center gap-1 text-right">
                    <span className="py-1.5">
                      <b className="block">{u.amount(p.totalWinningsCents)}</b>
                      <span className={`block whitespace-nowrap text-xs ${p.netResultCents > 0 ? "text-forest-700" : "text-slate"}`}>
                        {u.credits ? `${p.netResultCents > 0 ? "+" : p.netResultCents < 0 ? "−" : ""}${u.short(Math.abs(p.netResultCents))}` : u.signed(p.netResultCents)} after {u.credits ? u.short(p.entryFeeCents) : u.amount(p.entryFeeCents)} entry
                      </span>
                    </span>
                    {canMarkPaid && !u.credits && gameId && p.totalWinningsCents > 0 && (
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
            return !u.credits && winners.length > 0 && (canMarkPaid || done > 0) ? (
              <p className="px-1 text-xs text-slate">
                <span className="mr-1 inline-block h-3 w-3 rounded-sm bg-forest-100 align-middle" /> Paid out {done} of {winners.length}
                {canMarkPaid ? ". Tick the box once you've paid someone. Everyone sees the green; only you see the boxes." : ""}
              </p>
            ) : null;
          })()}
          <div className="card space-y-1 p-4 text-sm">
            <p className="font-semibold text-forest-900">The pot{projected}</p>
            <p>{r.fieldSize} golfers × {u.amount(result.players[0]?.entryFeeCents ?? 0)} = <b>{u.amount(r.entryFeesCents)}</b></p>
            {result.official && <p className="text-slate">{[
              `${mainLabel} ${u.amount(r.lowNetPoolCents)}`,
              pots.lowGross ? `Low gross ${u.amount(r.lowGrossPoolCents ?? 0)}` : "",
              pots.skins ? `Skins ${u.amount(r.skinsPoolCents)}` : "",
              pots.twos ? `Twos ${u.amount(r.twosPoolCents)}` : "",
            ].filter(Boolean).join(" · ")}</p>}
            {r.rollovers.map((x) => <p key={x} className="text-slate">{x}</p>)}
            {r.pendingCents > 0 && result.official && <p className="text-slate">Held for the organizer: {u.amount(r.pendingCents)}</p>}
            {final && <p className="text-xs text-slate">{r.balanced ? "✓ Payouts add up to the entry fees." : "⚠ Payouts don't add up. Tell the organizer."}</p>}
            <p className="text-xs text-slate">{u.credits ? "Play credits: nothing to pay." : PAID_BETWEEN_GOLFERS}</p>
          </div>
        </div>
      )}
    </div>
  );
}

function Row({ p, me, tee, href, points, dnf = false }: { p: PlayerLine; me: boolean; tee?: string; href?: string; points?: boolean; dnf?: boolean }) {
  const u = useUnits();
  return (
    <tr className={`border-t border-line ${me ? "bg-gold-100" : ""}`}>
      <td className="py-2.5 pl-3 font-semibold">{dnf ? <span className="text-xs font-bold text-slate" title={`Picked up on ${p.pickedUp!.join(", ")}`}>DNF</span> : p.position == null ? "–" : `${p.tied ? "T" : ""}${p.position}`}</td>
      <td className="py-1.5 pr-1">
        {href && p.holesPlayed ? (
          <Link href={href} className="block font-semibold leading-tight text-forest-900 underline decoration-line decoration-2 underline-offset-2">{p.name}</Link>
        ) : (
          <span className="block font-semibold leading-tight">{p.name}</span>
        )}
        <span className="block text-xs text-slate">{tee ? `${tee} · ` : ""}{formatHandicap(p.playingHandicap)}{dnf ? ` · X on ${p.pickedUp!.length === 1 ? "hole" : "holes"} ${p.pickedUp!.join(", ")}` : ""}</span>
      </td>
      <td className="text-right">{p.complete ? "F" : p.holesPlayed || "–"}</td>
      {points
        ? <td className="text-right font-bold">{p.holesPlayed ? p.points ?? 0 : "–"}</td>
        : <td className={`text-right font-bold ${dnf ? "text-slate" : p.netToPar < 0 ? "text-birdie" : ""}`}>{dnf ? "X" : p.holesPlayed ? toPar(p.netToPar) : "–"}</td>}
      <td className="text-right">{dnf ? "–" : p.holesPlayed ? p.grossTotal : "–"}</td>
      <td className="pr-3 text-right font-semibold">{p.lowNetCents ? u.short(p.lowNetCents) : ""}</td>
    </tr>
  );
}
