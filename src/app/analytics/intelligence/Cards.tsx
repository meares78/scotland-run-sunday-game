"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { decide, markReleased, releaseDecide } from "./actions";

export interface Rec {
  id: string; code: string | null; version: number; title: string; status: string; source: string; created_at: string; area: string | null; category: string | null;
  problem: string | null; hypothesis: string | null; proposed_change: string | null; expected_benefit: string | null; evidence: unknown;
  success_metric: string | null; guardrail_metrics: string[]; baseline: { value?: number | null; unit?: string; sample?: number } | null; target: string | null;
  observation_period: string | null; affected_users: number | null; sample_size: number | null; complexity: string | null; risk: string | null; confidence: string | null;
  priority_score: number | null; priority_reasoning: string | null; acceptance_criteria: string[]; unintended: string | null; link: string | null;
  measurement_period: string | null; sensitive_areas: string[]; scope_hash: string; decision_reason: string | null; review_date: string | null; owner_instructions: string | null;
  notes: { author: string; kind: string; body: string; at: string }[]; history: { at: string; actor: string; status: string; note: string | null }[];
  evaluations: { checkpoint_days: number; due_on: string; verdict: string | null; outcome: string | null; result: { change_pct?: number; baseline?: { value: number }; after?: { value: number }; note?: string } | null }[];
}
export interface Task {
  id: string; recommendation_id: string; status: string; scope: { code: string; title: string; problem: string; proposed_change: string; acceptance_criteria: string[] };
  branch: string | null; compare_url: string | null; preview_url: string | null; commit_sha: string | null; summary: string | null; test_results: unknown; screenshots: unknown;
  limitations: string | null; rollback: string | null; measurement_plan: string | null; touches_sensitive: string[]; has_migration: boolean; release_approved_sha: string | null; created_at: string;
}

const SENS: Record<string, string> = { scoring: "score calculations", handicaps: "handicaps", payouts: "payouts", money: "money or bets", auth: "sign-in", migrations: "database changes", destructive: "deleting data" };
const VERDICT: Record<string, string> = { successful: "Successful", promising: "Promising", inconclusive: "Inconclusive", unsuccessful: "Unsuccessful",
  potential_regression: "Potential regression", additional_data: "More data needed" };

function useAct() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const router = useRouter();
  const run = (f: () => Promise<{ ok: boolean; error?: string }>) => start(async () => { const r = await f(); setMsg(r.ok ? null : r.error ?? "Something went wrong"); if (r.ok) router.refresh(); });
  return { pending, msg, run };
}

export function RecCard({ r, decidable }: { r: Rec; decidable: boolean }) {
  const [mode, setMode] = useState<null | "reject" | "modify" | "defer" | "ask">(null);
  const [text, setText] = useState("");
  const [date, setDate] = useState("");
  const { pending, msg, run } = useAct();
  return (
    <article className="rounded-xl border border-line bg-paper p-4">
      <p className="text-xs text-slate">{r.code}{r.version > 1 ? ` (revised)` : ""} · {r.area ?? "General"} · {(r.category ?? "").replaceAll("_", " ")} · {r.source === "agent" ? "written by the analysis agent" : r.source === "rules" ? "from the weekly rules" : "yours"}</p>
      <h3 className="mt-1 font-semibold text-forest-900">{r.title}</h3>
      {r.problem && <p className="mt-1 text-sm">{r.problem}</p>}
      {r.proposed_change && <p className="mt-2 text-sm"><b>Proposed:</b> {r.proposed_change}</p>}
      {r.owner_instructions && <p className="mt-1 text-sm text-slate"><b>Your change request:</b> {r.owner_instructions}</p>}
      <div className="mt-2 flex flex-wrap gap-2 text-xs">
        <span className="rounded-full bg-forest-50 px-2 py-0.5">Priority {r.priority_score ?? "–"}</span>
        <span className="rounded-full bg-forest-50 px-2 py-0.5">{r.confidence ?? "low"} confidence</span>
        <span className="rounded-full bg-forest-50 px-2 py-0.5">{r.complexity ?? "?"} effort</span>
        <span className="rounded-full bg-forest-50 px-2 py-0.5">{r.risk ?? "?"} risk</span>
        {r.sensitive_areas.map((s) => <span key={s} className="rounded-full bg-gold-100 px-2 py-0.5 font-semibold">⚠ touches {SENS[s] ?? s}</span>)}
      </div>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer font-semibold text-forest-700">Evidence and details</summary>
        <dl className="mt-2 grid gap-1">
          {r.expected_benefit && <div><dt className="inline font-semibold">Benefit: </dt><dd className="inline">{r.expected_benefit}</dd></div>}
          {r.hypothesis && <div><dt className="inline font-semibold">Hypothesis (not confirmed): </dt><dd className="inline">{r.hypothesis}</dd></div>}
          <div><dt className="inline font-semibold">Based on: </dt><dd className="inline">{r.sample_size ?? "?"} {r.observation_period ? `over ${r.observation_period}` : ""}; affects about {r.affected_users ?? "?"} people</dd></div>
          <div><dt className="inline font-semibold">Why this priority: </dt><dd className="inline">{r.priority_reasoning}</dd></div>
          {r.success_metric && <div><dt className="inline font-semibold">Success measure: </dt><dd className="inline">{r.success_metric.replaceAll("_", " ")}{r.baseline?.value != null ? `, now ${r.baseline.value}${r.baseline.unit ?? ""}` : ""}</dd></div>}
          {r.target && <div><dt className="inline font-semibold">Target (proposed, not a prediction): </dt><dd className="inline">{r.target.replace(/^Proposed target: /, "")}</dd></div>}
          {r.guardrail_metrics.length > 0 && <div><dt className="inline font-semibold">Must not get worse: </dt><dd className="inline">{r.guardrail_metrics.join(", ").replaceAll("_", " ")}</dd></div>}
          {r.acceptance_criteria.length > 0 && <div><dt className="font-semibold">Done when:</dt><dd><ul className="list-disc pl-5">{r.acceptance_criteria.map((a) => <li key={a}>{a}</li>)}</ul></dd></div>}
          {r.unintended && <div><dt className="inline font-semibold">Watch out for: </dt><dd className="inline">{r.unintended}</dd></div>}
          {r.measurement_period && <div><dt className="inline font-semibold">Measured: </dt><dd className="inline">{r.measurement_period}</dd></div>}
          {r.link && <div><a className="font-semibold text-forest-700 underline" href={r.link}>Supporting report</a></div>}
          <details><summary className="cursor-pointer text-xs text-slate">Raw evidence</summary><pre className="mt-1 max-h-48 overflow-auto rounded bg-cream p-2 text-[11px]">{JSON.stringify(r.evidence, null, 2)}</pre></details>
        </dl>
      </details>
      {r.notes.length > 0 && (
        <ul className="mt-2 space-y-1 border-l-2 border-line pl-3 text-sm">
          {r.notes.map((n, i) => <li key={i}><b>{n.author === "owner" ? "You" : n.author === "agent" ? "Agent" : "System"}:</b> {n.body}</li>)}
        </ul>
      )}
      {r.status === "info_requested" && <p className="mt-2 text-sm text-slate">Waiting for an answer to your question (the analysis agent answers on its next run).</p>}
      {r.evaluations.length > 0 && (
        <ul className="mt-2 text-sm">{r.evaluations.map((e) => <li key={e.checkpoint_days}>Day {e.checkpoint_days}: {e.verdict ? <b>{VERDICT[e.verdict]}</b> : `due ${e.due_on}`}
          {e.result?.change_pct != null && ` (${e.result.change_pct > 0 ? "+" : ""}${e.result.change_pct}% vs before)`}{e.outcome ? ` · suggests: ${e.outcome.replace("_", " ")}` : ""}</li>)}</ul>
      )}
      {decidable && (
        <div className="mt-3">
          {mode === null ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <button disabled={pending} onClick={() => run(() => decide(r.id, r.scope_hash, "approve", "", ""))} className="rounded-lg bg-forest-700 px-3 py-2.5 text-sm font-semibold text-white">Approve</button>
              <button onClick={() => setMode("reject")} className="rounded-lg border border-line px-3 py-2.5 text-sm font-semibold">Reject</button>
              <button onClick={() => setMode("modify")} className="rounded-lg border border-line px-3 py-2.5 text-sm font-semibold">Modify</button>
              <button onClick={() => setMode("defer")} className="rounded-lg border border-line px-3 py-2.5 text-sm font-semibold">Defer</button>
              <button onClick={() => setMode("ask")} className="col-span-2 rounded-lg border border-line px-3 py-2.5 text-sm font-semibold sm:col-span-1">Ask a question</button>
            </div>
          ) : (
            <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); run(() => decide(r.id, r.scope_hash, mode, text, date)); }}>
              <label className="block text-sm font-semibold">{mode === "reject" ? "Why not? (optional)" : mode === "modify" ? "How should it change?" : mode === "defer" ? "Note (optional)" : "Your question"}</label>
              <textarea value={text} onChange={(e) => setText(e.target.value)} required={mode === "modify" || mode === "ask"} rows={3} className="w-full rounded-lg border border-line px-3 py-2 text-sm" />
              {mode === "defer" && <label className="block text-sm">Look again on <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="ml-1 rounded border border-line px-2 py-1" /></label>}
              <div className="flex gap-2">
                <button disabled={pending} className="rounded-lg bg-forest-700 px-4 py-2 text-sm font-semibold text-white">{pending ? "Saving…" : mode === "reject" ? "Reject" : mode === "modify" ? "Send for revision" : mode === "defer" ? "Defer" : "Ask"}</button>
                <button type="button" onClick={() => setMode(null)} className="px-3 text-sm underline">Cancel</button>
              </div>
            </form>
          )}
          <p className="mt-1 text-xs text-slate">Approving starts development of exactly what&apos;s shown here. Nothing goes live until you approve the release.</p>
        </div>
      )}
      {r.decision_reason && !decidable && <p className="mt-2 text-xs text-slate">Your note: {r.decision_reason}{r.review_date ? ` · look again ${r.review_date}` : ""}</p>}
      {msg && <p className="mt-2 text-sm text-birdie" role="alert">{msg}</p>}
      <details className="mt-2 text-xs text-slate"><summary className="cursor-pointer">History</summary>
        <ul>{r.history.map((h, i) => <li key={i}>{h.at.slice(0, 16).replace("T", " ")} · {h.actor} · {h.status}{h.note ? ` · ${h.note}` : ""}</li>)}</ul></details>
    </article>
  );
}

export function TaskCard({ t, rec }: { t: Task; rec?: Rec }) {
  const [mode, setMode] = useState<null | "revise" | "reject">(null);
  const [text, setText] = useState("");
  const { pending, msg, run } = useAct();
  const sensitive = t.touches_sensitive.length > 0 || t.has_migration;
  return (
    <article className="rounded-xl border border-line bg-paper p-4">
      <p className="text-xs text-slate">{t.scope.code} · {t.status.replaceAll("_", " ")}{t.branch ? ` · ${t.branch}` : ""}{t.commit_sha ? ` · commit ${t.commit_sha.slice(0, 7)}` : ""}</p>
      <h3 className="mt-1 font-semibold text-forest-900">{t.scope.title}</h3>
      <p className="mt-1 text-sm text-slate">Why: {t.scope.problem}</p>
      {t.summary && <p className="mt-2 whitespace-pre-line text-sm"><b>What changed:</b> {t.summary}</p>}
      <div className="mt-2 flex flex-wrap gap-3 text-sm">
        {t.preview_url && <a href={t.preview_url} className="font-semibold text-forest-700 underline">Open the preview</a>}
        {t.compare_url && <a href={t.compare_url} className="font-semibold text-forest-700 underline">See the code changes</a>}
      </div>
      {sensitive && <p className="mt-2 rounded-lg bg-gold-100 p-2 text-sm"><b>Extra review needed:</b> this change touches {[...t.touches_sensitive.map((s) => SENS[s] ?? s), ...(t.has_migration ? ["the database"] : [])].join(", ")}. {t.has_migration ? "Database changes are released with you in a chat session, never automatically." : "Check the preview carefully."}</p>}
      <details className="mt-2 text-sm"><summary className="cursor-pointer font-semibold text-forest-700">Tests, limits, measurement and rollback</summary>
        <dl className="mt-2 space-y-1">
          <div><dt className="font-semibold">Tests</dt><dd><pre className="whitespace-pre-wrap text-xs">{JSON.stringify(t.test_results, null, 2) ?? "–"}</pre></dd></div>
          {t.screenshots != null && <div><dt className="font-semibold">Screenshots</dt><dd><pre className="whitespace-pre-wrap text-xs">{JSON.stringify(t.screenshots, null, 2)}</pre></dd></div>}
          <div><dt className="font-semibold">Known limits</dt><dd>{t.limitations ?? "–"}</dd></div>
          <div><dt className="font-semibold">Measurement</dt><dd>{t.measurement_plan ?? "–"}</dd></div>
          <div><dt className="font-semibold">Rollback</dt><dd>{t.rollback ?? "Revert the release commit; nothing else changes."}</dd></div>
          <div><dt className="font-semibold">Done when</dt><dd><ul className="list-disc pl-5">{t.scope.acceptance_criteria.map((a) => <li key={a}>{a}</li>)}</ul></dd></div>
        </dl>
      </details>
      {t.status === "ready" && t.commit_sha && (
        <div className="mt-3">
          {mode === null ? (
            <div className="grid grid-cols-3 gap-2">
              <button disabled={pending} onClick={() => run(() => releaseDecide(t.id, t.commit_sha!, "approve", ""))} className="rounded-lg bg-forest-700 px-3 py-2.5 text-sm font-semibold text-white">Approve release</button>
              <button onClick={() => setMode("revise")} className="rounded-lg border border-line px-3 py-2.5 text-sm font-semibold">Request revision</button>
              <button onClick={() => setMode("reject")} className="rounded-lg border border-line px-3 py-2.5 text-sm font-semibold">Reject release</button>
            </div>
          ) : (
            <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); run(() => releaseDecide(t.id, t.commit_sha!, mode, text)); }}>
              <textarea value={text} onChange={(e) => setText(e.target.value)} required={mode === "revise"} rows={3} placeholder={mode === "revise" ? "What should change?" : "Why (optional)"} className="w-full rounded-lg border border-line px-3 py-2 text-sm" />
              <div className="flex gap-2"><button disabled={pending} className="rounded-lg bg-forest-700 px-4 py-2 text-sm font-semibold text-white">{mode === "revise" ? "Send back" : "Reject"}</button>
                <button type="button" onClick={() => setMode(null)} className="px-3 text-sm underline">Cancel</button></div>
            </form>
          )}
          <p className="mt-1 text-xs text-slate">Approval is for commit {t.commit_sha.slice(0, 7)} only. Any later change needs a new approval.</p>
        </div>
      )}
      {t.status === "release_approved" && (
        <div className="mt-2 text-sm">
          <p>Release approved for {t.release_approved_sha?.slice(0, 7)}. {t.has_migration ? "Ship it with me in a chat session (it has database changes), then mark it released." : "The development agent ships it on its next run."}</p>
          <button disabled={pending} onClick={() => run(() => markReleased(t.id, t.release_approved_sha!))} className="mt-1 text-xs font-semibold text-forest-700 underline">I shipped it myself: mark released</button>
        </div>
      )}
      {rec && rec.evaluations.length > 0 && <p className="mt-2 text-xs text-slate">Impact checks: {rec.evaluations.map((e) => `day ${e.checkpoint_days} ${e.verdict ? VERDICT[e.verdict] : "due " + e.due_on}`).join(" · ")}</p>}
      {msg && <p className="mt-2 text-sm text-birdie" role="alert">{msg}</p>}
    </article>
  );
}
