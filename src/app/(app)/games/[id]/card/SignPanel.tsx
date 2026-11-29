"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { flagCard, signCard } from "../../../gameActions";

export function SignPanel({ gameId, golferId, golferName, forSomeoneElse }: {
  gameId: string; golferId: string; golferName: string; forSomeoneElse: boolean;
}) {
  const [pending, start] = useTransition();
  const [mode, setMode] = useState<"idle" | "flag" | "confirm">("idle");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const run = (fn: () => ReturnType<typeof signCard>) =>
    start(async () => {
      setMsg(null);
      const r = await fn();
      setMsg(r.ok ? { ok: true, text: r.message ?? "Done" } : { ok: false, text: r.error });
      if (r.ok) setMode("idle");
    });

  if (msg?.ok) {
    return (
      <div className="card space-y-3 p-4">
        <p role="status" className="font-semibold text-forest-800">✓ {msg.text}</p>
        {!forSomeoneElse && msg.text.startsWith("Card signed") && (
          <Link href={`/games/${gameId}/results`} className="btn-primary w-full">See the live leaderboard</Link>
        )}
      </div>
    );
  }

  return (
    <div className="card space-y-3 p-4">
      {forSomeoneElse ? (
        mode === "confirm" ? (
          <div className="space-y-2">
            <p className="text-sm font-semibold">Sign {golferName}&apos;s card for them? The app records that you signed it.</p>
            <div className="flex gap-2">
              <button className="btn-primary min-h-11 px-4" disabled={pending} onClick={() => run(() => signCard(gameId, golferId))}>{pending ? "Signing…" : "Sign for them"}</button>
              <button className="btn-quiet min-h-11 px-4" onClick={() => setMode("idle")}>Cancel</button>
            </div>
          </div>
        ) : (
          <button className="btn-primary w-full" onClick={() => setMode("confirm")}>Sign for {golferName}</button>
        )
      ) : mode === "flag" ? (
        <div className="space-y-2">
          <label htmlFor="note" className="label">What looks wrong?</label>
          <textarea id="note" className="field min-h-24 py-2" placeholder="e.g. Hole 7 was a 5, not a 6" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          <div className="flex gap-2">
            <button className="btn-primary min-h-11 px-4" disabled={pending || !note.trim()} onClick={() => run(() => flagCard(gameId, note))}>{pending ? "Sending…" : "Send to scorekeeper"}</button>
            <button className="btn-quiet min-h-11 px-4" onClick={() => setMode("idle")}>Cancel</button>
          </div>
        </div>
      ) : (
        <>
          <p className="text-sm text-slate">Check every hole. Signing confirms these are your scores. Then the live leaderboard opens for you.</p>
          <button className="btn-primary min-h-14 w-full text-lg" disabled={pending} onClick={() => run(() => signCard(gameId, golferId))}>
            {pending ? "Signing…" : "✍ Sign my card"}
          </button>
          <button className="btn-quiet w-full" onClick={() => setMode("flag")}>Something&apos;s wrong</button>
        </>
      )}
      {msg && !msg.ok && <p role="alert" className="text-sm font-semibold text-birdie">{msg.text}</p>}
    </div>
  );
}
