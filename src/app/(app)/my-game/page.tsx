import Link from "next/link";
import { getMyHistory } from "@/lib/gameDay";
import { formatGameDate, money } from "@/lib/format";
import { dollars } from "@/engine/money";

export const metadata = { title: "My Game" };

const toPar = (n: number) => (n === 0 ? "E" : n > 0 ? `+${n}` : `${n}`);

export default async function MyGamePage() {
  const history = await getMyHistory();
  const played = history.filter((h) => h.me);
  const winnings = played.reduce((a, h) => a + h.me!.totalWinningsCents, 0);
  const net = played.reduce((a, h) => a + h.me!.netResultCents, 0);
  const skins = played.reduce((a, h) => a + h.me!.skinHoles.length, 0);
  const twos = played.reduce((a, h) => a + h.me!.twoHoles.length, 0);

  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl text-forest-900">My Game</h1>
      {played.length === 0 ? (
        <p className="card p-5 text-slate">Your rounds, winnings, skins and twos appear here after each Sunday&apos;s results are made official. Test games don&apos;t count.</p>
      ) : (
        <>
          <section className="grid grid-cols-2 gap-3">
            <Stat label="Rounds" value={String(played.length)} />
            <Stat label="Winnings" value={dollars(winnings)} />
            <Stat label="Net after entry fees" value={money(net)} />
            <Stat label="Skins · Twos" value={`${skins} · ${twos}`} />
          </section>
          <ul className="space-y-2">
            {played.map((h) => (
              <li key={h.gameId}>
                <Link href={`/games/${h.gameId}/results`} className="card flex items-center justify-between gap-3 p-4">
                  <span>
                    <span className="block font-semibold">{formatGameDate(h.game_date)}</span>
                    <span className="text-sm text-slate">
                      {h.me!.status !== "active" ? h.me!.status.toUpperCase() : `${h.me!.position ? `${h.me!.tied ? "T" : ""}${h.me!.position} · ` : ""}${h.me!.grossTotal} gross · net ${toPar(h.me!.netToPar)}`}
                    </span>
                  </span>
                  <span className="text-right">
                    <span className="block font-bold">{dollars(h.me!.totalWinningsCents)}</span>
                    <span className="text-xs text-slate">{money(h.me!.netResultCents)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card p-4">
      <p className="eyebrow">{label}</p>
      <p className="mt-1 font-display text-2xl text-forest-900">{value}</p>
    </div>
  );
}
