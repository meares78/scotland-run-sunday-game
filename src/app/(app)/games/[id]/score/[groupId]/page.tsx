import Link from "next/link";
import { notFound } from "next/navigation";
import { getGameDay } from "@/lib/gameDay";
import { isSigned, nameOf, phase, playingOrder, strokeIndexesFor } from "@/lib/gameModel";
import { formatGameDate } from "@/lib/format";
import { AutoRefresh } from "@/components/AutoRefresh";
import { ScoreEntry, type ScorePlayer } from "./ScoreEntry";
import { GroupCard } from "./GroupCard";

export const metadata = { title: "Scorecard" };

export default async function ScorePage({ params }: { params: Promise<{ id: string; groupId: string }> }) {
  const { id, groupId } = await params;
  const day = await getGameDay(id);
  if (!day) notFound();
  const group = day.groups.find((g) => g.id === groupId);
  if (!group || !group.published) notFound();
  if (!day.canSeeAll && !group.members.includes(day.userId)) {
    return (
      <div className="space-y-3">
        <Link href="/live" className="text-sm font-semibold text-forest-700">← Live</Link>
        <p className="card p-5 text-slate">Other groups&apos; scores open up once you&apos;ve signed your own card.</p>
      </div>
    );
  }

  const players: ScorePlayer[] = group.members.flatMap((u) => {
    const f = day.field.find((x) => x.golfer.id === u);
    const card = day.cards[u];
    const snap = day.snapshots[u];
    if (!f || !card || !snap) return [];
    return [{
      id: u, name: nameOf(f.golfer), ph: snap.playing_handicap, strokes: snap.strokes, cardId: card.id, status: f.status, scores: card.scores,
      tee: day.tees.find((t) => t.id === snap.tee_set_id)?.label ?? "", si: strokeIndexesFor(day.tees.find((t) => t.id === snap.tee_set_id), day.holes), cardStatus: card.status, signed: isSigned(card), disputeNote: card.disputeNote,
    }];
  });
  const submitted = players.length > 0 && players.every((p) => p.cardStatus === "submitted");
  const isKeeper = group.scorekeeperId === day.userId;
  const p = phase(day);
  const canEdit = p !== "final" && (day.canManage || (isKeeper && !submitted));
  const keeper = day.field.find((f) => f.golfer.id === group.scorekeeperId)?.golfer;

  return (
    <div className="space-y-3">
      <Link href={day.canManage ? `/games/${id}/manage` : "/live"} className="text-sm font-semibold text-forest-700">← {day.canManage ? "Organizer tools" : "Live"}</Link>
      <header className="flex items-end justify-between gap-2">
        <div>
          <p className="eyebrow">{formatGameDate(day.game.game_date)}{day.game.is_demo ? " · Test game" : ""}</p>
          <h1 className="font-display text-2xl text-forest-900">{group.name} scorecard</h1>
        </div>
        <Link href={`/games/${id}/results`} className="text-sm font-semibold text-forest-700">Leaderboard →</Link>
      </header>
      {!canEdit && (
        <p className="rounded-xl bg-forest-50 p-3 text-sm text-forest-900">
          {p === "final" ? "This game is final." : submitted ? "These cards are submitted." : `${keeper ? nameOf(keeper) : "The scorekeeper"} is keeping score for this group. You're watching live.`}
        </p>
      )}
      {day.canManage && !isKeeper && p !== "final" && (
        <p className="rounded-xl bg-gold-100 p-3 text-sm text-forest-950">You&apos;re the organizer, so you can fix any score here.</p>
      )}
      {!canEdit && p !== "final" && <AutoRefresh seconds={20} />}
      {!canEdit && <GroupCard holes={day.holes} players={players} />}
      <ScoreEntry gameId={id} groupId={groupId} holes={day.holes} order={playingOrder(group.start_hole)} players={players} canEdit={canEdit} submitted={submitted} isOrganizer={day.canManage} />
      {canEdit && <GroupCard holes={day.holes} players={players} open={false} />}
    </div>
  );
}
