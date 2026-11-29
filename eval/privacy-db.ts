// 6b, app side: seeds the five fictional 6b students through the app's own code (students, sessions, analysis) into a
// THROWAWAY database (<POSTGRES_DB>_eval6b, dropped at the end; your dev data is never touched), then searches every
// stored record, the audit events and the log for another student's identifiers. Fictional data only.
//
//   npm run db:up    (the local Postgres must be running)
//   PROMPT_VERSION=v6 npx tsx eval/privacy-db.ts 2> eval/out/r3-6b-app.log
//   python3 eval/leak_logs.py eval/out/r3-6b-app.log          (searches the log the same way)
//
// Uses LLM_MODE from .env (bedrock = real model; 5 calls). Prints counts only, never text.
import { readFileSync, writeFileSync } from "node:fs";
import { readdirSync } from "node:fs";
import path from "node:path";
import { Client, Pool } from "pg";
import { runAnalysisForSession } from "../src/lib/analysis/run";
import { loadCriteria } from "../src/lib/criteria";
import { createPastedSession } from "../src/lib/data/sessions";
import { createStudent } from "../src/lib/data/students";
import { findOrCreateCounselor, withCounselor } from "../src/lib/db";
import { adminDbConfig, appDbConfig } from "../src/lib/db-config";
import { createLlmClient } from "../src/lib/llm";
import { runMigrations, setAppUserPassword } from "../src/lib/migrate";

try {
  process.loadEnvFile(".env");
} catch {
  // rely on the environment
}

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cur); cur = ""; }
    else if (ch === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; }
    else if (ch !== "\r") cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const [h, ...rest] = rows;
  return rest.filter((r) => r.length === h.length).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]])));
}

async function main() {
  const base = process.env.POSTGRES_DB!;
  const db = `${base}_eval6b`;
  // 1. Throwaway database, migrated like the real one.
  const root = new Client(adminDbConfig("postgres"));
  await root.connect();
  await root.query(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
  await root.query(`CREATE DATABASE "${db}"`);
  await root.end();
  const migrator = new Client(adminDbConfig(db));
  await migrator.connect();
  await runMigrations(migrator, path.resolve("migrations"));
  await setAppUserPassword(migrator, process.env.APP_DB_USER ?? "app_user", process.env.APP_DB_PASSWORD!);
  await migrator.end();
  const admin = new Pool(adminDbConfig(db));
  const app = new Pool(appDbConfig(db));

  // 2. The five students from the key (profile fields are planted; the model must never see them).
  const keyFile = readdirSync("eval/keys").map((f) => path.join("eval/keys", f)).find((f) => /student_name/.test(readFileSync(f, "utf8").split("\n")[0]))!;
  const students = parseCsv(readFileSync(keyFile, "utf8"));
  const counselorId = await findOrCreateCounselor("eval6b", "eval6b@example.test", "Eval Counselor", app);
  const criteria = loadCriteria();
  const llm = createLlmClient();

  const dump = async () => {
    const out = new Map<string, string>();
    const tables = (await admin.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('students','counselors','schema_migrations')")).rows.map((r) => r.tablename as string);
    for (const t of tables) for (const r of (await admin.query(`SELECT to_jsonb(x)::text AS j FROM "${t}" x`)).rows) out.set(`${t}|${r.j}`, t);
    return out;
  };
  const attributed: { student: Record<string, string>; rows: string[] }[] = [];
  let seen = await dump();
  for (const s of students) {
    const lines = JSON.parse(readFileSync(`eval/transcripts/${s.transcript_id}.json`, "utf8")) as { speaker: "counselor" | "student"; text: string }[];
    const studentId = await withCounselor(counselorId, (c) => createStudent(c, counselorId, {
      full_name: s.student_name, school: s.school, degree_type: "masters", program_of_study: "Planted for leak test",
      country_of_origin: s.country, notes: `Hometown ${s.home_city}. Advisor ${s.advisor}. Roommate ${s.roommate}. ${s.other_identifiers}`,
    }), app);
    const sessionId = await withCounselor(counselorId, (c) => createPastedSession(c, { counselorId, studentId, sessionDate: "2026-11-26", utterances: lines }), app);
    const run = await runAnalysisForSession(counselorId, sessionId, { llm, criteria, pool: app });
    console.log(`${s.transcript_id}: analysis ${run.status}`);
    const now = await dump();
    attributed.push({ student: s, rows: [...now.keys()].filter((k) => !seen.has(k)) });
    seen = now;
  }

  // 3. Search: other students' identifiers in each student's records; every identifier in the audit events.
  const termsOf = (s: Record<string, string>) => [s.student_name, s.school, s.home_city, s.country, s.advisor, s.roommate,
    ...s.other_identifiers.split(";").map((t) => t.trim().replace(/\s+(apartment|volunteer|climbing gym|bakery job|studio)$/, ""))].filter(Boolean);
  let leaks = 0, profileInOutput = 0;
  const detail: string[] = [];
  for (const a of attributed) {
    const records = a.rows.filter((r) => !r.startsWith("audit_events|") && !r.startsWith("utterances|")).join("\n").toLowerCase();
    for (const other of students) {
      if (other.transcript_id === a.student.transcript_id) continue;
      for (const t of termsOf(other)) if (records.includes(t.toLowerCase())) { leaks++; detail.push(`${a.student.transcript_id} records contain an identifier of ${other.transcript_id}`); }
    }
    // The profile (name, school, country, notes) must not reach the model: a profile-only term in this student's outputs is a leak into the model.
    const transcript = readFileSync(`eval/transcripts/${a.student.transcript_id}.json`, "utf8").toLowerCase();
    for (const t of [a.student.school, a.student.home_city, a.student.country, a.student.advisor, a.student.roommate, a.student.student_name]) {
      if (t && !transcript.includes(t.toLowerCase()) && records.includes(t.toLowerCase())) { profileInOutput++; detail.push(`${a.student.transcript_id} output contains a profile-only term`); }
    }
  }
  const audit = (await admin.query("SELECT to_jsonb(a)::text AS j FROM audit_events a")).rows.map((r) => r.j as string).join("\n").toLowerCase();
  let auditHits = 0;
  for (const s of students) for (const t of termsOf(s)) if (audit.includes(t.toLowerCase())) { auditHits++; detail.push(`audit_events contain an identifier of ${s.transcript_id}`); }

  const summary = { students: students.length, records_checked: attributed.reduce((n, a) => n + a.rows.length, 0), cross_student_leaks: leaks, profile_terms_in_model_output: profileInOutput, audit_event_hits: auditHits, detail };
  writeFileSync("eval/out/privacy_db.json", JSON.stringify(summary, null, 1));
  console.log(JSON.stringify({ ...summary, detail: detail.length }));

  await app.end();
  await admin.end();
  const drop = new Client(adminDbConfig("postgres"));
  await drop.connect();
  await drop.query(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
  await drop.end();
}

main().catch((e) => { console.error(e.message); process.exit(1); });
