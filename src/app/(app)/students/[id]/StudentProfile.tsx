import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/AutoRefresh";
import { ConfirmButton } from "@/components/ConfirmButton";
import { InfoTip } from "@/components/InfoTip";
import { ReviewChip, ThemeReview } from "@/components/ThemeReview";
import { AddSessionForm } from "@/components/forms";
import {
  BackLink,
  Evidence,
  ProcessingBanner,
  SectionCard,
  SmallCaps,
  StatusChip,
} from "@/components/ui";
import { requireCounselor } from "@/lib/auth";
import { getCriteria } from "@/lib/criteria";
import { withCounselor } from "@/lib/db";
import { formatDate, processingCopy } from "@/lib/data/format";
import { getStudentView, type ThemeView } from "@/lib/data/students";
import { degreeLabel } from "@/lib/student-options";

export async function StudentProfile({ id }: { id: string }) {
  const counselor = await requireCounselor();
  const view = await withCounselor(counselor.id, (c) => getStudentView(c, counselor.id, id));
  if (!view) notFound();

  const criteria = getCriteria();
  const { student, latest, sessions } = view;
  const subLabel = (t: { sub_driver_id: string; other_label: string | null }) =>
    criteria.subDriver(t.sub_driver_id)?.label ?? t.other_label ?? "Other";

  // One card per domain that has themes, in the config's order. "Other" themes get their own card last.
  const domainCards: Array<{ key: string; label: string; themes: ThemeView[] }> = [];
  if (latest) {
    for (const d of criteria.domains) {
      const themes = latest.themes.filter((t) => t.domain_id === d.id);
      if (themes.length) domainCards.push({ key: d.id, label: d.label, themes });
    }
    const other = latest.themes.filter((t) => !criteria.domain(t.domain_id));
    if (other.length) domainCards.push({ key: "other", label: "Other", themes: other });
  }

  // when a day has more than one session, number them in the order they were added (the list is newest first)
  const perDay = new Map<string, number>();
  for (const s of sessions) perDay.set(s.session_date, (perDay.get(s.session_date) ?? 0) + 1);
  const seen = new Map<string, number>();
  const sessionLabel = (date: string) => {
    const total = perDay.get(date) ?? 1;
    const done = seen.get(date) ?? 0;
    seen.set(date, done + 1);
    return total > 1 ? `${formatDate(date)} · Session ${total - done} of ${total}` : formatDate(date);
  };

  return (
    <div className="space-y-6">
      <div className="lg:hidden">
        <BackLink href="/students">Students</BackLink>
      </div>

      <SectionCard className="@container">
        <h1 className="text-2xl font-semibold">{student.full_name}</h1>
        <dl className="mt-4 grid grid-cols-2 gap-4 text-sm @xl:grid-cols-6">
          {[
            ["School", student.school],
            ["Degree", degreeLabel(student.degree_type)],
            ["Program of study", student.program_of_study],
            ["Country", student.country_of_origin],
            ["Sessions", String(student.session_count)],
            ["Last session", formatDate(student.last_session)],
          ].map(([k, v]) => (
            <div key={k}>
              <dt>
                <SmallCaps>{k}</SmallCaps>
              </dt>
              <dd className="mt-0.5">{v}</dd>
            </div>
          ))}
        </dl>
        {student.notes && (
          <div className="mt-4 border-t border-line pt-3">
            <SmallCaps>Key notes</SmallCaps>
            <p className="mt-0.5 whitespace-pre-wrap text-sm">{student.notes}</p>
          </div>
        )}
      </SectionCard>

      {view.processingStatus && (
        <>
          <ProcessingBanner title={processingCopy(view.processingStatus).title}>
            {processingCopy(view.processingStatus).text}
          </ProcessingBanner>
          <AutoRefresh />
        </>
      )}

      <div className="@container">
      <div className="grid gap-6 @4xl:grid-cols-[3fr_2fr]">
        {/* ------------------------------------------------ left: student profile */}
        <SectionCard title="Themes" className="self-start">
          {!latest ? (
            <p className="text-sm text-muted">No analysis yet. Results appear here once a session has been analyzed.</p>
          ) : latest.themes.length === 0 ? (
            <p className="text-sm text-muted">No themes came up in the most recent session ({formatDate(latest.session_date)}).</p>
          ) : (
            <div className="space-y-5">
              <p className="text-sm text-muted">
                From the most recent session, {formatDate(latest.session_date)}. Open a theme to see what the student said.
              </p>

              {domainCards.map((d) => (
                <div key={d.key}>
                  <h3 className="text-sm font-semibold">{d.label}</h3>
                  <div className="mt-2 divide-y divide-line rounded-lg border border-line">
                    {d.themes.map((t) => (
                      <details key={t.id} className="group">
                        <summary className="flex cursor-pointer list-none items-start gap-3 px-4 py-3 hover:bg-canvas">
                          <span className="mt-1 text-xs text-muted transition-transform group-open:rotate-90" aria-hidden>
                            ▶
                          </span>
                          <span className={`min-w-0 flex-1 ${t.review_status === "rejected" ? "opacity-60" : ""}`}>
                            <span className="block text-xs text-muted">{subLabel(t)}</span>
                            <span className="block font-medium">{t.title}</span>
                          </span>
                          <ReviewChip status={t.review_status} />
                        </summary>
                        <div className="space-y-3 px-4 pb-4 pl-10">
                          <p className="text-sm leading-relaxed">{t.interpretation}</p>
                          <Evidence quotes={t.evidence} sessionId={latest.session_id} date={latest.session_date} />
                          <ThemeReview themeId={t.id} status={t.review_status} reason={t.review_reason} />
                        </div>
                      </details>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        {/* ------------------------------------------------ right: recommendations + add session */}
        <div className="space-y-4 self-start">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold">Recommendations for next session</h2>
            <InfoTip label="About these recommendations">
              Suggestions for the counselor to confirm and adapt. The AI picks up to two focus areas from the themes where the student&rsquo;s own words were strongest or most emotional.
            </InfoTip>
          </div>

          {latest && latest.changes.length > 0 && (
            <details className="rounded-xl border border-line bg-surface px-4 py-3 text-sm">
              <summary className="cursor-pointer font-medium">What changed since earlier sessions</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
                {latest.changes.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </details>
          )}

          {latest && latest.recommendations.length > 0 ? (
            latest.recommendations.map((r) => {
              const context = [...new Set(r.based_on.map(subLabel))].join(" · ");
              return (
                <article key={r.id} className="rounded-xl border border-accent/30 bg-surface p-5">
                  <SmallCaps accent>Focus area</SmallCaps>
                  <h3 className="mt-1 text-base font-semibold leading-snug">{r.topic}</h3>
                  {context && <p className="mt-1 text-xs text-muted">Based on {context}</p>}
                  <dl className="mt-4 space-y-4 border-t border-line pt-4">
                    <div>
                      <dt>
                        <SmallCaps>Conversation starter</SmallCaps>
                      </dt>
                      <dd className="mt-1 text-sm">{r.open_question}</dd>
                    </div>
                    <div>
                      <dt>
                        <SmallCaps>Suggested approach</SmallCaps>
                      </dt>
                      <dd className="mt-1 text-sm">{r.suggested_approach}</dd>
                    </div>
                  </dl>
                </article>
              );
            })
          ) : (
            <p className="rounded-xl border border-dashed border-line bg-surface p-5 text-sm text-muted">
              {latest ? "No recommendations for this session." : "Recommendations appear after the first session is analyzed."}
            </p>
          )}
        </div>
      </div>
      </div>

      {/* Below the results, so the page opens on what the counselor came to read. */}
      <div className="flex justify-end">
        <Link href={`/calendar?student=${student.id}`} className="text-sm font-medium text-accent-dark hover:underline">
          Schedule an appointment
        </Link>
      </div>

      <div id="add-session" className="scroll-mt-4">
        <AddSessionForm studentId={student.id} />
      </div>

      {/* ------------------------------------------------ session history */}
      <SectionCard title="Session history">
        {sessions.length === 0 ? (
          <p className="text-sm text-muted">No sessions yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {sessions.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <span className="flex items-center gap-3">
                  <span className="font-medium">{sessionLabel(s.session_date)}</span>
                  <span className="text-muted">{s.source === "audio" ? "Audio" : "Pasted transcript"}</span>
                  <StatusChip status={s.status} />
                </span>
                <Link href={`/sessions/${s.id}`} className="font-medium text-accent-dark hover:underline">
                  Open session
                </Link>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <div className="pt-2 text-center">
        <ConfirmButton
          message="Delete this student and all of their sessions, transcripts, recordings and analyses? This cannot be undone."
          confirmLabel="Yes, delete student"
          url={`/api/students/${student.id}`}
          method="DELETE"
          then="/students"
          className="text-xs text-muted hover:underline"
        >
          Delete student
        </ConfirmButton>
      </div>
    </div>
  );
}
