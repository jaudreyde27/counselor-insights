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
 * link that expands the rest BELOW the link, in their own domain cards (never merged back into the cards above, so a
 * domain may appear twice). No link when there are three or fewer. Domain cards appear in the order their top-ranked theme appears. No scores or numbers are shown.
 */
export function RankedThemes({ items }: { items: RankedItem[] }) {
  const [open, setOpen] = useState(false);
  const hiddenCount = Math.max(0, items.length - MAIN_VIEW_LIMIT);
  const top = items.slice(0, MAIN_VIEW_LIMIT);
  const more = items.slice(MAIN_VIEW_LIMIT);

  return (
    <div className="space-y-5">
      <DomainCards items={top} />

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

      {/* The extra themes always stay below the link, in their own cards, so it is clear they are the more minor ones.
          A domain can therefore appear above the link and again below it. */}
      {open && more.length > 0 && <DomainCards items={more} />}
    </div>
  );
}

/** Groups items into domain cards in the order their top-ranked item appears. */
function DomainCards({ items }: { items: RankedItem[] }) {
  const cards: Array<{ key: string; label: string; items: RankedItem[] }> = [];
  for (const it of items) {
    const card = cards.find((c) => c.key === it.domainKey);
    if (card) card.items.push(it);
    else cards.push({ key: it.domainKey, label: it.domainLabel, items: [it] });
  }
  return (
    <>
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
    </>
  );
}
