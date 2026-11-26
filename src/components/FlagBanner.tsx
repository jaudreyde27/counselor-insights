import Link from "next/link";
import { DismissFlag } from "@/components/DismissFlag";
import { formatDate } from "@/lib/data/format";
import type { FlagCard, FlagHistoryEntry } from "@/lib/data/flags";
import { REASON_LABELS, TITLE_IX_FLAG_TYPE, type DismissReason, type FlagConfig } from "@/lib/flags";

/**
 * Crisis flags at the very top of the student's profile. Appears only when a flag is active. One compact card per
 * flag, full width. Reporting concerns (group 1) have a bold red border; safety concerns (group 2) a lighter amber one.
 * The quote is behind a closed drop-down, never up front.
 */
export function FlagBanner({ cards, studentId, config, today }: { cards: FlagCard[]; studentId: string; config: FlagConfig; today: string }) {
  if (cards.length === 0) return null;
  const text = config.card_text;
  return (
    <section aria-label="Possible concerns" className="space-y-2">
      {cards.map((c) => (
        <article
          key={c.flag_type}
          className={
            c.group === 1
              ? "rounded-lg border-2 border-red-700 bg-red-50 px-4 py-3 text-sm text-ink"
              : "rounded-lg border border-amber-400 bg-amber-50 px-4 py-2.5 text-sm text-ink"
          }
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h2 className={c.group === 1 ? "text-base font-bold text-red-900" : "text-base font-semibold"}>{c.label}</h2>
            <DismissFlag studentId={studentId} flagType={c.flag_type} group={c.group} today={today} />
          </div>
          <p className="mt-1">
            <span className="font-semibold">Suggested next step:</span> {text.next_step}
          </p>
          {c.group === 1 && (
            <p className="mt-1">
              {text.reporting_notice}
              {c.flag_type === TITLE_IX_FLAG_TYPE ? ` ${text.title_ix_example}` : ""}{" "}
              <span className="text-xs text-muted">{text.legal_note}</span>
            </p>
          )}
          <details className="mt-1.5">
            <summary className="cursor-pointer py-0.5 text-xs text-muted hover:underline">Quote and session date</summary>
            <div className="mt-2 space-y-2 pb-1">
              {c.sightings.map((s) => (
                <blockquote key={`${s.session_id}-${s.utterance_idx}`} className="border-l-2 border-ink/30 pl-3">
                  <Link href={`/sessions/${s.session_id}#u-${s.utterance_idx}`} className="hover:underline">
                    &ldquo;{s.quote}&rdquo;
                  </Link>
                  <span className="ml-1 text-xs text-muted">From the session on {formatDate(s.session_date)}</span>
                </blockquote>
              ))}
            </div>
          </details>
        </article>
      ))}
    </section>
  );
}

/** Flags that were dismissed or faded, with the counselor's record. Collapsed; shown only when there is history. */
export function FlagHistory({ entries }: { entries: FlagHistoryEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <details className="rounded-xl border border-line bg-surface p-5">
      <summary className="cursor-pointer text-sm font-semibold">Flag history</summary>
      <ul className="mt-3 divide-y divide-line text-sm">
        {entries.map((e, i) => (
          <li key={`${e.flag_type}-${e.first_date}-${i}`} className="py-3 first:pt-0 last:pb-0">
            <p className="font-medium">{e.label}</p>
            <p className="text-xs text-muted">
              {e.first_date === e.last_date ? `From the session on ${formatDate(e.first_date)}` : `From the sessions on ${formatDate(e.first_date)} to ${formatDate(e.last_date)}`}
            </p>
            {e.dismissal ? (
              <p className="mt-1">
                Dismissed by {e.dismissal.dismissed_by_name} on {formatDate(e.dismissal.dismissed_at)}:{" "}
                {REASON_LABELS[e.dismissal.reason as DismissReason] ?? e.dismissal.reason}
                {e.dismissal.escalation_date ? ` (escalated ${formatDate(e.dismissal.escalation_date)})` : ""}
                {e.dismissal.note ? `. ${e.dismissal.note}` : ""}
              </p>
            ) : (
              <p className="mt-1 text-muted">Left the banner after two sessions in a row without it coming up.</p>
            )}
            <details className="mt-1">
              <summary className="cursor-pointer text-xs text-muted hover:underline">Quote and session date</summary>
              <div className="mt-2 space-y-2">
                {e.sightings.map((s) => (
                  <blockquote key={`${s.session_id}-${s.utterance_idx}`} className="border-l-2 border-ink/30 pl-3">
                    &ldquo;{s.quote}&rdquo;
                    <span className="ml-1 text-xs text-muted">From the session on {formatDate(s.session_date)}</span>
                  </blockquote>
                ))}
              </div>
            </details>
          </li>
        ))}
      </ul>
    </details>
  );
}
