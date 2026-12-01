import type { ReactNode } from "react";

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
 * The current themes, already in rank order (most important first). Shows the first three; the rest sit in a
 * click-to-open "Show N more" box below them (like Past themes), in their own domain cards, so a domain can appear
 * both above and inside the box. No box when there are three or fewer. No scores or numbers are shown.
 */
export function RankedThemes({ items }: { items: RankedItem[] }) {
  const top = items.slice(0, MAIN_VIEW_LIMIT);
  const more = items.slice(MAIN_VIEW_LIMIT);

  return (
    <div className="space-y-5">
      <DomainCards items={top} />

      {/* The extra themes sit in a click-to-open box, like Past themes, and always stay below the main ones, in their
          own domain cards, so it is clear they are the more minor ones. A domain can appear both above and inside. */}
      {more.length > 0 && (
        <details className="rounded-lg border border-line p-4">
          <summary className="cursor-pointer text-sm font-semibold">Show {more.length} more</summary>
          <div className="mt-4 space-y-5">
            <DomainCards items={more} />
          </div>
        </details>
      )}
    </div>
  );
}

/** The order the cards appear on screen: the first three grouped into domain cards, then the rest grouped the same way. */
export function displayOrder<T extends { domainKey: string }>(items: T[]): T[] {
  const group = (list: T[]) => {
    const keys = [...new Set(list.map((i) => i.domainKey))];
    return keys.flatMap((k) => list.filter((i) => i.domainKey === k));
  };
  return [...group(items.slice(0, MAIN_VIEW_LIMIT)), ...group(items.slice(MAIN_VIEW_LIMIT))];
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
