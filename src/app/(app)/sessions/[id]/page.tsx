import { notFound } from "next/navigation";
import { checkStatusAction, rerunAnalysisAction } from "@/app/actions";
import { AutoRefresh } from "@/components/AutoRefresh";
import { ConfirmButton } from "@/components/ConfirmButton";
import { ReviewProgress } from "@/components/ReviewProgress";
import { SessionWorkspace } from "@/components/SessionWorkspace";
import { BackLink, ProcessingBanner, StatusChip, secondaryButton } from "@/components/ui";
import { requireCounselor } from "@/lib/auth";
import { getCriteria } from "@/lib/criteria";
import { withCounselor } from "@/lib/db";
import { formatDate, PROCESSING_STATUSES, processingCopy } from "@/lib/data/format";
import { getNextSessionToReview } from "@/lib/data/reviews";
import { getSessionView } from "@/lib/data/sessions";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function SessionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ swapped?: string }>;
}) {
  const { id } = await params;
  const { swapped } = await searchParams;
  if (!UUID.test(id)) notFound();
  const counselor = await requireCounselor();
  const s = await withCounselor(counselor.id, (c) => getSessionView(c, counselor.id, id));
  if (!s) notFound();
  const pendingThemes = s.themes.filter((t) => t.review_status === null).length;
  const nextToReview = pendingThemes === 0 && s.themes.length > 0 ? await withCounselor(counselor.id, (c) => getNextSessionToReview(c, s.id)) : null;

  const criteria = getCriteria();
  const processing = PROCESSING_STATUSES.includes(s.status);
  // A failed recording without a transcript is re-run by transcribing it again; otherwise the analysis is re-run.
  const canRerun = ["transcribed", "complete", "failed"].includes(s.status);
  const canCheckStatus = s.source === "audio" && ["uploaded", "transcribing"].includes(s.status);

  return (
    <div className="space-y-6">
      <BackLink href={`/students/${s.student_id}`}>{s.student_name}</BackLink>

      <header>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold">Session · {formatDate(s.session_date)}</h1>
            <StatusChip status={s.status} />
            {s.source === "audio" && <span className="text-sm text-muted">Audio</span>}
          </div>
          <div className="flex gap-2">
            {s.source === "audio" && (
              <form action={checkStatusAction}>
                <input type="hidden" name="session_id" value={s.id} />
                <button className={secondaryButton} disabled={!canCheckStatus} title="Fetch the transcript now, if it has not arrived on its own">
                  Check status
                </button>
              </form>
            )}
            <form action={rerunAnalysisAction}>
              <input type="hidden" name="session_id" value={s.id} />
              <button className={secondaryButton} disabled={!canRerun}>
                Re-run analysis
              </button>
            </form>
          </div>
        </div>
        {s.error_message && <p className="mt-3 text-sm text-muted">{s.error_message}</p>}
        {s.run && (
          <p className="mt-2 text-xs text-muted">
            Analysis run with model {s.run.model_id}, prompt {s.run.prompt_version}, criteria {s.run.criteria_version}.
            {s.run.dropped_quote_count > 0 &&
              ` ${s.run.dropped_quote_count} ${s.run.dropped_quote_count === 1 ? "quote" : "quotes"} could not be matched to the transcript and ${s.run.dropped_quote_count === 1 ? "was" : "were"} removed.`}
          </p>
        )}
      </header>

      {swapped && (
        <p className="rounded-lg border border-accent/40 bg-accent-soft px-4 py-3 text-sm">
          Speakers swapped. The themes below were built on the old labels. Press <strong>Re-run analysis</strong> to update them.
        </p>
      )}

      {processing && (
        <>
          <ProcessingBanner title={processingCopy(s.status).title}>{processingCopy(s.status).text}</ProcessingBanner>
          <AutoRefresh />
        </>
      )}

      <SessionWorkspace
        progress={
          <ReviewProgress
            sessionId={s.id}
            pending={pendingThemes}
            total={s.themes.length}
            next={nextToReview ? { sessionId: nextToReview.sessionId, label: `${nextToReview.studentName} · ${formatDate(nextToReview.sessionDate)}`, pending: nextToReview.pending } : null}
          />
        }
        themes={s.themes.map((t) => ({
          id: t.id,
          label: criteria.subDriver(t.sub_driver_id)?.label ?? t.other_label ?? "Other",
          domain: criteria.domain(t.domain_id)?.label ?? "Other",
          title: t.title,
          interpretation: t.interpretation,
          review_status: t.review_status,
          review_reason: t.review_reason,
          review_auto: t.review_auto,
          quotes: t.evidence,
        }))}
        lines={s.utterances}
        transcriptAction={
          <ConfirmButton
            message="Swap who is the counselor and who is the student on every line of this transcript?"
            confirmLabel="Yes, swap"
            url={`/api/sessions/${s.id}/swap`}
            method="POST"
            then={`/sessions/${s.id}?swapped=1`}
            className={secondaryButton}
          >
            Swap speakers
          </ConfirmButton>
        }
      />
    </div>
  );
}
