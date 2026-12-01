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
 * The current themes, already in rank order (most important first), one card per theme (sub-driver) in exactly that
 * order, with the domain named in small capitals at the top of each card. Shows the first three; the rest sit in a
 * click-to-open "Show N more" box below them (like Past themes). No box when there are three or fewer. No scores or
 * numbers are shown.
 */
export function RankedThemes({ items }: { items: RankedItem[] }) {
  const top = items.slice(0, MAIN_VIEW_LIMIT);
  const more = items.slice(MAIN_VIEW_LIMIT);

  return (
    <div className="space-y-5">
      <ThemeCards items={top} />

      {more.length > 0 && (
        <details className="rounded-lg border border-line p-4">
          <summary className="cursor-pointer text-sm font-semibold">Show {more.length} more</summary>
          <div className="mt-4 space-y-5">
            <ThemeCards items={more} />
          </div>
        </details>
      )}
    </div>
  );
}

/** One card per theme, in the order given. The domain label sits at the top of each card. */
function ThemeCards({ items }: { items: RankedItem[] }) {
  return (
    <>
      {items.map((t) => (
        <div key={t.id} className="rounded-lg border border-line p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t.domainLabel}</p>
          <div className="mt-4">{t.node}</div>
        </div>
      ))}
    </>
  );
}
