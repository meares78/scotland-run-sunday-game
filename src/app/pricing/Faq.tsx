"use client";

import { useId, useState } from "react";

/** Accordion: each question is a button (aria-expanded) controlling its answer region. Several can be open. */
export function Faq({ items }: { items: { q: string; a: string }[] }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  const id = useId();
  const toggle = (i: number) => setOpen((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  return (
    <div className="divide-y divide-line border-y border-line">
      {items.map((it, i) => {
        const isOpen = open.has(i);
        return (
          <div key={it.q}>
            <h3>
              <button type="button" id={`${id}-q${i}`} aria-expanded={isOpen} aria-controls={`${id}-a${i}`} onClick={() => toggle(i)}
                className="flex w-full items-center justify-between gap-6 py-5 text-left font-display text-xl text-forest-900 hover:text-forest-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-500">
                {it.q}
                <span aria-hidden className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line text-forest-700 transition-transform ${isOpen ? "rotate-45" : ""}`}>
                  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M8 2v12M2 8h12" /></svg>
                </span>
              </button>
            </h3>
            <div id={`${id}-a${i}`} role="region" aria-labelledby={`${id}-q${i}`} hidden={!isOpen}>
              <p className="max-w-3xl pb-6 text-lg leading-relaxed text-slate">{it.a}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}
