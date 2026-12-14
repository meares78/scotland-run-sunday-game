/**
 * Who pays whom. Every settled bet becomes person-to-person payments: in a 1v1 the loser pays the winner; in a team
 * bet (2v2 or Vegas) amounts are per person and each player pays only their counterpart: the proposer and the
 * opponent pair up, and so do the two partners. The bet page shows the same pairs.
 */
export interface Payee { id: string; first_name: string; last_name: string; venmo_handle?: string | null }
export interface SettleBet {
  id: string;
  gameDate: string;
  isDemo?: boolean;
  proposer: Payee; opponent: Payee; proposerPartner: Payee | null; opponentPartner: Payee | null;
  result: { totalCents: number } | null;
}
export interface Payment { from: Payee; to: Payee; cents: number; betId: string; gameDate: string }

export function paymentsFor(b: SettleBet): Payment[] {
  const c = b.result?.totalCents ?? 0;
  if (!c) return [];
  const a = [b.proposer, b.proposerPartner].filter((p): p is Payee => Boolean(p));
  const o = [b.opponent, b.opponentPartner].filter((p): p is Payee => Boolean(p));
  const [win, lose] = c > 0 ? [a, o] : [o, a];
  return lose.map((p, i) => ({ from: p, to: win[i] ?? win[0], cents: Math.abs(c), betId: b.id, gameDate: b.gameDate }));
}

export interface Balance { person: Payee; cents: number; bets: number }  // cents > 0: they owe the golfer

/** One line per person the golfer won from or lost to, netted across bets. Sorted: biggest you owe first, then owed to you. */
export function balancesFor(bets: SettleBet[], golferId: string): Balance[] {
  const m = new Map<string, Balance>();
  for (const b of bets) {
    if (b.isDemo || !b.result) continue;
    const seen = new Set<string>();
    for (const p of paymentsFor(b)) {
      const other = p.to.id === golferId ? p.from : p.from.id === golferId ? p.to : null;
      if (!other) continue;
      const v = m.get(other.id) ?? { person: other, cents: 0, bets: 0 };
      v.cents += p.to.id === golferId ? p.cents : -p.cents;
      if (!seen.has(other.id)) { v.bets += 1; seen.add(other.id); }
      m.set(other.id, v);
    }
  }
  return [...m.values()].filter((v) => v.cents !== 0).sort((x, y) => (x.cents < 0) === (y.cents < 0) ? Math.abs(y.cents) - Math.abs(x.cents) : x.cents < 0 ? -1 : 1);
}
