export const metadata = { title: "My Game" };

export default function Page() {
  return (
    <div className="space-y-3">
      <h1 className="font-display text-2xl text-forest-900">My Game</h1>
      <p className="card p-5 text-slate">Your rounds, scoring stats and winnings will appear here once games are finalized.</p>
    </div>
  );
}
