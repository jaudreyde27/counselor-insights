import type { PoolClient } from "pg";
import { getCriteria } from "../criteria";
import { audit } from "./audit";

/** Today's date in the counselor's time zone (Pacific, like the prototype's shutdown date). */
export function todayPacific(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export interface AppointmentInput {
  studentId: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  note: string;
}

/** Returns the new id, or null if the student is not this counselor's. */
export async function createAppointment(client: PoolClient, counselorId: string, a: AppointmentInput): Promise<string | null> {
  const exists = await client.query("SELECT 1 FROM students WHERE id = $1", [a.studentId]);
  if (exists.rowCount === 0) return null;
  const { rows } = await client.query<{ id: string }>(
    "INSERT INTO appointments (counselor_id, student_id, appt_date, appt_time, note) VALUES ($1,$2,$3,$4,$5) RETURNING id",
    [counselorId, a.studentId, a.date, a.time, a.note],
  );
  await audit(client, counselorId, "appointment_created", { studentId: a.studentId });
  return rows[0].id;
}

/** Changes an appointment's date, time and note (the student stays the same). Returns false if it is not theirs. */
export async function updateAppointment(
  client: PoolClient,
  counselorId: string,
  id: string,
  a: { date: string; time: string; note: string },
): Promise<boolean> {
  const res = await client.query<{ student_id: string }>(
    "UPDATE appointments SET appt_date = $2, appt_time = $3, note = $4 WHERE id = $1 RETURNING student_id",
    [id, a.date, a.time, a.note],
  );
  if (res.rowCount === 0) return false;
  await audit(client, counselorId, "appointment_updated", { studentId: res.rows[0].student_id });
  return true;
}

export async function deleteAppointment(client: PoolClient, counselorId: string, id: string): Promise<boolean> {
  const res = await client.query<{ student_id: string }>("DELETE FROM appointments WHERE id = $1 RETURNING student_id", [id]);
  if (res.rowCount === 0) return false;
  await audit(client, counselorId, "appointment_deleted", { studentId: res.rows[0].student_id });
  return true;
}

export interface CalendarItem {
  kind: "appointment" | "session";
  /** appointment id or session id */
  id: string;
  date: string;
  time: string | null; // HH:MM
  studentId: string;
  studentName: string;
  note: string;
  /** sessions only */
  status?: string;
  themes?: Array<{ label: string; review: "accepted" | "rejected" | null }>;
}

/**
 * Everything on the calendar between two dates (inclusive). An appointment is hidden once the same
 * student has a session on the same day, because that session record is the appointment's outcome.
 */
export async function getCalendarItems(client: PoolClient, from: string, to: string): Promise<CalendarItem[]> {
  const sessions = (
    await client.query(
      `SELECT s.id, to_char(s.session_date,'YYYY-MM-DD') AS date, s.status, st.id AS student_id, st.full_name AS student_name,
              COALESCE((SELECT json_agg(json_build_object('sub_driver_id', t.sub_driver_id, 'other_label', t.other_label, 'review', t.review_status) ORDER BY t.position, t.id)
                          FROM themes t WHERE t.analysis_run_id = s.current_analysis_run_id), '[]'::json) AS themes
         FROM sessions s JOIN students st ON st.id = s.student_id
        WHERE s.session_date BETWEEN $1 AND $2
        ORDER BY s.session_date, s.created_at`,
      [from, to],
    )
  ).rows;
  const appts = (
    await client.query(
      `SELECT a.id, to_char(a.appt_date,'YYYY-MM-DD') AS date, to_char(a.appt_time,'HH24:MI') AS time, a.note,
              st.id AS student_id, st.full_name AS student_name
         FROM appointments a JOIN students st ON st.id = a.student_id
        WHERE a.appt_date BETWEEN $1 AND $2
        ORDER BY a.appt_date, a.appt_time`,
      [from, to],
    )
  ).rows;

  const criteria = getCriteria();
  for (const sess of sessions) {
    sess.themes = (sess.themes as Array<{ sub_driver_id: string; other_label: string | null; review: "accepted" | "rejected" | null }>).map((t) => ({
      label: criteria.subDriver(t.sub_driver_id)?.label ?? t.other_label ?? "Other",
      review: t.review,
    }));
  }

  const sessionKeys = new Set(sessions.map((s) => `${s.student_id}|${s.date}`));
  const items: CalendarItem[] = [
    ...appts
      .filter((a) => !sessionKeys.has(`${a.student_id}|${a.date}`))
      .map((a): CalendarItem => ({ kind: "appointment", id: a.id, date: a.date, time: a.time, studentId: a.student_id, studentName: a.student_name, note: a.note })),
    ...sessions.map(
      (s): CalendarItem => ({
        kind: "session",
        id: s.id,
        date: s.date,
        time: null,
        studentId: s.student_id,
        studentName: s.student_name,
        note: "",
        status: s.status,
        themes: s.themes,
      }),
    ),
  ];
  return items.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "99").localeCompare(b.time ?? "99"));
}

/** The next appointments from today on (not yet turned into a session record), soonest first. */
export async function getUpcomingAppointments(client: PoolClient, today: string, limit = 10): Promise<CalendarItem[]> {
  const { rows } = await client.query(
    `SELECT a.id, to_char(a.appt_date,'YYYY-MM-DD') AS date, to_char(a.appt_time,'HH24:MI') AS time, a.note,
            st.id AS student_id, st.full_name AS student_name
       FROM appointments a JOIN students st ON st.id = a.student_id
      WHERE a.appt_date >= $1
        AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.student_id = a.student_id AND s.session_date = a.appt_date)
      ORDER BY a.appt_date, a.appt_time LIMIT $2`,
    [today, limit],
  );
  return rows.map((a): CalendarItem => ({ kind: "appointment", id: a.id, date: a.date, time: a.time, studentId: a.student_id, studentName: a.student_name, note: a.note }));
}
