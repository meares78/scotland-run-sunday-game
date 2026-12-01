import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getViewer } from "@/lib/data";
import { fullName } from "@/lib/format";
import { GolferBets } from "@/components/GolferBets";

export const metadata = { title: "Bets" };

export default async function GolferBetsPage({ params }: { params: Promise<{ golferId: string }> }) {
  const { golferId } = await params;
  const { supabase, userId } = await getViewer();
  if (golferId === userId) redirect("/my-game#bets");   // your own bets live in My Game
  const { data: golfer } = await supabase.from("profiles").select("id, first_name, last_name, email").eq("id", golferId).maybeSingle();
  if (!golfer) notFound();
  return (
    <div className="space-y-5">
      <Link href="/bets" className="text-sm font-semibold text-forest-700">← All bets</Link>
      <header>
        <p className="eyebrow">Bets</p>
        <h1 className="font-display text-3xl text-forest-900">{fullName(golfer)}</h1>
      </header>
      <GolferBets golferId={golferId} me={false} />
    </div>
  );
}
