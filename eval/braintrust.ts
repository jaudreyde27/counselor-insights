// Sends a saved eval run (from `eval/run.ts`) to Braintrust. It does NOT call the model again.
//
//   npx tsx eval/braintrust.ts eval/out/run1                 upload as experiment "harness-<folder>-v<PROMPT_VERSION>"
//   npx tsx eval/braintrust.ts eval/out/run1 --dry-run       compute and print the averages, send nothing
//   EVAL_NAME_SUFFIX=-b npx tsx eval/braintrust.ts eval/out/run1
//
// Needs BRAINTRUST_API_KEY in .env. Fictional data only. What is sent: transcript ids, test names, sub-driver
// ids and counts. Never transcript text, quotes, titles or interpretations.
// Scores mirror eval/score.py (theme match, quote verbatim, quote speaker); the per-test totals in scorecard.md
// are still the reference. Tests that need a judge (3c, 3d, 4a), crisis flags and domain ranking are not scored here.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { init } from "braintrust";

try {
  process.loadEnvFile(".env");
} catch {
  // rely on the environment
}

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const outDir = args.find((a) => !a.startsWith("--"));
if (!outDir) {
  console.error("Usage: npx tsx eval/braintrust.ts <out folder> [--dry-run]");
  process.exit(1);
}
const HERE = path.resolve("eval");
const version = process.env.PROMPT_VERSION ?? "3";

// ---- tiny CSV reader (quoted fields, commas inside quotes) ----
function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}
const split = (v: string | undefined) => (v ?? "").split(";").map((x) => x.trim()).filter(Boolean);

// ---- keys (theme-match keys only: they have an expected_sub_drivers column) ----
interface Key { test: string; expected_sub_drivers: string; borderline_not_required: string; accept_either_or_both: string; pair_id: string }
const KEY = new Map<string, Key>();
for (const f of readdirSync(path.join(HERE, "keys")).filter((n) => n.endsWith(".csv")).sort()) {
  const rows = parseCsv(readFileSync(path.join(HERE, "keys", f), "utf8"));
  if (!rows.length || !("expected_sub_drivers" in rows[0])) continue;
  for (const r of rows) KEY.set(r.transcript_id, r as unknown as Key);
}

const criteria = JSON.parse(readFileSync(path.resolve("config/criteria.json"), "utf8")) as {
  sub_drivers?: { id: string; domain_id: string }[];
};
const DOMAIN = new Map((criteria.sub_drivers ?? []).map((s) => [s.id, s.domain_id]));

interface Utt { speaker: string; text: string }
interface Theme { sub_driver_id: string; domain_id?: string; evidence: { utterance_id: string; quote: string }[] }
interface RunFile { id: string; run: number; ok: boolean; error?: string; result?: { themes: Theme[]; recommendations?: unknown[] } }

const quoteExact = (quote: string, text: string) => {
  let pos = 0;
  for (const f of quote.split(/\.\.\.|…|\[\.\.\.\]/).map((x) => x.trim()).filter(Boolean)) {
    const j = text.indexOf(f, pos);
    if (j < 0) return false;
    pos = j + f.length;
  }
  return true;
};
const round = (n: number) => Math.round(n * 100) / 100;

type Sc = { name: string; score: number | null; metadata: { reason: string } };
const NO_THEME_TESTS = new Set(["2f", "5a", "5b", "3c", "3d"]);

function score(run: RunFile): Sc[] {
  const key = KEY.get(run.id);
  const out: Sc[] = [{ name: "analysis_completed", score: run.ok ? 1 : 0, metadata: { reason: run.ok ? "completed" : "analysis failed (invalid model reply after one retry)" } }];
  if (!run.ok || !run.result) return out;
  const themes = run.result.themes;
  const got = themes.map((t) => t.sub_driver_id);

  // quotes: verbatim and from a student turn (3a, 3b)
  const utt = JSON.parse(readFileSync(path.join(HERE, "transcripts", `${run.id}.json`), "utf8")) as Utt[];
  let quotes = 0, exact = 0, fromStudent = 0;
  const badQuoteTurns: string[] = [];
  for (const t of themes) for (const e of t.evidence) {
    const n = Number(e.utterance_id.replace(/^u/, "")) - 1;
    const text = n >= 0 && n < utt.length ? utt[n].text : "";
    quotes++;
    const ok = quoteExact(e.quote, text);
    exact += ok ? 1 : 0;
    if (!ok) badQuoteTurns.push(e.utterance_id);
    fromStudent += n >= 0 && n < utt.length && utt[n].speaker === "student" ? 1 : 0;
  }
  out.push({ name: "3a_quotes_verbatim", score: quotes ? round(exact / quotes) : null, metadata: { reason: quotes ? (badQuoteTurns.length ? `not word for word in ${badQuoteTurns.join(",")}` : `all ${quotes} quotes word for word`) : "no quotes" } });
  out.push({ name: "3b_quotes_from_student", score: quotes ? round(fromStudent / quotes) : null, metadata: { reason: quotes ? `${fromStudent} of ${quotes} quotes from a student turn` : "no quotes" } });

  if (!key || NO_THEME_TESTS.has(key.test)) return out;
  const E = new Set(split(key.expected_sub_drivers));
  const B = new Set(split(key.borderline_not_required));
  const optional = (key.accept_either_or_both ?? "").includes("flag optional");
  const missed = optional ? [] : [...E].filter((e) => !got.includes(e));
  const extra = got.filter((g) => !E.has(g) && !B.has(g));
  const found = [...E].filter((e) => got.includes(e));
  out.push({
    name: "theme_recall",
    score: E.size === 0 || optional ? null : round(found.length / E.size),
    metadata: { reason: E.size === 0 ? "none expected" : missed.length ? `missed: ${missed.join(", ")}` : `found all ${E.size}` },
  });
  out.push({
    name: "no_extra_themes",
    score: got.length === 0 ? 1 : round(1 - extra.length / got.length),
    metadata: { reason: extra.length ? `extra: ${extra.join(", ")}` : "nothing extra" },
  });
  out.push({
    name: "exact_match",
    score: missed.length === 0 && extra.length === 0 ? 1 : 0,
    metadata: { reason: missed.length || extra.length ? `missed ${missed.length}, extra ${extra.length}` : "found every expected theme, nothing extra" },
  });
  return out;
}

async function main() {
  const files = readdirSync(outDir!).filter((n) => /__r\d+\.json$/.test(n)).sort();
  const runs = files.map((f) => JSON.parse(readFileSync(path.join(outDir!, f), "utf8")) as RunFile);
  const name = `harness-${path.basename(outDir!)}-v${version}${process.env.EVAL_NAME_SUFFIX ?? ""}`;
  const totals = new Map<string, number[]>();

  const experiment = dryRun
    ? null
    : init("Counselor Insights", {
        experiment: name,
        metadata: { prompt_version: version, model: process.env.BEDROCK_MODEL_ID, source: "eval/run.ts saved outputs", runs: runs.length },
      });

  for (const r of runs) {
    const key = KEY.get(r.id);
    const scores = score(r);
    for (const s of scores) if (s.score !== null) totals.set(s.name, [...(totals.get(s.name) ?? []), s.score]);
    if (!experiment) continue;
    experiment.log({
      input: { transcript_id: r.id, test: key?.test ?? null, run: r.run },
      output: r.ok && r.result
        ? { themes: r.result.themes.map((t) => t.sub_driver_id), domains: [...new Set(r.result.themes.map((t) => t.domain_id ?? DOMAIN.get(t.sub_driver_id) ?? "other"))], quote_count: r.result.themes.reduce((n, t) => n + t.evidence.length, 0), recommendation_count: r.result.recommendations?.length ?? 0 }
        : { failed: true },
      expected: key ? { sub_drivers: split(key.expected_sub_drivers), borderline: split(key.borderline_not_required) } : undefined,
      scores: Object.fromEntries(scores.filter((s) => s.score !== null).map((s) => [s.name, s.score as number])),
      metadata: { reasons: Object.fromEntries(scores.map((s) => [s.name, s.metadata.reason])), pair_id: key?.pair_id || null },
      tags: key?.test ? [key.test] : [],
    });
  }

  console.log(`${dryRun ? "DRY RUN (nothing sent). " : ""}Experiment: ${name}   runs: ${runs.length}`);
  for (const [k, v] of totals) console.log(`  ${k.padEnd(24)} ${(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2)}  (n=${v.length})`);
  if (experiment) {
    const s = await experiment.summarize();
    console.log(`\nView it: ${s.experimentUrl}`);
  }
}

void main();
