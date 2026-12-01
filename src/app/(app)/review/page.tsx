import { requireCounselor } from "@/lib/auth";
import { withCounselor } from "@/lib/db";
import { getReviewQueue } from "@/lib/data/reviews";
import { ReviewList } from "@/components/ReviewList";
import { SectionCard } from "@/components/ui";

export default async function ReviewPage() {
  const counselor = await requireCounselor();
  const queue = await withCounselor(counselor.id, (c) => getReviewQueue(c));

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Review</h1>
        <p className="mt-1 text-sm text-muted">Each item is one theme the AI found: a sub-driver tag (the grey label, such as Loneliness) with a short title, summary and quote from the session. Open a session, check the evidence, and accept the theme if it is the right one for what the student said, or reject it with a reason.</p>
      </div>

      <p role="note" className="rounded-xl border border-accent/40 bg-accent-soft px-4 py-3 text-sm">
        <strong>Accept or reject each theme before you upload the next session for that student.</strong> When a newer
        session is added, any themes still waiting are accepted automatically.
      </p>

      <SectionCard>
        {queue.items.length === 0 ? (
          <p className="text-sm text-muted">All caught up! Every theme has been reviewed.</p>
        ) : (
          <ReviewList items={queue.items} />
        )}
      </SectionCard>
    </div>
  );
}
