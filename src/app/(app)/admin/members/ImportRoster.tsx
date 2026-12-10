"use client";

import { useMemo, useState, useTransition } from "react";
import { parseRoster, type RosterRow } from "@/lib/roster";
import { importMemberList } from "./actions";

/** Upload a roster export, check what it found, leave out staff rows, then save it as the member list. */
export function ImportRoster({ clubName, appEmails }: { clubName: string; appEmails: string[] }) {
  const [rows, setRows] = useState<RosterRow[] | null>(null);
  const [skip, setSkip] = useState<Set<number>>(new Set());
  const [file, setFile] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const load = async (f: File) => {
    setMsg(null); setFile(f.name);
    const { rows: rs, error } = parseRoster(await f.text(), clubName);
    if (error) { setRows(null); setMsg({ ok: false, text: error }); return; }
    setRows(rs);
    setSkip(new Set(rs.map((r, i) => (r.flag ? i : -1)).filter((i) => i >= 0)));
  };
  const kept = useMemo(() => (rows ?? []).filter((_, i) => !skip.has(i)), [rows, skip]);
  const keptEmails = useMemo(() => new Set(kept.map((r) => r.email).filter(Boolean)), [kept]);
  const missing = appEmails.filter((e) => !keptEmails.has(e.toLowerCase()));
  const flagged = (rows ?? []).map((r, i) => ({ r, i })).filter(({ r }) => r.flag);

  return (
    <section className="card space-y-3 p-4">
      <h2 className="font-semibold text-forest-900">Upload the roster</h2>
      <p className="text-sm text-slate">A CSV export from the club&apos;s system (e.g. ForeTees Member Roster) with names and emails; phone numbers help match requests.</p>
      <label className="btn-outline w-full cursor-pointer">
        {file ? `Choose a different file (${file})` : "Choose CSV file"}
        <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} />
      </label>

      {rows && (
        <div className="space-y-3 text-sm">
          <div className="rounded-xl bg-forest-50 p-3">
            <p><b>{kept.length.toLocaleString()}</b> people will be on the list: {kept.filter((r) => r.email).length.toLocaleString()} with an email,
              {" "}{kept.filter((r) => !r.email).length} without (they can still ask to join).</p>
            <p className="mt-1">{missing.length === 0 ? "✓ Everyone already in the app is on it."
              : `${missing.length} golfer${missing.length === 1 ? "" : "s"} already in the app ${missing.length === 1 ? "isn't" : "aren't"} on it by email. They keep their access.`}</p>
          </div>
          {flagged.length > 0 && (
            <div>
              <p className="font-semibold text-forest-900">Looks like staff or system accounts: left out</p>
              <ul className="divide-y divide-line">
                {flagged.map(({ r, i }) => (
                  <li key={i}><label className="flex min-h-11 items-center gap-2">
                    <input type="checkbox" className="size-5" checked={!skip.has(i)}
                      onChange={(e) => { const s = new Set(skip); if (e.target.checked) s.delete(i); else s.add(i); setSkip(s); }} />
                    <span className="min-w-0"><span className="block">{r.first} {r.last}</span><span className="block truncate text-xs text-slate">{r.email || "no email"} · {r.flag}</span></span>
                  </label></li>
                ))}
              </ul>
              <p className="text-xs text-slate">Tick anyone who should be on the list.</p>
            </div>
          )}
          <button className="btn-primary w-full" disabled={pending || kept.length === 0}
            onClick={() => start(async () => {
              setMsg(null);
              const r = await importMemberList(kept);
              if (r.ok) { setRows(null); setFile(""); }
              setMsg(r.ok ? { ok: true, text: r.message ?? "Saved." } : { ok: false, text: r.error });
            })}>
            {pending ? "Saving…" : `Save as the member list (${kept.length.toLocaleString()})`}
          </button>
        </div>
      )}
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm font-semibold ${msg.ok ? "text-forest-700" : "text-birdie"}`}>{msg.ok ? "✓ " : ""}{msg.text}</p>}
    </section>
  );
}
