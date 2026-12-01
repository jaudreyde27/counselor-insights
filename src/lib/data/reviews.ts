import type { PoolClient } from "pg";
import { audit } from "./audit";

export type ReviewStatus = "accepted" | "rejected";

/**
 * Why a theme was rejected. It is only about whether the right theme was raised, so there are three answers: the theme
 * is not the right one, the evidence does not support it strongly enough, or something else.
 */
export const REJECT_REASONS = [
  { value: "theme_incorrect", label: "Theme incorrect" },
  { value: "weak_evidence", label: "Evidence too weak" },
  { value: "other", label: "Other" },
] as const;

/** Reasons saved under earlier lists still show, under the nearest current label. */
const LEGACY_REASON: Record<string, string> = {
  wrong_label: "theme_incorrect",
  quote_does_not_support: "weak_evidence",
  not_accurate: "weak_evidence",
  not_said: "weak_evidence",
  too_strong: "other",
  wording: "other",
  not_priority: "other",
};

export function rejectReasonLabel(value: string | null): string | undefined {
  if (!value) return undefined;
  const v = LEGACY_REASON[value] ?? value;
  return REJECT_REASONS.find((r) => r.value === v)?.label;
}

export const isRejectReason = (v: string) => REJECT_REASONS.some((r) => r.value === v);

/** Sets (or clears, with status null) the counselor's review of one theme. Returns false if the theme is not theirs. */
export async function reviewTheme(
  client: PoolClient,
  counselorId: string,
  themeId: string,
  status: ReviewStatus | null,
  reason: string | null,
): Promise<boolean> {
  const { rows } = await client.query<{ session_id: string; student_id: string }>(
    `UPDATE themes t
        SET review_status = $2,
            review_reason = CASE WHEN $2 = 'rejected' THEN $3 ELSE NULL END,
            reviewed_at   = CASE WHEN $2 IS NULL THEN NULL ELSE now() END,
            review_auto   = false
       FROM sessions s
      WHERE t.id = $1 AND s.id = t.session_id
      RETURNING t.session_id, s.student_id`,
    [themeId, status, reason],
  );
  if (rows.length === 0) return false;
  await audit(client, counselorId, "review_theme", { studentId: rows[0].student_id, sessionId: rows[0].session_id });
  return true;
}

/** Accepts every theme of the session's current analysis that has not been reviewed yet. Returns how many it accepted. */
export async function acceptPendingThemes(client: PoolClient, counselorId: string, sessionId: string): Promise<number> {
  const { rows } = await client.query<{ student_id: string }>(
    `UPDATE themes t
        SET review_status = 'accepted', review_reason = NULL, reviewed_at = now(), review_auto = false
       FROM sessions s
      WHERE s.id = $1 AND t.analysis_run_id = s.current_analysis_run_id AND t.review_status IS NULL
      RETURNING s.student_id`,
    [sessionId],
  );
  if (rows.length > 0) await audit(client, counselorId, "review_theme", { studentId: rows[0].student_id, sessionId });
  return rows.length;
}

/**
 * Only a student's LATEST session needs review. Every earlier session's themes that are still waiting are accepted
 * automatically (and marked as automatic), so old sessions never leave an outstanding review behind. Called when a
 * session is added and when an analysis finishes. Returns how many themes it accepted.
 */
export async function autoAcceptEarlierSessions(client: PoolClient, counselorId: string, studentId: string): Promise<number> {
  const { rows } = await client.query<{ id: string }>(
    `WITH latest AS (
       SELECT id FROM sessions WHERE student_id = $1 ORDER BY session_date DESC, created_at DESC, id DESC LIMIT 1
     )
     UPDATE themes t
        SET review_status = 'accepted', review_reason = NULL, reviewed_at = now(), review_auto = true
       FROM sessions s
      WHERE s.student_id = $1 AND s.id <> (SELECT id FROM latest)
        AND t.analysis_run_id = s.current_analysis_run_id AND t.review_status IS NULL
      RETURNING t.id`,
    [studentId],
  );
  if (rows.length > 0) await audit(client, counselorId, "review_auto_accept", { studentId });
  return rows.length;
}

export interface ReviewQueueItem {
  sessionId: string;
  sessionDate: string;
  studentId: string;
  studentName: string;
  pending: number;
  total: number;
  themes: Array<{ title: string; review: ReviewStatus | null; sub_driver_id: string; other_label: string | null }>;
}

export interface ReviewQueue {
  items: ReviewQueueItem[];
  pendingTotal: number;
  accepted: number;
  rejected: number;
}

/** Sessions whose current analysis still has unreviewed themes, newest first, plus overall counts. */
export async function getReviewQueue(client: PoolClient): Promise<ReviewQueue> {
  const { rows } = await client.query<{
    session_id: string;
    session_date: string;
    student_id: string;
    student_name: string;
    pending: number;
    accepted: number;
    rejected: number;
    total: number;
    themes: Array<{ title: string; review: ReviewStatus | null; sub_driver_id: string; other_label: string | null }>;
  }>(
    `SELECT s.id AS session_id, to_char(s.session_date,'YYYY-MM-DD') AS session_date, st.id AS student_id, st.full_name AS student_name,
            count(*) FILTER (WHERE t.review_status IS NULL)::int AS pending,
            count(*) FILTER (WHERE t.review_status = 'accepted')::int AS accepted,
            count(*) FILTER (WHERE t.review_status = 'rejected')::int AS rejected,
            count(*)::int AS total,
            json_agg(json_build_object('title', t.title, 'review', t.review_status, 'sub_driver_id', t.sub_driver_id, 'other_label', t.other_label) ORDER BY t.position, t.id) AS themes
       FROM sessions s
       JOIN students st ON st.id = s.student_id
       JOIN themes t ON t.analysis_run_id = s.current_analysis_run_id
      GROUP BY s.id, st.id
      ORDER BY s.session_date DESC, s.created_at DESC`,
  );
  return {
    items: rows
      .filter((r) => r.pending > 0)
      .map((r) => ({ sessionId: r.session_id, sessionDate: r.session_date, studentId: r.student_id, studentName: r.student_name, pending: r.pending, total: r.total, themes: r.themes })),
    pendingTotal: rows.reduce((n, r) => n + r.pending, 0),
    accepted: rows.reduce((n, r) => n + r.accepted, 0),
    rejected: rows.reduce((n, r) => n + r.rejected, 0),
  };
}

/** Number of themes waiting for review, for the badge on the Review tab. */
export async function countPendingReviews(client: PoolClient): Promise<number> {
  const { rows } = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM themes t JOIN sessions s ON s.current_analysis_run_id = t.analysis_run_id WHERE t.review_status IS NULL`,
  );
  return rows[0].n;
}

/** The most recent session (other than this one) that still has themes waiting for review, or null. */
export async function getNextSessionToReview(client: PoolClient, excludeSessionId: string): Promise<ReviewQueueItem | null> {
  const queue = await getReviewQueue(client);
  return queue.items.find((i) => i.sessionId !== excludeSessionId) ?? null;
}
