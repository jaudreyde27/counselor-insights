import Link from "next/link";
import { formatDate } from "@/lib/data/format";
import type { ReviewQueueItem } from "@/lib/data/reviews";
import { getCriteria } from "@/lib/criteria";
import { ReviewChip } from "./ThemeReview";
import { Chip } from "./ui";

/** Sessions with themes still to review. `compact` is the short version for the home page. */
export function ReviewList({ items, compact = false }: { items: ReviewQueueItem[]; compact?: boolean }) {
  const criteria = getCriteria();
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
                    <span className={`flex flex-col gap-1 ${t.review === "rejected" ? "text-muted line-through" : ""}`}>
                      <span className="w-fit">
                        <Chip>{criteria.subDriver(t.sub_driver_id)?.label ?? t.other_label ?? "Other"}</Chip>
                      </span>
                      <span>{t.title}</span>
                    </span>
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
