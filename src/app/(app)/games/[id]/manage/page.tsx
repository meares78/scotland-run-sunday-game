import Link from "next/link";
import { notFound } from "next/navigation";
import { getAllGolfers, getGameDay } from "@/lib/gameDay";
import { defaultTeeFor, holesCompleted, isSigned, nameOf, phase, teesByGolfer } from "@/lib/gameModel";
import { formatEastern, formatGameDate } from "@/lib/format";
import { formatHandicap } from "@/engine/handicap";
import { ActionButton } from "@/components/ActionButton";
import { FormatPicker } from "@/components/FormatPicker";
import { HoleSetupPicker } from "@/components/HoleSetupPicker";
import { formatOptions, usualFormat } from "@/lib/formats";
import { gameTitle, getViewer } from "@/lib/data";
import { formatSummary } from "@/lib/gameModel";
import { AddGolfer, GroupsEditor, HandicapTable, StatusSelect, type GroupEdit, type HcpRow } from "./SetupForms";
import {
  addGroup, closeSignups, finalizeGame, makeGroups, publishGroups, reopenGroupCards, reopenSignups, resetTestGame, unpublishGroups,
} from "../../../gameActions";

export const metadata = { title: "Organizer" };

const STEPS = ["Sign-ups", "Handicaps & groups", "Scoring & signing", "Final results"] as const;

export default async function ManagePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [day, { club }] = await Promise.all([getGameDay(id), getViewer()]);
  if (!day) notFound();
  if (!day.canManage) {
    return (
      <div className="space-y-3">
        <Link href={`/games/${id}`} className="text-sm font-semibold text-forest-700">← Back</Link>
        <p className="card p-5 text-slate">Only this game&apos;s organizer can open the organizer tools.</p>
      </div>
    );
  }
  if (day.game.format !== "sunday_game") {
    return (
      <div className="space-y-4">
        <Link href={`/games/${id}`} className="text-sm font-semibold text-forest-700">← Who&apos;s playing</Link>
        <section className="card space-y-3 p-5">
          <p className="eyebrow">Organizer tools{day.game.label ? ` · ${gameTitle(day.game)}` : ""}</p>
          <h1 className="font-display text-2xl text-forest-900">{gameTitle(day.game)} · {formatGameDate(day.game.game_date)}</h1>
          <p className="text-sm text-slate">This week is {day.game.seriesShort}&apos;s own game, not scored in the app. To run it with sign-ups, groups, scoring and payouts, pick one of the club&apos;s formats.</p>
          <FormatPicker gameId={id} options={formatOptions(club)} current={null} usual={usualFormat(club, day.game.dayOfWeek)} chosen={day.game.formatChosen} short={day.game.seriesShort} />
        </section>
      </div>
    );
  }
  const p = phase(day);
  const step = p === "signups" ? 0 : p === "setup" ? 1 : p === "final" ? 3 : 2;
  const active = day.field.filter((f) => f.status === "active");
  const fallbackTee = day.tees.find((t) => t.label === "White")?.id ?? day.tees[0]?.id ?? "";
  const teeOf = teesByGolfer(day);
  const unsigned = active.filter((f) => !isSigned(day.cards[f.golfer.id]));

  return (
    <div className="space-y-4">
      <Link href={`/games/${id}`} className="text-sm font-semibold text-forest-700">← Who&apos;s playing</Link>
      <header>
        <p className="eyebrow">Organizer tools{day.game.label ? ` · ${gameTitle(day.game)}` : ""}</p>
        <h1 className="font-display text-3xl text-forest-900">{formatGameDate(day.game.game_date, "long")}</h1>
        <p className="mt-1 text-sm"><span className="pill mr-2 bg-forest-100 text-forest-800">{day.game.formatName}</span><span className="text-slate">{formatSummary(day.rules)}</span></p>
        {day.game.is_demo && <span className="pill mt-1 bg-gold-100 text-forest-950">🧪 Test game · doesn&apos;t count</span>}
      </header>

      {day.game.holeOptions.length > 0 && p !== "final" && p !== "cancelled" && (
        <section className="card space-y-2 p-5">
          <h2 className="font-display text-xl text-forest-900">Course setup</h2>
          <p className="text-sm text-slate">How the course is set up today. Stroke holes follow it, including handicaps you&apos;ve already set.</p>
          <HoleSetupPicker gameId={id} options={day.game.holeOptions} picks={day.game.holeChoices} locked={false} />
        </section>
      )}

      <ol className="grid grid-cols-4 gap-1 text-center text-[11px] font-semibold">
        {STEPS.map((s, i) => (
          <li key={s} className={`rounded-lg px-1 py-2 ${i === step ? "bg-forest-800 text-white" : i < step ? "bg-forest-100 text-forest-800" : "bg-line text-slate"}`}>
            {i < step ? "✓ " : ""}{s}
          </li>
        ))}
      </ol>

      {p === "signups" && (
        <section className="card space-y-3 p-5">
          <h2 className="font-display text-xl text-forest-900">1. Close sign-ups</h2>
          <p className="text-sm text-slate">
            {day.registered.length} signed up · minimum {day.rules.minPlayers} for an official game.
            {!day.game.is_demo && ` Sign-ups close on their own at ${formatEastern(day.game.registration_closes_at, true)}, but nothing else happens until you lock the field here.`}
          </p>
          <p className="text-sm text-slate">
            {day.registered.filter((g) => !g.ownGroup).length} need a group · {day.registered.filter((g) => g.ownGroup).length} have their own
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {day.registered.map((g) => (
              <li key={g.id} className={`pill ${g.ownGroup ? "bg-gold-100 text-forest-950" : "bg-forest-50 text-forest-900"}`} title={g.groupNote ?? undefined}>
                {nameOf(g)}{g.ownGroup ? ` · own group${g.groupNote ? `: ${g.groupNote}` : ""}` : ""}
              </li>
            ))}
          </ul>
          <ActionButton action={closeSignups.bind(null, id)} label="Close sign-ups and lock the field"
            confirm={`Lock the field at ${day.registered.length} golfers? Golfers won't be able to sign up or withdraw themselves after this.`}
            confirmLabel="Lock the field" pendingLabel="Locking…" />
        </section>
      )}

      {p === "setup" && (
        <SetupSection id={id} day={day} fallbackTee={fallbackTee} />
      )}

      {(p === "playing" || p === "signing" || p === "review") && (
        <>
          <section className="card space-y-3 p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl text-forest-900">3. Scoring</h2>
              <Link href={`/games/${id}/results`} className="text-sm font-semibold text-forest-700">Leaderboard →</Link>
            </div>
            <ul className="space-y-3">
              {day.groups.map((g) => {
                const cards = g.members.map((u) => day.cards[u]);
                const thru = Math.min(...cards.map(holesCompleted));
                const submitted = cards.every((c) => c?.status === "submitted");
                const keeper = day.field.find((f) => f.golfer.id === g.scorekeeperId)?.golfer;
                return (
                  <li key={g.id} className="rounded-xl border border-line p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{g.name}{g.tee_time ? ` · ${g.tee_time.slice(0, 5)}` : ""}</span>
                      <span className={`pill ${submitted ? "bg-forest-100 text-forest-800" : "bg-line text-slate"}`}>
                        {submitted ? "✓ Submitted" : thru === 0 ? "Not started" : `Thru ${thru}`}
                      </span>
                    </div>
                    <p className="text-xs text-slate">Scorekeeper: {keeper ? nameOf(keeper) : "none"}</p>
                    <ul className="mt-2 divide-y divide-line">
                      {g.members.map((u) => {
                        const f = day.field.find((x) => x.golfer.id === u)!;
                        const card = day.cards[u];
                        const signedNow = isSigned(card);
                        return (
                          <li key={u} className="py-2 text-sm">
                            <div className="flex min-h-11 items-center justify-between gap-2">
                              <span className="min-w-0">
                                <span className="font-semibold">{nameOf(f.golfer)}</span>
                                <span className="block text-xs text-slate">{teeOf[u] ?? ""} · {holesCompleted(card)}/18 · {signedNow ? <b className="text-forest-700">✓ signed</b> : card?.status === "submitted" ? "waiting to sign" : card?.disputeNote ? <b className="text-birdie">flagged</b> : "scoring"}</span>
                              </span>
                              <StatusSelect gameId={id} userId={u} status={f.status}
                                choices={[{ value: "active", label: "Playing" }, { value: "dnf", label: "DNF" }, { value: "dq", label: "DQ" }]} />
                            </div>
                            {card?.disputeNote && card.status === "in_progress" && (
                              <p className="mt-1 rounded-lg bg-birdie/10 p-2 text-xs">“{card.disputeNote}”</p>
                            )}
                            {card?.status === "submitted" && !signedNow && f.status === "active" && (
                              <Link href={`/games/${id}/card?golfer=${u}`} className="mt-1 inline-block text-xs font-semibold text-forest-700 underline">Check card &amp; sign for them →</Link>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Link href={`/games/${id}/score/${g.id}`} className="btn-outline min-h-11 px-4 text-sm">{submitted ? "View card" : "Enter / fix scores"}</Link>
                      {submitted && <ActionButton action={reopenGroupCards.bind(null, id, g.id)} label="Reopen for changes" className="btn-quiet min-h-11 px-4 text-sm" />}
                    </div>
                  </li>
                );
              })}
            </ul>
            {p === "playing" && !Object.values(day.cards).some((c) => c.scores.some(Boolean)) && (
              <ActionButton action={unpublishGroups.bind(null, id)} label="Take groups back to edit" className="btn-quiet w-full text-sm" />
            )}
          </section>

          <section className="card space-y-3 p-5">
            <h2 className="font-display text-xl text-forest-900">4. Final results</h2>
            {p === "review" ? (
              <>
                <p className="text-sm text-slate">Every card is in and signed. Check the <Link className="font-semibold text-forest-700 underline" href={`/games/${id}/results`}>leaderboard</Link>, then make it official. After this, scores and payouts are locked.</p>
                <ActionButton action={finalizeGame.bind(null, id)} label="Make results official" pendingLabel="Finalizing…"
                  confirm="Lock scores and payouts for this game? This can't be undone." confirmLabel="Make it official" />
              </>
            ) : p === "signing" ? (
              <p className="text-sm text-slate">
                All cards are submitted. Waiting for {unsigned.length} golfer{unsigned.length === 1 ? "" : "s"} to sign: <b>{unsigned.map((f) => f.golfer.first_name).join(", ")}</b>.
                You can check and sign for anyone above.
              </p>
            ) : (
              <p className="text-sm text-slate">Available once every group&apos;s cards are submitted and every golfer has signed ({day.groups.filter((g) => g.members.every((u) => day.cards[u]?.status === "submitted")).length} of {day.groups.length} groups submitted).</p>
            )}
          </section>
        </>
      )}

      {p === "final" && (
        <section className="card space-y-3 p-5">
          <h2 className="font-display text-xl text-forest-900">Results are official</h2>
          <p className="text-sm text-slate">Scores and payouts are locked.</p>
          <Link href={`/games/${id}/results`} className="btn-primary w-full">See final results</Link>
        </section>
      )}

      {day.game.is_demo && day.isAdmin && (
        <section className="card space-y-2 border-dashed p-5">
          <h2 className="font-semibold text-forest-900">Start the test over</h2>
          <p className="text-sm text-slate">Deletes this test game and everything in it, then makes a fresh one with the next real Sunday&apos;s sign-ups. Real games aren&apos;t touched.</p>
          <ActionButton action={resetTestGame} label="Reset test game" className="btn-outline w-full"
            confirm="Delete this test game and start a fresh one?" confirmLabel="Reset" pendingLabel="Resetting…" />
        </section>
      )}
      {active.length === 0 && p !== "signups" && <p className="text-sm text-slate">No one is in the field.</p>}
    </div>
  );
}

async function SetupSection({ id, day, fallbackTee }: { id: string; day: NonNullable<Awaited<ReturnType<typeof getGameDay>>>; fallbackTee: string }) {
  const everyone = await getAllGolfers();
  const inField = new Set(day.field.map((f) => f.golfer.id));
  const active = day.field.filter((f) => f.status === "active");
  const withdrawn = day.field.filter((f) => f.status === "withdrawn");
  const hcpRows: HcpRow[] = active.map(({ golfer }) => {
    const s = day.snapshots[golfer.id];
    return {
      id: golfer.id,
      name: nameOf(golfer),
      index: s ? formatHandicap(s.handicap_index, 1) : golfer.handicap_index == null ? "" : formatHandicap(golfer.handicap_index, 1),
      teeId: s?.tee_set_id ?? defaultTeeFor(golfer, day.tees, fallbackTee),
      saved: s ? { index: formatHandicap(s.handicap_index, 1), teeId: s.tee_set_id } : null,
    };
  });
  const allSaved = active.every((f) => day.snapshots[f.golfer.id]);
  const grouped = new Set(day.groups.flatMap((g) => g.members));
  const groupEdits: GroupEdit[] = day.groups.map((g) => ({
    id: g.id, name: g.name, teeTime: g.tee_time?.slice(0, 5) ?? "", startHole: g.start_hole, keeperId: g.scorekeeperId,
    members: g.members.map((u) => {
      const f = day.field.find((x) => x.golfer.id === u)!;
      return { id: u, name: nameOf(f.golfer), ph: day.snapshots[u]?.playing_handicap ?? null, ownGroup: f.ownGroup, team: g.teams[u] ?? null, guest: Boolean(f.golfer.is_guest) };
    }),
  }));
  const ungrouped = active.filter((f) => !grouped.has(f.golfer.id))
    .sort((a, b) => Number(b.ownGroup) - Number(a.ownGroup))
    .map((f) => ({ id: f.golfer.id, name: nameOf(f.golfer), ownGroup: f.ownGroup, note: f.groupNote }));
  const ownCount = active.filter((f) => f.ownGroup).length;
  const isOwn = (u: string) => day.field.find((f) => f.golfer.id === u)?.ownGroup ?? false;
  /** Random groups have been dealt: a group made only of golfers who asked to be grouped. */
  const dealt = day.groups.some((g) => g.members.length > 0 && !g.members.some(isOwn));
  const needCount = active.length - ownCount;
  const bb = day.rules.format?.kind === "better_ball" ? day.rules.format : null;

  return (
    <>
      <section className="card space-y-3 p-5">
        <h2 className="font-display text-xl text-forest-900">2a. The field ({active.length})</h2>
        <ul className="divide-y divide-line">
          {[...active, ...withdrawn].map((f) => (
            <li key={f.golfer.id} className="flex min-h-12 items-center justify-between gap-2">
              <span className="min-w-0">
                <span className={`block ${f.status === "withdrawn" ? "text-slate line-through" : "font-semibold"}`}>{nameOf(f.golfer)}</span>
                {f.ownGroup && <span className="block text-xs text-slate">Own group{f.groupNote ? `: ${f.groupNote}` : ""}</span>}
              </span>
              <StatusSelect gameId={id} userId={f.golfer.id} status={f.status}
                choices={[{ value: "active", label: "Playing" }, { value: "withdrawn", label: "Withdrawn" }]} />
            </li>
          ))}
        </ul>
        <AddGolfer gameId={id} options={everyone.filter((g) => !inField.has(g.id)).map((g) => ({ id: g.id, name: nameOf(g) }))} />
        {active.length < day.rules.minPlayers && (
          <p className="rounded-xl bg-gold-100 p-3 text-sm text-forest-950">
            {active.length} golfers is below the minimum of {day.rules.minPlayers}: you can still play, but there are no official payouts.
          </p>
        )}
        <ActionButton action={reopenSignups.bind(null, id)} label="Reopen sign-ups" className="btn-quiet w-full text-sm"
          confirm="Reopen sign-ups? Handicaps and groups you've set up here will be cleared." confirmLabel="Reopen" />
      </section>

      <section className="card space-y-3 p-5">
        <h2 className="font-display text-xl text-forest-900">2b. Handicaps for today</h2>
        <p className="text-sm text-slate">Check each golfer&apos;s Handicap Index and tee. These are frozen for this game, so later changes to profiles won&apos;t affect it.</p>
        <HandicapTable key={active.map((f) => f.golfer.id).join()} gameId={id} rows={hcpRows} tees={day.tees} holes={day.holes} allowancePct={day.rules.allowancePct ?? 100} />
      </section>

      <section className="card space-y-3 p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-xl text-forest-900">2c. Groups</h2>
          {day.groups.length > 0 && <ActionButton action={addGroup.bind(null, id)} label="+ Group" className="btn-quiet min-h-10 px-3 text-sm" />}
        </div>
        <p className="text-sm text-slate">
          {needCount} need a group · {ownCount} have their own.
          {ownCount > 0 && " Link up own groups with “Put in… → + New group”, then make random groups for everyone else."}
          {" "}Every group needs at least {day.rules.minGolfersPerGroup ?? 2} golfers from the game.
          {bb?.teamSize === 4 && ` 4-man better ball: each group is a team (${bb.ballsCount} ball${bb.ballsCount === 1 ? "" : "s"} count per hole).`}
          {bb?.teamSize === 2 && " 2-man better ball: put each golfer in Team A or Team B within their group (a threesome can have a team of 3)."}
        </p>
        {(day.groups.length > 0 || ungrouped.length > 0) && (
          <GroupsEditor gameId={id} groups={groupEdits} ungrouped={ungrouped} pairs={bb?.teamSize === 2} />
        )}
        <ActionButton action={makeGroups.bind(null, id)}
          label={dealt ? "Shuffle random groups" : "Make random groups for golfers who need one"}
          className={dealt ? "btn-quiet w-full text-sm" : "btn-outline w-full"}
          confirm={dealt ? "Re-deal the golfers who needed a group? Own groups stay as they are." : undefined} confirmLabel="Shuffle" />
      </section>

      <section className="card space-y-3 p-5">
        <h2 className="font-display text-xl text-forest-900">2d. Publish</h2>
        <p className="text-sm text-slate">
          {allSaved ? "✓ Handicaps saved." : "Save handicaps first."} {day.groups.length && ungrouped.length === 0 ? "✓ Everyone has a group." : "Put everyone in a group."}
          {" "}{groupEdits.some((g) => g.members.length === 1) ? "A group has only 1 golfer from the game." : ""}
          {" "}Publishing shows the groups to everyone and lets scorekeepers start.
        </p>
        <ActionButton action={publishGroups.bind(null, id)} label="Publish groups" pendingLabel="Publishing…" />
      </section>
    </>
  );
}
