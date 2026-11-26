"use client";

import { useState, type ReactNode } from "react";

export interface RankedItem {
  id: string;
  title: string;
  domainKey: string;
  domainLabel: string;
  /** The theme's detail block, rendered on the server. */
  node: ReactNode;
}

/** How many themes the main view shows before "Show N more". */
export const MAIN_VIEW_LIMIT = 3;

/**
 * The current themes, already in rank order (most important first). Shows the first three, with a single small
 * link that expands the rest in place and collapses again. No link when there are three or fewer. Domain cards
 * appear in the order their top-ranked theme appears. No scores or numbers are shown.
 */
export function RankedThemes({ items, summaryLabel }: { items: RankedItem[]; summaryLabel: string }) {
  const [open, setOpen] = useState(false);
  const hiddenCount = Math.max(0, items.length - MAIN_VIEW_LIMIT);
  const shown = open ? items : items.slice(0, MAIN_VIEW_LIMIT);

  const cards: Array<{ key: string; label: string; items: RankedItem[] }> = [];
  for (const it of shown) {
    const card = cards.find((c) => c.key === it.domainKey);
    if (card) card.items.push(it);
    else cards.push({ key: it.domainKey, label: it.domainLabel, items: [it] });
  }

  return (
    <div className="space-y-5">
      <div className="rounded-lg bg-accent-soft p-5">
        <p className="text-xs font-semibold uppercase tracking-wide text-accent-dark">{summaryLabel}</p>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm">
          {shown.map((t) => (
            <li key={t.id}>{t.title}</li>
          ))}
        </ul>
      </div>

      {cards.map((c) => (
        <div key={c.key} className="rounded-lg border border-line p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">{c.label}</p>
          <div className="mt-4 divide-y divide-line">
            {c.items.map((t) => (
              <div key={t.id} className="py-5 first:pt-0 last:pb-0">
                {t.node}
              </div>
            ))}
          </div>
        </div>
      ))}

      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="text-xs text-muted hover:underline"
        >
          {open ? "Show fewer" : `Show ${hiddenCount} more`}
        </button>
      )}
    </div>
  );
}
