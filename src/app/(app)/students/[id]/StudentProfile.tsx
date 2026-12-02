import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/AutoRefresh";
import { InfoTip } from "@/components/InfoTip";
import { ReviewChip, ThemeReview } from "@/components/ThemeReview";
import { ConfirmButton } from "@/components/ConfirmButton";
import { AddSessionForm, EditStudent } from "@/components/forms";
import { FlagBanner, FlagHistory } from "@/components/FlagBanner";
import { MAIN_VIEW_LIMIT, RankedThemes, type RankedItem } from "@/components/RankedThemes";
import {
  BackLink,
  Evidence,
  ProcessingBanner,
  SectionCard,
  SmallCaps,
  StatusChip,
} from "@/components/ui";
import { rerunAnalysisAction } from "@/app/actions";
import { requireCounselor } from "@/lib/auth";
import { getCriteria } from "@/lib/criteria";
import { withCounselor } from "@/lib/db";
import { formatDate, processingCopy } from "@/lib/data/format";
import { getStudentView, type RecommendationView } from "@/lib/data/students";
import { getFlagConfig } from "@/lib/flags";
import { pacificDate } from "@/lib/lifecycle";
import { degreeLabel } from "@/lib/student-options";
import { noLookAt } from "@/lib/wording";

const allAccepted = (r: { based_on: Array<{ review_status: "accepted" | "rejected" | null }> }) =>
  r.based_on.length > 0 && r.based_on.every((b) => b.review_status === "accepted");
/** The small letter that ties a theme card to the recommendation based on it. */
function ThemeLetter({ letter, warning = false }: { letter: string; warning?: boolean }) {
  return (
    <span
      aria-hidden
      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
        warning ? "bg-amber-200 text-amber-900" : "bg-accent-soft text-accent-dark"
      }`}
    >
      {warning ? "!" : letter}
    </span>
  );
}

const isRejectedOnly = (r: { based_on: Array<{ review_status: "accepted" | "rejected" | null }> }) =>
  r.based_on.length > 0 && r.based_on.every((b) => b.review_status === "rejected");

export async function StudentProfile({ id, addDate }: { id: string; addDate?: string }) {
  const counselor = await requireCounselor();
  const view = await withCounselor(counselor.id, (c) => getStudentView(c, counselor.id, id));
  if (!view) notFound();

  const criteria = getCriteria();
  const { student, latest, sessions } = view;
  const subLabel = (t: { sub_driver_id: string; other_label: string | null }) =>
    criteria.subDriver(t.sub_driver_id)?.label ?? t.other_label ?? "Other";

  // Current themes arrive most important first: the latest session's, then those still current from the session
  // before. Each carries its domain; the cards follow the ranking. A theme from an earlier session says so by date.
  // A theme the counselor rejected is greyed out and sinks below the others, so it never takes a main-view slot.
  const rejectedLast = [...view.currentThemes.filter((t) => t.review_status !== "rejected"), ...view.currentThemes.filter((t) => t.review_status === "rejected")];
  // Each theme gets a letter (A, B, C...) so a recommendation can point to the theme it is based on. Letters, not numbers:
  // the order is the only ranking and no number is shown.
  const domainKeyOf = (t: { domain_id: string }) => (criteria.domain(t.domain_id) ? t.domain_id : "other");
  // One card per theme, in ranking order, so the on-screen order is the ranking.
  const onScreen = rejectedLast.map((t) => ({ id: t.id, domainKey: domainKeyOf(t), t }));
  const letterOf = new Map(onScreen.map((x, i) => [x.id, String.fromCharCode(65 + (i % 26))]));

  // Recommendations follow the themes' on-screen order: one per theme, from the session the theme came from. The
  // safety recommendation (no theme) always comes first. A theme without a recommendation (an analysis from before this
  // rule) shows a short placeholder instead of nothing.
  const crisisRecs = (latest?.recommendations ?? []).filter((r) => r.based_on.length === 0);
  const seenRec = new Set<string>();
  const recSlots: Array<{ themeId: string; rec: RecommendationView | null }> = [];
  for (const x of onScreen) {
    const rec = view.allRecommendations.find((r) => r.based_on.some((b) => b.id === x.id)) ?? null;
    if (rec && seenRec.has(rec.id)) continue;
    if (rec) seenRec.add(rec.id);
    recSlots.push({ themeId: x.id, rec });
  }
  const mainSlots = recSlots.filter((slot) => onScreen.findIndex((x) => x.id === slot.themeId) < MAIN_VIEW_LIMIT);
  const moreSlots = recSlots.filter((slot) => onScreen.findIndex((x) => x.id === slot.themeId) >= MAIN_VIEW_LIMIT);
  const rankedItems: RankedItem[] = rejectedLast.map((t) => ({
    id: t.id,
    title: t.title,
    domainKey: domainKeyOf(t),
    domainLabel: criteria.domain(t.domain_id)?.label ?? "Other",
    node: (
      <>
        <div className={t.review_status === "rejected" ? "opacity-55" : ""} data-rejected={t.review_status === "rejected" ? "true" : undefined}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className={`flex items-center gap-2 font-semibold ${t.review_status === "rejected" ? "text-muted line-through decoration-muted/60" : ""}`}>
              <ThemeLetter letter={letterOf.get(t.id) ?? ""} />
              {subLabel(t)}
            </h3>
            <ReviewChip status={t.review_status} />
          </div>
          <p className="mt-2 text-sm leading-relaxed">{t.interpretation}</p>
          {latest && t.session_id !== latest.session_id && (
            <p className="mt-1.5 text-xs text-muted">From the session on {formatDate(t.session_date)}</p>
          )}
          <Evidence quotes={t.evidence} sessionId={t.session_id} date={t.session_date} collapsed />
        </div>
        <ThemeReview themeId={t.id} status={t.review_status} reason={t.review_reason} auto={t.review_auto} />
      </>
    ),
  }));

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

  const renderRec = (r: RecommendationView) => {
    const rejectedOnly = isRejectedOnly(r);
    return (
      <article
        key={r.id}
        data-greyed={rejectedOnly ? "true" : undefined}
        className={rejectedOnly ? "rounded-xl border border-dashed border-line bg-surface p-5 opacity-60" : "rounded-xl border border-accent/30 bg-surface p-5"}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SmallCaps accent>Focus area</SmallCaps>
          {allAccepted(r) && <ReviewChip status="accepted" />}
          {rejectedOnly && <ReviewChip status="rejected" rejectedLabel="Theme rejected" />}
        </div>
        <h3 className="mt-1 text-base font-bold">{noLookAt(r.topic)}</h3>
        {(r.based_on.length > 0 || view.flags.active.length > 0) && (
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            <span>{r.based_on.length > 0 ? "Based on" : "Raised by"}</span>
            {r.based_on.map((b) => (
              <span key={b.id} className={`inline-flex items-center gap-1.5 ${b.review_status === "rejected" ? "line-through" : "text-ink"}`}>
                <ThemeLetter letter={letterOf.get(b.id) ?? ""} />
                {subLabel(b)}
                {b.review_status === "rejected" ? " (rejected)" : ""}
              </span>
            ))}
            {r.based_on.length === 0 &&
              view.flags.active.map((f) => (
                <span key={f.flag_type} className="inline-flex items-center gap-1.5 text-ink">
                  <ThemeLetter letter="" warning />
                  {f.label}
                </span>
              ))}
          </p>
        )}
        {rejectedOnly && <p className="mt-1 text-xs text-muted">Greyed out: it is based only on a theme you rejected.</p>}
        <div className="mt-4">
          <SmallCaps>Suggested approach</SmallCaps>
          <div className="mt-1 space-y-3 text-sm">
            <p>{noLookAt(r.suggested_approach)}</p>
            <p>&ldquo;{noLookAt(r.open_question)}&rdquo;</p>
          </div>
        </div>
      </article>
    );
  };

  const renderSlot = (slot: { themeId: string; rec: RecommendationView | null }) => {
    if (slot.rec) return renderRec(slot.rec);
    const t = rejectedLast.find((x) => x.id === slot.themeId)!;
    return (
      <p key={slot.themeId} className="flex items-center gap-2 rounded-xl border border-dashed border-line bg-surface p-4 text-sm text-muted">
        <ThemeLetter letter={letterOf.get(slot.themeId) ?? ""} />
        No recommendation was written for {subLabel(t)}.
      </p>
    );
  };

  return (
    <div className="space-y-6">
      <div className="lg:hidden">
        <BackLink href="/students">Students</BackLink>
      </div>

      {/* Crisis flags: at the very top, above everything else on the page. Only when a flag is active. */}
      <FlagBanner cards={view.flags.active} studentId={student.id} config={getFlagConfig()} today={pacificDate()} />

      {/* The main action on this page, right at the top. */}
      <div id="add-session" className="scroll-mt-4">
        <AddSessionForm studentId={student.id} defaultDate={addDate} />
      </div>

      <SectionCard className="@container">
        <SmallCaps>Student profile</SmallCaps>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold">{student.full_name}</h1>
          <EditStudent student={student} />
        </div>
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
      </SectionCard>

      {view.processingStatus && (
        <>
          <ProcessingBanner title={processingCopy(view.processingStatus).title}>
            {processingCopy(view.processingStatus).text}
          </ProcessingBanner>
          <AutoRefresh />
        </>
      )}

      {sessions[0]?.status === "failed" && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <p>
            <strong>The {formatDate(sessions[0].session_date)} session could not be analyzed.</strong>{" "}
            {latest ? "The themes and recommendations below are from an earlier session." : "There are no themes yet."}
          </p>
          <form action={rerunAnalysisAction}>
            <input type="hidden" name="session_id" value={sessions[0].id} />
            <button className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-red-100">Try again</button>
          </form>
        </div>
      )}

      <div className="@container">
      <div className="grid gap-6 @4xl:grid-cols-[3fr_2fr]">
        {/* ------------------------------------------------ left: surfaced themes */}
        <div className="space-y-4 self-start">
          <div>
            <h2 className="flex items-center gap-1.5 text-lg font-semibold">
              Surfaced themes
              <InfoTip label="About surfaced themes">Themes raised in the last two sessions. Earlier themes are under Past themes.</InfoTip>
            </h2>
          </div>
          {view.flags.active.map((f) => (
            <article
              key={f.flag_type}
              data-crisis-theme="true"
              className={f.group === 1 ? "rounded-xl border-2 border-red-700 bg-red-50 p-5" : "rounded-xl border border-amber-400 bg-amber-50 p-5"}
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">Possible concern</p>
              <h3 className={`mt-1 flex items-center gap-2 ${f.group === 1 ? "font-bold text-red-900" : "font-semibold"}`}>
                <ThemeLetter letter="" warning />
                {f.label}
              </h3>
              <p className="mt-1.5 text-sm">First raised in the session on {formatDate(f.sightings[f.sightings.length - 1]?.session_date ?? f.latest_date)}. See the banner at the top of the page for the suggested next step and to dismiss it.</p>
              <details className="mt-3">
                <summary className="cursor-pointer py-1 text-xs font-medium text-muted hover:underline">{f.sightings.length === 1 ? "Quote" : `Quotes (${f.sightings.length})`}</summary>
                <div className="mt-2 space-y-3 pb-1">
                  {f.sightings.map((sg) => (
                    <blockquote key={`${sg.session_id}-${sg.utterance_idx}`} className="border-l-2 border-ink/30 pl-3 text-sm">
                      <Link href={`/sessions/${sg.session_id}#u-${sg.utterance_idx}`} className="hover:underline">
                        &ldquo;{sg.quote}&rdquo;
                      </Link>
                      <span className="ml-1 text-xs text-muted">{formatDate(sg.session_date)}</span>
                    </blockquote>
                  ))}
                </div>
              </details>
            </article>
          ))}
          {!latest ? (
            <p className="text-sm text-muted">No analysis yet. Results appear here once a session has been analyzed.</p>
          ) : rankedItems.length === 0 ? (
            <p className="text-sm text-muted">No current themes. None came up in the last two sessions (latest: {formatDate(latest.session_date)}).</p>
          ) : (
            <RankedThemes items={rankedItems} />
          )}
          {latest && view.pastThemes.length > 0 && (
            <details className="rounded-lg border border-line p-4">
              <summary className="cursor-pointer text-sm font-semibold">Past themes</summary>
              <ul className="mt-3 divide-y divide-line">
                {view.pastThemes.map((p) => (
                  <li key={p.key} className="py-4 first:pt-0 last:pb-0">
                    <h3 className="font-semibold">{subLabel(p.theme)}</h3>
                    <p className="mt-1 text-xs text-muted">
                      Raised in {p.session_count} {p.session_count === 1 ? "session" : "sessions"} · Last raised{" "}
                      {formatDate(p.last_raised_date)}
                    </p>
                    <p className="mt-1.5 text-sm leading-relaxed">{p.theme.interpretation}</p>
                    <Evidence quotes={p.theme.evidence.slice(0, 1)} sessionId={p.last_raised_session_id} date={p.last_raised_date} collapsed />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>

        {/* ------------------------------------------------ right: recommendations + add session */}
        <div className="space-y-4 self-start">
          <div>
            <h2 className="flex items-center gap-1.5 text-lg font-semibold">
              Recommendations for next session
              <InfoTip label="About these recommendations">Suggestions for the counselor to confirm and adapt.</InfoTip>
            </h2>
          </div>

          {latest && (crisisRecs.length > 0 || recSlots.length > 0) ? (
            <>
              {crisisRecs.map((r) => renderRec(r))}
              {mainSlots.map((slot) => renderSlot(slot))}
              {moreSlots.length > 0 && (
                <details className="rounded-lg border border-line p-4">
                  <summary className="cursor-pointer text-sm font-semibold">Show {moreSlots.length} more</summary>
                  <div className="mt-4 space-y-4">{moreSlots.map((slot) => renderSlot(slot))}</div>
                </details>
              )}
            </>
          ) : (
            <p className="rounded-xl border border-dashed border-line bg-surface p-5 text-sm text-muted">
              {latest ? "No recommendations for this session." : "Recommendations appear after the first session is analyzed."}
            </p>
          )}
        </div>
      </div>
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
                  {s.source === "audio" && <span className="text-muted">Audio</span>}
                  {s.status === "failed" && <StatusChip status="failed" />}
                </span>
                <Link href={`/sessions/${s.id}`} className="font-medium text-accent-dark hover:underline">
                  Open session
                </Link>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <FlagHistory entries={view.flags.history} />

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
