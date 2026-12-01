import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runAnalysisForSession } from "@/lib/analysis/run";
import { loadCriteria } from "@/lib/criteria";
import { withCounselor } from "@/lib/db";
import { createPastedSession, getSessionView, swapSpeakers } from "@/lib/data/sessions";
import { createAppointment, deleteAppointment, getCalendarItems, getUpcomingAppointments } from "@/lib/data/appointments";
import { countPendingReviews, getReviewQueue, reviewTheme } from "@/lib/data/reviews";
import { createStudent, deleteStudent, getStudentView, listStudents, updateStudent } from "@/lib/data/students";
import { MockLlmClient } from "@/lib/llm/mock";
import { FIXTURE_NAMES, loadFixture } from "./helpers/llm";
import { setupTestDb, type TestDb } from "./helpers/db";

// Requires the local database: npm run db:up
const criteria = loadCriteria();
const fx = (prefix: string) => FIXTURE_NAMES.find((n) => n.startsWith(prefix))!;
let db: TestDb;
let A: string;
let B: string;

const as = <T>(id: string, fn: Parameters<typeof withCounselor<T>>[1]) => withCounselor(id, fn, db.app);
const student = (name: string, school = "Stanford School of Engineering", degree: "bachelors" | "masters" = "masters") => ({
  full_name: name,
  school,
  degree_type: degree,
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

describe("student list", () => {
  it("shows counts, last session, degree and program; filters by school and degree; sorts by last session", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana", "Stanford School of Law", "masters")));
    const ben = await as(A, (c) => createStudent(c, A, student("Ben", "Stanford Undergraduate", "bachelors")));
    await as(A, (c) => createStudent(c, A, student("Cy", "Stanford School of Law", "bachelors"))); // no sessions
    await addAnalyzed(A, ana, "2026-10-01", fx("01"));
    await addAnalyzed(A, ana, "2026-10-20", fx("02"));
    await addAnalyzed(A, ben, "2026-11-03", fx("04"));

    const desc = await as(A, (c) => listStudents(c, { sort: "desc" }));
    expect(desc.map((s) => s.full_name)).toEqual(["Ben", "Ana", "Cy"]); // no-session students last
    expect(desc.find((s) => s.full_name === "Ana")).toMatchObject({
      session_count: 2,
      last_session: "2026-10-20",
      degree_type: "masters",
      program_of_study: "Fictional Studies",
    });
    expect((await as(A, (c) => listStudents(c, { sort: "asc" }))).map((s) => s.full_name)).toEqual(["Ana", "Ben", "Cy"]);
    expect((await as(A, (c) => listStudents(c, { school: "Stanford School of Law" }))).map((s) => s.full_name).sort()).toEqual(["Ana", "Cy"]);
    expect((await as(A, (c) => listStudents(c, { degree: "bachelors" }))).map((s) => s.full_name).sort()).toEqual(["Ben", "Cy"]);
    expect((await as(A, (c) => listStudents(c, { degree: "masters" }))).map((s) => s.full_name)).toEqual(["Ana"]);
    expect((await as(A, (c) => listStudents(c, { school: "Stanford School of Law", degree: "bachelors" }))).map((s) => s.full_name)).toEqual(["Cy"]);
    expect(await as(A, (c) => listStudents(c, { school: "Stanford Undergraduate", degree: "masters" }))).toEqual([]);

    // filter by session count: Ana has 2, Ben has 1, Cy has none
    const names = async (sessions: string, extra = {}) =>
      (await as(A, (c) => listStudents(c, { sessions, ...extra }))).map((s) => s.full_name).sort();
    expect(await names("0")).toEqual(["Cy"]);
    expect(await names("1")).toEqual(["Ben"]);
    expect(await names("2")).toEqual(["Ana"]);
    expect(await names("3plus")).toEqual([]);
    await addAnalyzed(A, ana, "2026-10-25", fx("05")); // Ana now has 3
    expect(await names("3plus")).toEqual(["Ana"]);
    expect(await names("2")).toEqual([]);
    expect(await names("0", { school: "Stanford School of Law" })).toEqual(["Cy"]);
    expect(await names("1", { school: "Stanford School of Law" })).toEqual([]);
    expect(await names("nonsense")).toEqual([]); // unknown values match nothing rather than everything
  });

  it("edits a student's details (not the notes) for the owner only, and logs ids only", async () => {
    const id = await as(A, (c) => createStudent(c, A, student("Ana")));
    const edit = { full_name: "Zebediah Quillfeather", school: "Stanford School of Law", degree_type: "doctorate" as const, program_of_study: "Public Policy", country_of_origin: "Kenya" };
    expect(await as(A, (c) => updateStudent(c, A, id, edit))).toBe(true);
    const v = (await as(A, (c) => getStudentView(c, A, id)))!.student;
    expect(v).toMatchObject({ full_name: "Zebediah Quillfeather", school: "Stanford School of Law", degree_type: "doctorate", program_of_study: "Public Policy", country_of_origin: "Kenya" });
    const notes = await db.admin.query("SELECT notes FROM students WHERE id = $1", [id]);
    expect(notes.rows[0].notes).toBe("fictional"); // untouched

    expect(await as(B, (c) => updateStudent(c, B, id, { ...edit, full_name: "Hijacked" }))).toBe(false);
    expect((await as(A, (c) => getStudentView(c, A, id)))!.student.full_name).toBe("Zebediah Quillfeather");

    const { rows } = await db.admin.query("SELECT * FROM audit_events WHERE action = 'student_updated'");
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain("Quillfeather");
    expect(rows[0].student_id).toBe(id);
  });

  it("refuses an edit to a degree the database does not allow", async () => {
    const id = await as(A, (c) => createStudent(c, A, student("Ana")));
    await expect(as(A, (c) => updateStudent(c, A, id, { full_name: "Ana", school: "Stanford School of Law", degree_type: "phd" as never, program_of_study: "x", country_of_origin: "x" }))).rejects.toThrow();
  });

  it("accepts a doctorate student and shows its label", async () => {
    const id = await as(A, (c) => createStudent(c, A, { ...student("Dara"), degree_type: "doctorate" }));
    const v = await as(A, (c) => getStudentView(c, A, id));
    expect(v!.student.degree_type).toBe("doctorate");
  });

  it("the database only accepts bachelors, masters or doctorate", async () => {
    await expect(
      db.admin.query(
        `INSERT INTO students (counselor_id, full_name, school, degree_type, program_of_study, country_of_origin)
         VALUES ($1,'x','Stanford School of Law','phd','x','x')`,
        [A],
      ),
    ).rejects.toThrow(/degree_type/);
  });

  it("only lists the signed-in counselor's students", async () => {
    await as(A, (c) => createStudent(c, A, student("Mine")));
    await as(B, (c) => createStudent(c, B, student("Theirs")));
    expect((await as(A, (c) => listStudents(c))).map((s) => s.full_name)).toEqual(["Mine"]);
    expect((await as(B, (c) => listStudents(c))).map((s) => s.full_name)).toEqual(["Theirs"]);
  });
});

describe("student page data", () => {
  it("builds the latest profile with ordered themes and recommendations", async () => {
    const id = await as(A, (c) => createStudent(c, A, student("Dee")));
    await addAnalyzed(A, id, "2026-10-14", fx("01")); // loneliness, homesickness, career, self-advocacy
    await addAnalyzed(A, id, "2026-11-04", fx("03")); // roommate conflict, loneliness, financial strain, ...

    const v = (await as(A, (c) => getStudentView(c, A, id)))!;
    expect(v.sessions.map((s) => s.session_date)).toEqual(["2026-11-04", "2026-10-14"]);
    expect(v.latest!.session_date).toBe("2026-11-04");
    expect(v.processingStatus).toBeNull();

    // themes keep the order the analysis produced
    expect(v.latest!.themes.map((t) => t.sub_driver_id)).toEqual([
      "interpersonal_conflict",
      "loneliness",
      "financial_strain",
    ]);
    // recommendations: most important first, linked to real themes, and "changes" saved with the run
    expect(v.latest!.recommendations.map((r) => r.topic)).toEqual([
      "Explore what is making home feel hard",
      "Explore the rent pressure together",
    ]);
    expect(v.latest!.recommendations[0].based_on.length).toBeGreaterThan(0);
    expect(v.latest!.changes.some((c) => c.includes("Financial strain came up this session but not before"))).toBe(true);
    // each theme has quotes that link to a line
    for (const t of v.latest!.themes) expect(t.evidence.length).toBeGreaterThan(0);
  });

  it("moves themes to Past after two sessions without them, and back when they return", async () => {
    const id = await as(A, (c) => createStudent(c, A, student("Past")));
    await addAnalyzed(A, id, "2026-09-01", fx("01"));
    await addAnalyzed(A, id, "2026-10-01", fx("03"));
    let v = (await as(A, (c) => getStudentView(c, A, id)))!;
    expect(v.pastThemes).toEqual([]); // two sessions: everything is current

    await addAnalyzed(A, id, "2026-11-01", fx("03"));
    v = (await as(A, (c) => getStudentView(c, A, id)))!;
    const current = v.currentThemes.map((t) => t.sub_driver_id);
    const first = loadFixture(fx("01")); // sanity: fixture exists
    expect(first.length).toBeGreaterThan(0);
    expect(current).toContain("loneliness");
    expect(v.currentThemes[0].session_date).toBe("2026-11-01"); // latest session's themes lead
    expect(v.pastThemes.length).toBeGreaterThan(0);
    for (const p of v.pastThemes) {
      expect(current).not.toContain(p.theme.sub_driver_id);
      expect(p.last_raised_date).toBe("2026-09-01");
      expect(p.session_count).toBe(1);
      expect(p.theme.evidence.length).toBeGreaterThan(0); // its quote comes with it
    }

    // the same themes raised again later: they come back to current and their Past entries are gone
    await addAnalyzed(A, id, "2026-12-01", fx("01"));
    v = (await as(A, (c) => getStudentView(c, A, id)))!;
    expect(v.pastThemes).toEqual([]);
  });

  it("shows no latest analysis for a student whose only session has not been analysed", async () => {
    const id = await as(A, (c) => createStudent(c, A, student("Eli")));
    await as(A, (c) =>
      createPastedSession(c, { counselorId: A, studentId: id, sessionDate: "2026-11-01", utterances: [{ speaker: "student", text: "Hi." }] }),
    );
    const v = (await as(A, (c) => getStudentView(c, A, id)))!;
    expect(v.latest).toBeNull();
    expect(v.processingStatus).toBe("transcribed"); // analysis is queued
  });

  it("returns null for another counselor's student", async () => {
    const id = await as(A, (c) => createStudent(c, A, student("Private")));
    expect(await as(B, (c) => getStudentView(c, B, id))).toBeNull();
  });
});

describe("session page data and swap speakers", () => {
  it("swap speakers flips every stored label, and swapping twice restores them", async () => {
    const id = await as(A, (c) => createStudent(c, A, student("Fay")));
    const sessionId = await as(A, (c) =>
      createPastedSession(c, {
        counselorId: A,
        studentId: id,
        sessionDate: "2026-11-01",
        utterances: [
          { speaker: "counselor", text: "How are you?" },
          { speaker: "student", text: "Tired." },
          { speaker: "counselor", text: "Tell me more." },
        ],
      }),
    );
    const speakers = async () => (await as(A, (c) => getSessionView(c, A, sessionId)))!.utterances.map((u) => u.speaker);
    expect(await speakers()).toEqual(["counselor", "student", "counselor"]);
    expect(await as(A, (c) => swapSpeakers(c, A, sessionId))).toBe(true);
    expect(await speakers()).toEqual(["student", "counselor", "student"]);
    await as(A, (c) => swapSpeakers(c, A, sessionId));
    expect(await speakers()).toEqual(["counselor", "student", "counselor"]);
  });

  it("another counselor can neither swap nor view the session", async () => {
    const id = await as(A, (c) => createStudent(c, A, student("Gus")));
    const sessionId = await as(A, (c) =>
      createPastedSession(c, { counselorId: A, studentId: id, sessionDate: "2026-11-01", utterances: [{ speaker: "student", text: "Hi." }] }),
    );
    expect(await as(B, (c) => swapSpeakers(c, B, sessionId))).toBe(false);
    expect(await as(B, (c) => getSessionView(c, B, sessionId))).toBeNull();
    expect((await as(A, (c) => getSessionView(c, A, sessionId)))!.utterances[0].speaker).toBe("student");
  });

  it("swapping speakers leaves the analysis to be re-run, and a re-run uses the new labels", async () => {
    const id = await as(A, (c) => createStudent(c, A, student("Hal")));
    const sessionId = await addAnalyzed(A, id, "2026-11-01", fx("01"));
    const before = (await as(A, (c) => getSessionView(c, A, sessionId)))!;
    expect(before.themes.length).toBeGreaterThan(0);

    await as(A, (c) => swapSpeakers(c, A, sessionId));
    // flipped labels: the old quotes now sit on "counselor" lines, so a verified re-run finds nothing from the mock
    const out = await runAnalysisForSession(A, sessionId, { llm: new MockLlmClient(), criteria, pool: db.app });
    expect(out.status).toBe("complete");
    const after = (await as(A, (c) => getSessionView(c, A, sessionId)))!;
    expect(after.run!.id).not.toBe(before.run!.id);
    expect(after.themes.length).toBeLessThan(before.themes.length);
  });
});

describe("delete student and audit events", () => {
  it("deletes the student with sessions, transcripts and analyses, and keeps the audit rows without names", async () => {
    const id = await as(A, (c) => createStudent(c, A, student("Ivy Fictional")));
    const sessionId = await addAnalyzed(A, id, "2026-11-01", fx("02"));
    await as(A, (c) => getStudentView(c, A, id));
    await as(A, (c) => getSessionView(c, A, sessionId));

    expect(await as(A, (c) => deleteStudent(c, A, id))).toBe(true);
    for (const t of ["students", "sessions", "utterances", "analysis_runs", "themes", "theme_evidence", "recommendations"]) {
      expect((await db.admin.query(`SELECT 1 FROM ${t}`)).rowCount, t).toBe(0);
    }
    const audit = (await db.admin.query("SELECT action, student_id, session_id FROM audit_events ORDER BY created_at, id")).rows;
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(["student_created", "session_created", "view_student", "view_session", "delete_student"]),
    );
    expect(audit.every((a) => a.student_id === null && a.session_id === null)).toBe(true); // links cleared with the rows
    expect(JSON.stringify(audit)).not.toContain("Ivy"); // names never go in audit events
  });

  it("cannot delete another counselor's student", async () => {
    const id = await as(A, (c) => createStudent(c, A, student("Jo")));
    expect(await as(B, (c) => deleteStudent(c, B, id))).toBe(false);
    expect((await db.admin.query("SELECT 1 FROM students")).rowCount).toBe(1);
  });

  it("writes audit events for create, view and re-run, using fixed action names only", async () => {
    const id = await as(A, (c) => createStudent(c, A, student("Kit")));
    const sessionId = await addAnalyzed(A, id, "2026-11-01", fx("01"));
    await as(A, (c) => getStudentView(c, A, id));
    await as(A, (c) => getSessionView(c, A, sessionId));
    const actions = (await db.admin.query("SELECT DISTINCT action FROM audit_events")).rows.map((r) => r.action).sort();
    expect(actions).toEqual(["session_created", "student_created", "view_session", "view_student"]);
    expect((await db.admin.query("SELECT 1 FROM audit_events WHERE counselor_id <> $1", [A])).rowCount).toBe(0);
  });
});

describe("theme review", () => {
  it("accepts, rejects with a reason, clears, and only for the owner", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const sessionId = await addAnalyzed(A, ana, "2026-10-01", fx("01"));
    const view = await as(A, (c) => getSessionView(c, A, sessionId));
    const [t1, t2] = view!.themes;
    expect(view!.themes.every((t) => t.review_status === null)).toBe(true);

    const total = view!.themes.length;
    expect(await as(A, (c) => countPendingReviews(c))).toBe(total);

    expect(await as(A, (c) => reviewTheme(c, A, t1.id, "accepted", null))).toBe(true);
    expect(await as(A, (c) => reviewTheme(c, A, t2.id, "rejected", "wrong_label"))).toBe(true);
    const after = await as(A, (c) => getSessionView(c, A, sessionId));
    expect(after!.themes[0].review_status).toBe("accepted");
    expect(after!.themes[1]).toMatchObject({ review_status: "rejected", review_reason: "wrong_label" });
    expect(await as(A, (c) => countPendingReviews(c))).toBe(total - 2);

    const queue = await as(A, (c) => getReviewQueue(c));
    expect(queue).toMatchObject({ accepted: 1, rejected: 1, pendingTotal: total - 2 });

    // clearing removes the reason too
    await as(A, (c) => reviewTheme(c, A, t2.id, null, null));
    const cleared = await as(A, (c) => getSessionView(c, A, sessionId));
    expect(cleared!.themes[1]).toMatchObject({ review_status: null, review_reason: null });

    // another counselor cannot review it
    expect(await as(B, (c) => reviewTheme(c, B, t1.id, "rejected", "other"))).toBe(false);
    const still = await as(A, (c) => getSessionView(c, A, sessionId));
    expect(still!.themes[0].review_status).toBe("accepted");
  });

  it("rejects a status the database does not allow", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const sessionId = await addAnalyzed(A, ana, "2026-10-01", fx("01"));
    const view = await as(A, (c) => getSessionView(c, A, sessionId));
    await expect(as(A, (c) => reviewTheme(c, A, view!.themes[0].id, "maybe" as never, null))).rejects.toThrow();
  });
});

describe("appointments and calendar", () => {
  it("creates, lists, hides once a session exists the same day, and cancels", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const ben = await as(A, (c) => createStudent(c, A, student("Ben")));
    const a1 = await as(A, (c) => createAppointment(c, A, { studentId: ana, date: "2026-12-02", time: "10:00", note: "intake" }));
    await as(A, (c) => createAppointment(c, A, { studentId: ben, date: "2026-12-01", time: "14:30", note: "" }));
    expect(a1).toBeTruthy();

    const upcoming = await as(A, (c) => getUpcomingAppointments(c, "2026-11-30"));
    expect(upcoming.map((u) => [u.studentName, u.date, u.time])).toEqual([
      ["Ben", "2026-12-01", "14:30"],
      ["Ana", "2026-12-02", "10:00"],
    ]);
    expect((await as(A, (c) => getUpcomingAppointments(c, "2026-12-02"))).map((u) => u.studentName)).toEqual(["Ana"]);

    // a session on the same day for the same student replaces the appointment on the calendar
    await addAnalyzed(A, ana, "2026-12-02", fx("01"));
    const cal = await as(A, (c) => getCalendarItems(c, "2026-12-01", "2026-12-31"));
    expect(cal.map((i) => [i.kind, i.studentName, i.date])).toEqual([
      ["appointment", "Ben", "2026-12-01"],
      ["session", "Ana", "2026-12-02"],
    ]);
    expect(cal[1].themes!.length).toBeGreaterThan(0);
    // the calendar names each theme by its sub-driver, not by the AI's headline
    expect(cal[1].themes!.every((t) => typeof t.label === 'string' && t.label.length > 0 && !/\(mock\)/.test(t.label))).toBe(true);
    expect((await as(A, (c) => getUpcomingAppointments(c, "2026-11-30"))).map((u) => u.studentName)).toEqual(["Ben"]);

    expect(await as(A, (c) => deleteAppointment(c, A, a1!))).toBe(true);
    expect(await as(A, (c) => deleteAppointment(c, A, a1!))).toBe(false);
  });

  it("keeps appointments private to the counselor and refuses another counselor's student", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    const id = await as(A, (c) => createAppointment(c, A, { studentId: ana, date: "2026-12-02", time: "10:00", note: "" }));
    expect(await as(B, (c) => getCalendarItems(c, "2026-12-01", "2026-12-31"))).toEqual([]);
    expect(await as(B, (c) => deleteAppointment(c, B, id!))).toBe(false);
    expect(await as(B, (c) => createAppointment(c, B, { studentId: ana, date: "2026-12-03", time: "09:00", note: "" }))).toBeNull();
  });

  it("is removed with the student", async () => {
    const ana = await as(A, (c) => createStudent(c, A, student("Ana")));
    await as(A, (c) => createAppointment(c, A, { studentId: ana, date: "2026-12-02", time: "10:00", note: "" }));
    await as(A, (c) => deleteStudent(c, A, ana));
    expect(await as(A, (c) => getCalendarItems(c, "2026-12-01", "2026-12-31"))).toEqual([]);
  });
});
