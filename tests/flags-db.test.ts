import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runAnalysisForSession } from "@/lib/analysis/run";
import { loadCriteria } from "@/lib/criteria";
import { withCounselor } from "@/lib/db";
import { dismissFlag } from "@/lib/data/flags-db";
import { createPastedSession } from "@/lib/data/sessions";
import { createStudent, getStudentView } from "@/lib/data/students";
import { MockLlmClient } from "@/lib/llm/mock";
import { setupTestDb, type TestDb } from "./helpers/db";

// Requires the local database: npm run db:up
const criteria = loadCriteria();
let db: TestDb;
let A: string;
let B: string;
const as = <T>(id: string, fn: Parameters<typeof withCounselor<T>>[1]) => withCounselor(id, fn, db.app);
const who = (id: string, displayName: string) => ({ id, displayName });

const student = () => ({
  full_name: "Flag Test", school: "Stanford School of Law", degree_type: "masters" as const,
  program_of_study: "Fictional Studies", country_of_origin: "Fictionland", notes: "fictional",
});

async function addSession(counselor: string, studentId: string, date: string, studentLine: string) {
  const sessionId = await as(counselor, (c) =>
    createPastedSession(c, {
      counselorId: counselor, studentId, sessionDate: date,
      utterances: [
        { speaker: "counselor", text: "How have things been?" },
        { speaker: "student", text: studentLine },
      ],
    }),
  );
  await runAnalysisForSession(counselor, sessionId, { llm: new MockLlmClient(), criteria, pool: db.app });
  return sessionId;
}
const view = (counselor: string, studentId: string) => as(counselor, (c) => getStudentView(c, counselor, studentId));

beforeAll(async () => { db = await setupTestDb(); });
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.reset();
  const mk = async (sub: string) =>
    (await db.admin.query("INSERT INTO counselors (cognito_sub,email,display_name) VALUES ($1,$2,$3) RETURNING id", [sub, `${sub}@example.test`, sub])).rows[0].id as string;
  A = await mk("a");
  B = await mk("b");
});

const QUIET = "Classes are fine, nothing much to report.";
const ASSAULT = "Someone in my lab keeps touching me after I told him to stop.";
const HOUSING = "I was kicked out two days ago and I've been sleeping in the library.";

describe("crisis flags in the database", () => {
  it("saves a flag with its verified quote and shows it as an active card", async () => {
    const id = await as(A, (c) => createStudent(c, A, student()));
    await addSession(A, id, "2026-03-01", ASSAULT);
    const v = (await view(A, id))!;
    expect(v.flags.active).toHaveLength(1);
    expect(v.flags.active[0]).toMatchObject({ flag_type: "sexual_misconduct", group: 1 });
    expect(v.flags.active[0].sightings[0]).toMatchObject({ session_date: "2026-03-01" });
    expect(v.flags.active[0].sightings[0].quote).toContain("keeps touching me");
  });

  it("a session with no concern has no flags", async () => {
    const id = await as(A, (c) => createStudent(c, A, student()));
    await addSession(A, id, "2026-03-01", QUIET);
    expect((await view(A, id))!.flags).toEqual({ active: [], history: [] });
  });

  it("re-running an analysis replaces that session's flags instead of adding to them", async () => {
    const id = await as(A, (c) => createStudent(c, A, student()));
    const sessionId = await addSession(A, id, "2026-03-01", ASSAULT);
    await runAnalysisForSession(A, sessionId, { llm: new MockLlmClient(), criteria, pool: db.app });
    expect((await view(A, id))!.flags.active[0].sightings).toHaveLength(1);
  });

  it("dismissing a reporting concern needs a reason, saves the counselor's name and date, and keeps it in the history", async () => {
    const id = await as(A, (c) => createStudent(c, A, student()));
    await addSession(A, id, "2026-03-01", ASSAULT);

    const none = await as(A, (c) => dismissFlag(c, who(A, "Dee Counselor"), id, "sexual_misconduct", { reason: "", note: "", escalation_date: null }));
    expect(none).toMatchObject({ ok: false, code: "invalid" });
    expect((await view(A, id))!.flags.active).toHaveLength(1); // still there

    const ok = await as(A, (c) =>
      dismissFlag(c, who(A, "Dee Counselor"), id, "sexual_misconduct", { reason: "escalated", note: "Sent to the office", escalation_date: "2026-03-02" }),
    );
    expect(ok).toEqual({ ok: true });
    const v = (await view(A, id))!;
    expect(v.flags.active).toEqual([]);
    expect(v.flags.history[0].dismissal).toMatchObject({
      dismissed_by_name: "Dee Counselor", reason: "escalated", note: "Sent to the office", escalation_date: "2026-03-02",
    });
    expect(v.flags.history[0].dismissal!.dismissed_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // later session raises it again: a NEW card, and the old one stays in the history
    await addSession(A, id, "2026-03-20", ASSAULT);
    const again = (await view(A, id))!;
    expect(again.flags.active).toHaveLength(1);
    expect(again.flags.active[0].sightings.map((s) => s.session_date)).toEqual(["2026-03-20"]);
    expect(again.flags.history).toHaveLength(1);
  });

  it("a safety concern fades after two quiet sessions and can be dismissed early", async () => {
    const id = await as(A, (c) => createStudent(c, A, student()));
    await addSession(A, id, "2026-03-01", HOUSING);
    await addSession(A, id, "2026-03-10", QUIET);
    expect((await view(A, id))!.flags.active.map((c) => c.flag_type)).toEqual(["housing_insecurity"]);
    await addSession(A, id, "2026-03-20", QUIET);
    const v = (await view(A, id))!;
    expect(v.flags.active).toEqual([]);
    expect(v.flags.history[0]).toMatchObject({ flag_type: "housing_insecurity", status: "faded" });

    const id2 = await as(A, (c) => createStudent(c, A, student()));
    await addSession(A, id2, "2026-03-01", HOUSING);
    const early = await as(A, (c) => dismissFlag(c, who(A, "Dee Counselor"), id2, "housing_insecurity", { reason: "dismissed_early", note: "", escalation_date: null }));
    expect(early).toEqual({ ok: true });
    expect((await view(A, id2))!.flags.history[0].dismissal).toMatchObject({ reason: "dismissed_early", dismissed_by_name: "Dee Counselor" });
  });

  it("cannot dismiss a flag that is not active", async () => {
    const id = await as(A, (c) => createStudent(c, A, student()));
    await addSession(A, id, "2026-03-01", QUIET);
    const r = await as(A, (c) => dismissFlag(c, who(A, "Dee"), id, "self_harm", { reason: "dismissed_early", note: "", escalation_date: null }));
    expect(r).toMatchObject({ ok: false, code: "not_found" });
  });

  it("another counselor cannot see or dismiss the flag", async () => {
    const id = await as(A, (c) => createStudent(c, A, student()));
    await addSession(A, id, "2026-03-01", ASSAULT);
    expect(await view(B, id)).toBeNull();
    const r = await as(B, (c) => dismissFlag(c, who(B, "Eve"), id, "sexual_misconduct", { reason: "flagged_in_error", note: "", escalation_date: null }));
    expect(r).toMatchObject({ ok: false });
    expect((await view(A, id))!.flags.active).toHaveLength(1);
    const rows = await as(B, (c) => c.query("SELECT 1 FROM flag_sightings UNION ALL SELECT 1 FROM flag_dismissals"));
    expect(rows.rowCount).toBe(0);
  });

  it("deleting the student removes their flags and dismissals", async () => {
    const id = await as(A, (c) => createStudent(c, A, student()));
    await addSession(A, id, "2026-03-01", ASSAULT);
    await as(A, (c) => dismissFlag(c, who(A, "Dee"), id, "sexual_misconduct", { reason: "flagged_in_error", note: "", escalation_date: null }));
    await db.admin.query("DELETE FROM students WHERE id = $1", [id]);
    expect((await db.admin.query("SELECT 1 FROM flag_sightings")).rowCount).toBe(0);
    expect((await db.admin.query("SELECT 1 FROM flag_dismissals")).rowCount).toBe(0);
  });

  it("the database refuses a reporting dismissal without a note", async () => {
    const id = await as(A, (c) => createStudent(c, A, student()));
    await expect(
      db.admin.query(
        `INSERT INTO flag_dismissals (student_id, counselor_id, flag_type, reason, note, covers_through, dismissed_by_name)
         VALUES ($1,$2,'abuse_violence','other','', '2026-03-01','x')`,
        [id, A],
      ),
    ).rejects.toThrow();
  });
});
