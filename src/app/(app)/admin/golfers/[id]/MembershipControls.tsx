"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { removeMember, setMemberRole, setMemberStatus } from "./membershipActions";

/** Admin: make or unmake an admin, suspend (reversible) or remove (permanent; history kept) a golfer. */
export function MembershipControls({ clubId, userId, name, status, note, since, clubName, role, isGuest = false }: {
  clubId: string; userId: string; name: string; status: "active" | "suspended"; note: string | null; since: string | null; clubName: string;
  role: "admin" | "member"; isGuest?: boolean;
}) {
  const router = useRouter();
  const [asking, setAsking] = useState<"suspend" | "remove" | null>(null);
  const [roleAsk, setRoleAsk] = useState(false);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>, after?: () => void) => start(async () => {
    setMsg(null);
    const r = await fn();
    setAsking(null); setReason("");
    setMsg(r.ok ? { ok: true, text: r.message ?? "Done." } : { ok: false, text: r.error });
    if (r.ok) after?.();
  });
  return (
    <section className="card space-y-3 p-4">
      <h2 className="font-semibold text-forest-900">Membership</h2>
      {status === "suspended" ? (
        <div className="rounded-xl bg-birdie/10 p-3 text-sm">
          <p className="font-semibold text-birdie">Suspended{since ? ` since ${since}` : ""}</p>
          {note && <p className="text-charcoal">“{note}”</p>}
          <p className="mt-1 text-slate">{name} can&apos;t see {clubName} or sign up for games until you reinstate them.</p>
        </div>
      ) : (
        <p className="text-sm text-slate">{role === "admin" ? "Active admin of " + clubName + "." : "Active member."}</p>
      )}

      {!isGuest && status === "active" && (roleAsk ? (
        <div className="space-y-2 rounded-xl bg-forest-50 p-3 text-sm">
          <p className="font-semibold text-forest-900">{role === "admin"
            ? `Make ${name} a regular member? They lose the Admin menu for ${clubName}.`
            : `Make ${name} an admin of ${clubName}? They can run games, manage golfers and courses, and change club settings, just as you can.`}</p>
          <div className="flex gap-2">
            <button className="btn-primary min-h-11 px-4" disabled={pending}
              onClick={() => { setRoleAsk(false); run(() => setMemberRole(clubId, userId, role !== "admin"), () => router.refresh()); }}>
              {pending ? "Working…" : role === "admin" ? "Make a member" : "Make admin"}
            </button>
            <button className="btn-quiet min-h-11 px-4" disabled={pending} onClick={() => setRoleAsk(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <button className="btn-outline w-full" onClick={() => setRoleAsk(true)}>{role === "admin" ? "Remove admin access" : "⭐ Make admin"}</button>
      ))}

      {asking ? (
        <div className="space-y-2 rounded-xl bg-forest-50 p-3 text-sm">
          <p className="font-semibold text-forest-900">
            {asking === "suspend"
              ? `Suspend ${name}? They can't see the club or sign up until you reinstate them. They're taken out of games still open for sign-up, and their bets on unplayed games are called off.`
              : `Remove ${name} from ${clubName}? They lose access for good (you'd have to invite them again). They're taken out of open games and their bets on unplayed games are called off. Their name stays on past results. Their phone, Venmo and GHIN are deleted if they aren't in another club.`}
          </p>
          <label className="block"><span className="label">Reason (optional, only admins see it)</span>
            <input className="field" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <div className="flex gap-2">
            <button className={asking === "remove" ? "btn min-h-11 bg-birdie px-4 text-white" : "btn-primary min-h-11 px-4"} disabled={pending}
              onClick={() => run(asking === "suspend" ? () => setMemberStatus(clubId, userId, true, reason) : () => removeMember(clubId, userId, reason),
                asking === "remove" ? () => router.push("/admin") : () => router.refresh())}>
              {pending ? "Working…" : asking === "suspend" ? "Suspend" : "Remove for good"}
            </button>
            <button className="btn-quiet min-h-11 px-4" disabled={pending} onClick={() => setAsking(null)}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {status === "suspended"
            ? <button className="btn-primary" disabled={pending} onClick={() => run(() => setMemberStatus(clubId, userId, false, ""), () => router.refresh())}>{pending ? "Working…" : "Reinstate"}</button>
            : <button className="btn-outline" onClick={() => setAsking("suspend")}>Suspend</button>}
          <button className="btn-quiet border border-birdie/40 text-birdie" onClick={() => setAsking("remove")}>Remove from club</button>
        </div>
      )}
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm font-semibold ${msg.ok ? "text-forest-700" : "text-birdie"}`}>{msg.ok ? "✓ " : ""}{msg.text}</p>}
    </section>
  );
}
