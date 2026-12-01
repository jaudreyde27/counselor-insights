import Link from "next/link";
import { requireCounselor } from "@/lib/auth";
import { withCounselor } from "@/lib/db";
import { getUpcomingAppointments, todayPacific } from "@/lib/data/appointments";
import { formatDate } from "@/lib/data/format";
import { formatTime } from "@/lib/data/calendar-format";
import { getReviewQueue } from "@/lib/data/reviews";
import { ReviewList } from "@/components/ReviewList";
import { SectionCard, secondaryButton } from "@/components/ui";

export default async function HomePage() {
  const counselor = await requireCounselor();
  const today = todayPacific();
  const { upcoming, queue } = await withCounselor(counselor.id, async (c) => ({
    upcoming: await getUpcomingAppointments(c, today, 10),
    queue: await getReviewQueue(c),
  }));
  const firstName = counselor.displayName.trim().split(/\s+/)[0] ?? "";

  return (
    <div className="space-y-8">
      <h1 className="font-display text-5xl font-semibold tracking-tight text-ink">Hi {firstName}!</h1>

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr] lg:items-start">
        <SectionCard>
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">Upcoming appointments</h2>
            <Link href="/calendar" className={secondaryButton}>
              Open calendar
            </Link>
          </div>
          {upcoming.length === 0 ? (
            <p className="text-sm text-muted">No upcoming appointments!</p>
          ) : (
            <ul className="divide-y divide-line">
              {upcoming.map((a) => (
                <li key={a.id}>
                  <Link href={`/calendar?m=${a.date.slice(0, 7)}&open=${a.id}`} className="flex flex-wrap items-baseline justify-between gap-x-4 py-3 hover:bg-canvas">
                    <span className="font-medium">{a.studentName}</span>
                    <span className="text-sm text-muted">
                      {a.date === today ? "Today" : formatDate(a.date)} · {formatTime(a.time)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard>
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">Review</h2>
            <Link href="/review" className={secondaryButton}>
              Open review
            </Link>
          </div>
          {queue.items.length === 0 ? (
            <p className="text-sm text-muted">All caught up! Every theme has been reviewed.</p>
          ) : (
            <>
              <p className="text-sm text-muted">
                <span className="font-display text-3xl font-semibold text-ink">{queue.pendingTotal}</span>{" "}
                {queue.pendingTotal === 1 ? "theme" : "themes"} waiting across {queue.items.length} {queue.items.length === 1 ? "session" : "sessions"}
              </p>
              <div className="mt-2">
                <ReviewList items={queue.items.slice(0, 3)} compact />
              </div>
              {queue.items.length > 3 && (
                <Link href="/review" className="mt-1 block text-sm font-medium text-accent-dark hover:underline">
                  +{queue.items.length - 3} more {queue.items.length - 3 === 1 ? "session" : "sessions"}
                </Link>
              )}
            </>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
