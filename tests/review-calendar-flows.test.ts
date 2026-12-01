import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runAnalysisForSession } from "@/lib/analysis/run";
import { loadCriteria } from "@/lib/criteria";
import { withCounselor } from "@/lib/db";
import { createPastedSession, getSessionView } from "@/lib/data/sessions";
import { createAppointment, deleteAppointment, getCalendarItems, getUpcomingAppointments, todayPacific, updateAppointment } from "@/lib/data/appointments";
import { formatTime, isMonth, monthRange, prefillDate, shiftMonth } from "@/lib/data/calendar-format";
import { acceptPendingThemes, autoAcceptEarlierSessions, countPendingReviews, getNextSessionToReview, getReviewQueue, isRejectReason, REJECT_REASONS, rejectReasonLabel, reviewTheme } from "@/lib/data/reviews";
import { createStudent, getStudentView } from "@/lib/data/students";
import { displayOrder } from "@/components/RankedThemes";
import { MockLlmClient } from "@/lib/llm/mock";
import { FIXTURE_NAMES, loadFixture } from "./helpers/llm";
import { setupTestDb, type TestDb } from "./helpers/db";

// Flow tests for the home / review / calendar features. Fictional data only. Requires the local database: npm run db:up
const criteria = loadCriteria();
const fx = (prefix: string) => FIXTURE_NAMES.find((n) => n.startsWith(prefix))!;
let db: TestDb;
let A: string;
let B: string;

const as = <T>(id: string, fn: Parameters<typeof withCounselor<T>>[1]) => withCounselor(id, fn, db.app);
const student = (name: string) => ({
  full_name: name,
  school: "Stanford School of Engineering",
  degree_type: "masters" as const,
  program_of_study: "Fictional Studies",
  country_of_origin: "Nigeria",
  notes: "fictional",
});

async function addAnalyzed(counselor: string, studentId: string, date: string, fixture: string) {
  const sessionId = await as(counselor, (c) =>
    createPastedSession(c, {
      counselorId: counselor,
      studentId,
      sessionDate: date,
      utterances: loadFixture(fixture).map(({ speaker, text }) => ({ speaker, text })),
    }),
  );
  await runAnalysisForSession(counselor, sessionId, { llm: new MockLlmClient(), criteria, pool: db.app });
  return sessionId;
}

beforeAll(async () => {
  db = await setupTestDb();
});
afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  await db.reset();
  const mk = async (sub: string) =>
    (await db.admin.query("INSERT INTO counselors (cognito_sub,email,display_name) VALUES ($1,$2,$3) RETURNING id", [sub, `${sub}@example.test`, sub])).rows[0].id as string;
  A = await mk("a");
  B = await mk("b");
});

// ------------------------------------------------------------------ pure helpers

describe("calendar helpers", () => {
  it("formats times in 12-hour form, including midnight, noon and no time", () => {
    expect(formatTime("00:00")).toBe("12:00 AM");
    expect(formatTime("00:05")).toBe("12:05 AM");
    expect(formatTime("09:30")).toBe("9:30 AM");
    expect(formatTime("12:00")).toBe("12:00 PM");
    expect(formatTime("14:30")).toBe("2:30 PM");
    expect(formatTime("23:59")).toBe("11:59 PM");
    expect(formatTime(null)).toBe("");
    expect(formatTime("")).toBe("");
  });

  it("gives the first and last day of a month, including leap years and December", () => {
    expect(monthRange("2026-11")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(monthRange("2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(monthRange("2027-02")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
    expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });

  it("moves between months across year ends", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-11", 0)).toBe("2026-11");
    expect(shiftMonth("2026-11", 14)).toBe("2028-01");
  });

  it("accepts only real YYYY-MM values for the calendar address", () => {
    expect(isMonth("2026-11")).toBe(true);
    expect(isMonth("2026-12")).toBe(true);
    expect(isMonth("2026-13")).toBe(false);
    expect(isMonth("2026-00")).toBe(false);
    expect(isMonth("2026-1")).toBe(false);
    expect(isMonth("nov-2026")).toBe(false);
    expect(isMonth("")).toBe(false);
    expect(isMonth(undefined)).toBe(false);
  });

  it("uses Pacific time for 'today' (the day changes at 08:00 UTC in winter)", () => {
    expect(todayPacific(new Date("2026-12-01T07:59:00Z"))).toBe("2026-11-30");
    expect(todayPacific(new Date("2026-12-01T08:00:00Z"))).toBe("2026-12-01");
    expect(todayPacific(new Date("2026-12-16T07:59:00Z"))).toBe("2026-12-15");
  });

  it("pre-fills the Add session date only from a real date", () => {
    expect(prefillDate("2026-11-28")).toBe("2026-11-28");
    expect(prefillDate("2028-02-29")).toBe("2028-02-29");
    expect(prefillDate("2027-02-29")).toBeUndefined();
    expect(prefillDate("2026-13-01")).toBeUndefined();
    expect(prefillDate("2026-1-5")).toBeUndefined();
    expect(prefillDate("tomorrow")).toBeUndefined();
    expect(prefillDate("")).toBeUndefined();
    expect(prefillDate(undefined)).toBeUndefined();
  });

  it("keeps the reject list to three answers about the theme, and still shows reasons saved under earlier lists", () => {
    expect(REJECT_REASONS.map((r) => r.label)).toEqual(["Theme incorrect", "Evidence too weak", "Other"]);
    expect(rejectReasonLabel("theme_incorrect")).toBe("Theme incorrect");
    expect(rejectReasonLabel("wrong_label")).toBe("Theme incorrect");
    for (const old of ["quote_does_not_support", "not_accurate", "not_said", "weak_evidence"]) expect(rejectReasonLabel(old)).toBe("Evidence too weak");
    for (const old of ["too_strong", "wording", "not_priority"]) expect(rejectReasonLabel(old)).toBe("Other");
    expect(rejectReasonLabel(null)).toBeUndefined();
    expect(rejectReasonLabel("something_else")).toBeUndefined();
    expect(isRejectReason("wrong_label")).toBe(false); // old values can be shown but not chosen any more
    expect(isRejectReason("not_priority")).toBe(false);
  });

  it("knows the reject reasons and refuses anything else", () => {
    for (const r of REJECT_REASONS) expect(isRejectReason(r.value)).toBe(true);
    expect(isRejectReason("")).toBe(false);
    expect(isRejectReason("because")).toBe(false);
    expect(isRejectReason("THEME_INCORRECT")).toBe(false);
  });
});

// ------------------------------------------------------------------ review flow

describe("review flow", () => {
  it("keeps a reason only on a rejection (an accept never stores one)", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const sessionId = await addAnalyzed(A, ana, "2026-10-01", fx("01"));
    const t = (await as(A, (c) => getSessionView(c, A, sessionId)))!.themes[0];

    await as(A, (c) => reviewTheme(c, A, t.id, "accepted", "wrong_label"));
    const accepted = (await as(A, (c) => getSessionView(c, A, sessionId)))!.themes[0];
    expect(accepted).toMatchObject({ review_status: "accepted", review_reason: null });
  });

  it("moves a session out of the queue when all its themes are reviewed, and back when one is undone", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const sessionId = await addAnalyzed(A, ana, "2026-10-01", fx("01"));
    const themes = (await as(A, (c) => getSessionView(c, A, sessionId)))!.themes;

    expect((await as(A, (c) => getReviewQueue(c))).items.map((i) => i.sessionId)).toEqual([sessionId]);
    for (const t of themes) await as(A, (c) => reviewTheme(c, A, t.id, "accepted", null));

    const done = await as(A, (c) => getReviewQueue(c));
    expect(done.items).toEqual([]);
    expect(done).toMatchObject({ pendingTotal: 0, accepted: themes.length, rejected: 0 });
    expect(await as(A, (c) => countPendingReviews(c))).toBe(0);

    await as(A, (c) => reviewTheme(c, A, themes[0].id, null, null));
    const back = await as(A, (c) => getReviewQueue(c));
    expect(back.items).toHaveLength(1);
    expect(back.items[0]).toMatchObject({ sessionId, pending: 1, total: themes.length });
    expect(await as(A, (c) => countPendingReviews(c))).toBe(1);
  });

  it("lists the newest session first and totals across students; another counselor sees nothing", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const ben = await as(A, (c) => createStudent(c, A, student("Ben")));
    const s1 = await addAnalyzed(A, ana, "2026-10-01", fx("01"));
    const s2 = await addAnalyzed(A, ben, "2026-11-03", fx("04"));

    const queue = await as(A, (c) => getReviewQueue(c));
    expect(queue.items.map((i) => i.sessionId)).toEqual([s2, s1]);
    expect(queue.pendingTotal).toBe(queue.items.reduce((n, i) => n + i.pending, 0));
    expect(queue.items.map((i) => i.studentName)).toEqual(["Ben", "Ana"]);
    // each waiting theme says which sub-driver it was tagged with, so the list shows what is being accepted
    expect(queue.items.flatMap((i) => i.themes).every((t) => t.sub_driver_id.length > 0 && t.title.length > 0)).toBe(true);

    expect(await as(B, (c) => getReviewQueue(c))).toMatchObject({ items: [], pendingTotal: 0, accepted: 0, rejected: 0 });
    expect(await as(B, (c) => countPendingReviews(c))).toBe(0);
  });

  it("a re-run analysis starts review over: the old reviews do not count toward the new themes", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const sessionId = await addAnalyzed(A, ana, "2026-10-01", fx("01"));
    const themes = (await as(A, (c) => getSessionView(c, A, sessionId)))!.themes;
    await as(A, (c) => reviewTheme(c, A, themes[0].id, "accepted", null));
    expect(await as(A, (c) => countPendingReviews(c))).toBe(themes.length - 1);

    await runAnalysisForSession(A, sessionId, { llm: new MockLlmClient(), criteria, pool: db.app });
    const after = (await as(A, (c) => getSessionView(c, A, sessionId)))!.themes;
    expect(after.every((t) => t.review_status === null)).toBe(true);
    expect(await as(A, (c) => countPendingReviews(c))).toBe(after.length);
    expect(await as(A, (c) => getReviewQueue(c))).toMatchObject({ accepted: 0, rejected: 0 });
  });

  it("accepts all remaining themes at once, leaving earlier accepts and rejections as they were", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const sessionId = await addAnalyzed(A, ana, "2026-10-01", fx("01"));
    const themes = (await as(A, (c) => getSessionView(c, A, sessionId)))!.themes;
    expect(themes.length).toBeGreaterThanOrEqual(3);
    await as(A, (c) => reviewTheme(c, A, themes[0].id, "rejected", "other"));

    expect(await as(A, (c) => acceptPendingThemes(c, A, sessionId))).toBe(themes.length - 1);
    const after = (await as(A, (c) => getSessionView(c, A, sessionId)))!.themes;
    expect(after[0]).toMatchObject({ review_status: "rejected", review_reason: "other" });
    expect(after.slice(1).every((t) => t.review_status === "accepted")).toBe(true);
    expect(await as(A, (c) => countPendingReviews(c))).toBe(0);

    // nothing left: it does nothing the second time
    expect(await as(A, (c) => acceptPendingThemes(c, A, sessionId))).toBe(0);
  });

  it("accept all only touches the counselor's own session", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const sessionId = await addAnalyzed(A, ana, "2026-10-01", fx("01"));
    expect(await as(B, (c) => acceptPendingThemes(c, B, sessionId))).toBe(0);
    expect(await as(A, (c) => countPendingReviews(c))).toBeGreaterThan(0);
    expect(await as(A, (c) => acceptPendingThemes(c, A, "00000000-0000-4000-8000-000000000000"))).toBe(0);
  });

  it("points to the next session that still needs review, newest first, and to nothing when all are done", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const ben = await as(A, (c) => createStudent(c, A, student("Ben")));
    const cy = await as(A, (c) => createStudent(c, A, student("Cy")));
    const older = await addAnalyzed(A, ana, "2026-10-01", fx("01"));
    const newer = await addAnalyzed(A, ben, "2026-11-03", fx("04"));
    const mid = await addAnalyzed(A, cy, "2026-10-20", fx("02"));

    expect((await as(A, (c) => getNextSessionToReview(c, newer)))?.sessionId).toBe(mid); // not the one being viewed
    expect((await as(A, (c) => getNextSessionToReview(c, older)))?.sessionId).toBe(newer);
    await as(A, (c) => acceptPendingThemes(c, A, newer));
    await as(A, (c) => acceptPendingThemes(c, A, mid));
    expect((await as(A, (c) => getNextSessionToReview(c, older)))).toBeNull();
    expect((await as(A, (c) => getNextSessionToReview(c, newer)))?.sessionId).toBe(older);
    expect((await as(B, (c) => getNextSessionToReview(c, older)))).toBeNull();
  });

  it("tells the student page which recommendation themes were rejected (so they can be greyed out)", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const sessionId = await addAnalyzed(A, ana, "2026-10-01", fx("01"));
    const before = (await as(A, (c) => getStudentView(c, A, ana)))!;
    expect(before.latest!.recommendations.length).toBeGreaterThan(0);
    expect(before.latest!.recommendations.flatMap((r) => r.based_on).every((b) => b.review_status === null)).toBe(true);
    // each recommendation points to the theme cards it is based on by id (the page ties them with a matching letter)
    const ids = new Set(before.latest!.themes.map((t) => t.id));
    expect(before.latest!.recommendations.flatMap((r) => r.based_on).every((b) => ids.has(b.id))).toBe(true);
    expect(before.latest!.recommendations.flatMap((r) => r.based_on).every((b) => b.interpretation.length > 0)).toBe(true);

    for (const t of before.latest!.themes) await as(A, (c) => reviewTheme(c, A, t.id, "rejected", "wrong_label"));
    const after = (await as(A, (c) => getStudentView(c, A, ana)))!;
    expect(after.latest!.recommendations.every((r) => r.based_on.length === 0 || r.based_on.every((b) => b.review_status === "rejected"))).toBe(true);
    expect(sessionId).toBeTruthy();
  });

  it("returns false for a theme id that does not exist", async () => {
    expect(await as(A, (c) => reviewTheme(c, A, "00000000-0000-4000-8000-000000000000", "accepted", null))).toBe(false);
  });
});

// ------------------------------------------------------------------ appointments and calendar flow

describe("appointment and calendar flow", () => {
  it("includes both ends of the date range and lists same-day items in time order, sessions last", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const ben = await as(A, (c) => createStudent(c, A, student("Ben")));
    const cy = await as(A, (c) => createStudent(c, A, student("Cy")));
    await as(A, (c) => createAppointment(c, A, { studentId: ana, date: "2026-12-01", time: "15:00", note: "" })); // first day
    await as(A, (c) => createAppointment(c, A, { studentId: ben, date: "2026-12-01", time: "09:15", note: "" }));
    await as(A, (c) => createAppointment(c, A, { studentId: cy, date: "2026-12-31", time: "10:00", note: "" })); // last day
    await as(A, (c) => createAppointment(c, A, { studentId: cy, date: "2026-11-30", time: "10:00", note: "" })); // day before
    await as(A, (c) => createAppointment(c, A, { studentId: cy, date: "2027-01-01", time: "10:00", note: "" })); // day after
    await addAnalyzed(A, cy, "2026-12-01", fx("01")); // a session with no time on the first day

    const { from, to } = monthRange("2026-12");
    const items = await as(A, (c) => getCalendarItems(c, from, to));
    expect(items.map((i) => [i.date, i.kind, i.studentName, i.time])).toEqual([
      ["2026-12-01", "appointment", "Ben", "09:15"],
      ["2026-12-01", "appointment", "Ana", "15:00"],
      ["2026-12-01", "session", "Cy", null],
      ["2026-12-31", "appointment", "Cy", "10:00"],
    ]);
  });

  it("limits the upcoming list and starts from today (today included)", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    for (let d = 1; d <= 12; d++) {
      await as(A, (c) => createAppointment(c, A, { studentId: ana, date: `2026-12-${String(d).padStart(2, "0")}`, time: "10:00", note: "" }));
    }
    const list = await as(A, (c) => getUpcomingAppointments(c, "2026-12-03", 10));
    expect(list).toHaveLength(10);
    expect(list[0].date).toBe("2026-12-03");
    expect(list[9].date).toBe("2026-12-12");
    expect(await as(A, (c) => getUpcomingAppointments(c, "2026-12-13", 10))).toEqual([]);
  });

  it("an appointment turns into the session record only for the same student on the same day", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const ben = await as(A, (c) => createStudent(c, A, student("Ben")));
    await as(A, (c) => createAppointment(c, A, { studentId: ana, date: "2026-12-02", time: "10:00", note: "" }));
    await addAnalyzed(A, ben, "2026-12-02", fx("01")); // another student's session, same day
    const items = await as(A, (c) => getCalendarItems(c, "2026-12-01", "2026-12-31"));
    expect(items.map((i) => [i.kind, i.studentName]).sort()).toEqual([
      ["appointment", "Ana"],
      ["session", "Ben"],
    ]);
  });

  it("edits an appointment's date, time and note, keeps the student, and logs ids only", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const id = (await as(A, (c) => createAppointment(c, A, { studentId: ana, date: "2026-12-02", time: "10:00", note: "old" })))!;
    expect(await as(A, (c) => updateAppointment(c, A, id, { date: "2026-12-09", time: "15:30", note: "SECRETNOTE moved" }))).toBe(true);

    const cal = await as(A, (c) => getCalendarItems(c, "2026-12-01", "2026-12-31"));
    expect(cal).toHaveLength(1);
    expect(cal[0]).toMatchObject({ kind: "appointment", id, studentId: ana, date: "2026-12-09", time: "15:30", note: "SECRETNOTE moved" });

    const { rows } = await db.admin.query("SELECT * FROM audit_events WHERE action = 'appointment_updated'");
    expect(rows).toHaveLength(1);
    expect(rows[0].student_id).toBe(ana);
    expect(JSON.stringify(rows)).not.toContain("SECRETNOTE");
  });

  it("refuses to edit another counselor's appointment or one that is gone, and keeps the 500-character limit", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const id = (await as(A, (c) => createAppointment(c, A, { studentId: ana, date: "2026-12-02", time: "10:00", note: "keep" })))!;
    expect(await as(B, (c) => updateAppointment(c, B, id, { date: "2026-12-03", time: "09:00", note: "hijack" }))).toBe(false);
    expect((await as(A, (c) => getCalendarItems(c, "2026-12-01", "2026-12-31")))[0]).toMatchObject({ date: "2026-12-02", note: "keep" });
    expect(await as(A, (c) => updateAppointment(c, A, "00000000-0000-4000-8000-000000000000", { date: "2026-12-03", time: "09:00", note: "" }))).toBe(false);
    await expect(as(A, (c) => updateAppointment(c, A, id, { date: "2026-12-03", time: "09:00", note: "x".repeat(501) }))).rejects.toThrow();
  });

  it("an edited appointment moved onto a day the student has a session is replaced by that session on the calendar", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const id = (await as(A, (c) => createAppointment(c, A, { studentId: ana, date: "2026-12-02", time: "10:00", note: "" })))!;
    await addAnalyzed(A, ana, "2026-12-09", fx("01"));
    await as(A, (c) => updateAppointment(c, A, id, { date: "2026-12-09", time: "10:00", note: "" }));
    const cal = await as(A, (c) => getCalendarItems(c, "2026-12-01", "2026-12-31"));
    expect(cal.map((i) => i.kind)).toEqual(["session"]);
  });

  it("accepts a note of exactly 500 characters and refuses 501", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    expect(await as(A, (c) => createAppointment(c, A, { studentId: ana, date: "2026-12-02", time: "10:00", note: "x".repeat(500) }))).toBeTruthy();
    await expect(as(A, (c) => createAppointment(c, A, { studentId: ana, date: "2026-12-03", time: "10:00", note: "x".repeat(501) }))).rejects.toThrow();
  });

  it("refuses an appointment for a student id that does not exist", async () => {
    expect(await as(A, (c) => createAppointment(c, A, { studentId: "00000000-0000-4000-8000-000000000000", date: "2026-12-02", time: "10:00", note: "" }))).toBeNull();
  });
});

// ------------------------------------------------------------------ privacy

describe("audit trail for the new features", () => {
  it("records event names and ids only: never an appointment note, a theme reason or a student name", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Zebediah Quillfeather")));
    const sessionId = await addAnalyzed(A, ana, "2026-10-01", fx("01"));
    const t = (await as(A, (c) => getSessionView(c, A, sessionId)))!.themes[0];
    const id = await as(A, (c) => createAppointment(c, A, { studentId: ana, date: "2026-12-02", time: "10:00", note: "SECRETNOTE about housing" }));
    await as(A, (c) => reviewTheme(c, A, t.id, "rejected", "wrong_label"));
    await as(A, (c) => deleteAppointment(c, A, id!));

    const { rows } = await db.admin.query("SELECT * FROM audit_events WHERE action IN ('appointment_created','appointment_deleted','review_theme') ORDER BY created_at, id");
    expect(rows.map((r) => r.action).sort()).toEqual(["appointment_created", "appointment_deleted", "review_theme"]);
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain("SECRETNOTE");
    expect(dump).not.toContain("Quillfeather");
    expect(dump).not.toContain("wrong_label");
    for (const r of rows) expect(r.student_id).toBe(ana);
  });
});

// ------------------------------------------------------------------ only the latest session needs review

describe("auto-accept: only a student's latest session needs review", () => {
  const themesOf = async (counselor: string, sessionId: string) => (await as(counselor, (c) => getSessionView(c, counselor, sessionId)))!.themes;

  it("adding a newer session accepts the earlier session's waiting themes, marked as automatic, and keeps rejections", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const first = await addAnalyzed(A, ana, "2026-10-01", fx("01"));
    const before = await themesOf(A, first);
    await as(A, (c) => reviewTheme(c, A, before[0].id, "rejected", "other"));

    const second = await addAnalyzed(A, ana, "2026-11-01", fx("02"));

    const old = await themesOf(A, first);
    expect(old[0]).toMatchObject({ review_status: "rejected", review_reason: "other", review_auto: false }); // the counselor's own call stays
    expect(old.slice(1).every((t) => t.review_status === "accepted" && t.review_auto === true)).toBe(true);
    const latest = await themesOf(A, second);
    expect(latest.every((t) => t.review_status === null)).toBe(true); // the latest still needs review
    expect((await as(A, (c) => getReviewQueue(c))).items.map((i) => i.sessionId)).toEqual([second]);
  });

  it("starts when the session is added (before its analysis finishes) and is logged with ids only", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const first = await addAnalyzed(A, ana, "2026-10-01", fx("01"));
    await as(A, (c) =>
      createPastedSession(c, { counselorId: A, studentId: ana, sessionDate: "2026-11-01", utterances: loadFixture(fx("02")).map(({ speaker, text }) => ({ speaker, text })) }),
    );
    expect((await themesOf(A, first)).every((t) => t.review_status === "accepted")).toBe(true);
    const { rows } = await db.admin.query("SELECT * FROM audit_events WHERE action = 'review_auto_accept'");
    expect(rows).toHaveLength(1);
    expect(rows[0].student_id).toBe(ana);
  });

  it("a back-dated upload does not accept the newer session's themes", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const newest = await addAnalyzed(A, ana, "2026-11-01", fx("01"));
    const backdated = await addAnalyzed(A, ana, "2026-09-01", fx("02"));
    expect((await themesOf(A, newest)).every((t) => t.review_status === null)).toBe(true);
    expect((await themesOf(A, backdated)).every((t) => t.review_status === "accepted" && t.review_auto)).toBe(true);
  });

  it("re-running an earlier session does not bring its review back", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const first = await addAnalyzed(A, ana, "2026-10-01", fx("01"));
    await addAnalyzed(A, ana, "2026-11-01", fx("02"));
    await runAnalysisForSession(A, first, { llm: new MockLlmClient(), criteria, pool: db.app });
    const again = await themesOf(A, first);
    expect(again.length).toBeGreaterThan(0);
    expect(again.every((t) => t.review_status === "accepted" && t.review_auto)).toBe(true);
  });

  it("leaves other students and other counselors alone", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const ben = await as(A, (c) => createStudent(c, A, student("Ben")));
    const anaFirst = await addAnalyzed(A, ana, "2026-10-01", fx("01"));
    const benOnly = await addAnalyzed(A, ben, "2026-10-05", fx("02"));
    await addAnalyzed(A, ana, "2026-11-01", fx("04"));
    expect((await themesOf(A, anaFirst)).every((t) => t.review_status === "accepted")).toBe(true);
    expect((await themesOf(A, benOnly)).every((t) => t.review_status === null)).toBe(true);
    expect(await as(B, (c) => autoAcceptEarlierSessions(c, B, ana))).toBe(0);
  });

  it("a manual change afterwards is the counselor's own (no longer automatic)", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const first = await addAnalyzed(A, ana, "2026-10-01", fx("01"));
    await addAnalyzed(A, ana, "2026-11-01", fx("02"));
    const t = (await themesOf(A, first))[0];
    await as(A, (c) => reviewTheme(c, A, t.id, "rejected", "wrong_label"));
    expect((await themesOf(A, first))[0]).toMatchObject({ review_status: "rejected", review_auto: false });
    await as(A, (c) => reviewTheme(c, A, t.id, "accepted", null));
    expect((await themesOf(A, first))[0]).toMatchObject({ review_status: "accepted", review_auto: false });
  });

  it("does nothing for a student with a single session", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const only = await addAnalyzed(A, ana, "2026-10-01", fx("01"));
    expect(await as(A, (c) => autoAcceptEarlierSessions(c, A, ana))).toBe(0);
    expect((await themesOf(A, only)).every((t) => t.review_status === null)).toBe(true);
  });
});

// ------------------------------------------------------------------ recommendations follow the themes on screen

describe("recommendations follow the themes on screen", () => {
  it("displayOrder lists the first three grouped by domain, then the rest grouped the same way", () => {
    const items = [
      { id: "1", domainKey: "ext" },
      { id: "2", domainKey: "emo" },
      { id: "3", domainKey: "ext" },
      { id: "4", domainKey: "emo" },
      { id: "5", domainKey: "ext" },
    ];
    expect(displayOrder(items).map((i) => i.id)).toEqual(["1", "3", "2", "4", "5"]);
    expect(displayOrder<{ id: string; domainKey: string }>([]).map((i) => i.id)).toEqual([]);
    expect(displayOrder(items.slice(0, 2)).map((i) => i.id)).toEqual(["1", "2"]);
  });

  it("the student view returns the recommendations of every analyzed session, so a theme carried over from the earlier session keeps its own", async () => {
    const A1 = await as(A, (c) => createStudent(c, A, student("Ana")));
    const first = await addAnalyzed(A, A1, "2026-10-01", fx("01"));
    const second = await addAnalyzed(A, A1, "2026-11-01", fx("02"));
    const v = (await as(A, (c) => getStudentView(c, A, A1)))!;
    const firstThemes = (await as(A, (c) => getSessionView(c, A, first)))!.themes.map((t) => t.id);
    const secondThemes = (await as(A, (c) => getSessionView(c, A, second)))!.themes.map((t) => t.id);
    const covered = new Set(v.allRecommendations.flatMap((r) => r.based_on.map((b) => b.id)));
    // every theme of both sessions has a recommendation (the fake AI writes one per theme now)
    for (const id of [...firstThemes, ...secondThemes]) expect(covered.has(id)).toBe(true);
    // no theme is covered by two recommendations
    const all = v.allRecommendations.flatMap((r) => r.based_on.map((b) => b.id));
    expect(new Set(all).size).toBe(all.length);
  });
});
