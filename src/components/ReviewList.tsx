import Link from "next/link";
import { formatDate } from "@/lib/data/format";
import type { ReviewQueueItem } from "@/lib/data/reviews";
import { ReviewChip } from "./ThemeReview";

/** Sessions with themes still to review. `compact` is the short version for the home page. */
export function ReviewList({ items, compact = false }: { items: ReviewQueueItem[]; compact?: boolean }) {
  return (
    <ul className="divide-y divide-line">
      {items.map((i) => (
        <li key={i.sessionId}>
          <Link href={`/sessions/${i.sessionId}`} className="block py-3 hover:bg-canvas">
            <span className="flex flex-wrap items-baseline justify-between gap-x-4">
              <span>
                <span className="font-medium">{i.studentName}</span>
                <span className="text-sm text-muted"> · {formatDate(i.sessionDate)}</span>
              </span>
              <span className="text-sm text-accent-dark">
                {i.pending} of {i.total} to review
              </span>
            </span>
            {!compact && (
              <ul className="mt-2 space-y-1.5">
                {i.themes.map((t, k) => (
                  <li key={k} className="flex items-start justify-between gap-3 text-sm">
                    <span className={t.review === "rejected" ? "text-muted line-through" : ""}>{t.title}</span>
                    <span className="shrink-0">
                      <ReviewChip status={t.review} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}
