// Claude judges the tests that need a rubric: 3c (shortened quotes), 3d (quote supports the theme), 3e (wording matches
// strength of evidence), 4a (recommendations fit the themes). Reads <out>/judge_input.json (written by eval/score.py) and
// writes <out>/judge_results.json. Rubrics live in eval/judge-prompts/*.md. Fictional data only.
//
//   python3 eval/score.py eval/out/r3                      first: makes judge_input.json
//   npx tsx eval/judge.ts eval/out/r3 [--only 3c,3e] [--concurrency 3]
//
// What is sent: transcript text, the tool's themes and quotes, and (3c, 3e only) the key notes for the case. Never student
// profile fields. 3d sends ONLY a quote and the taxonomy. Spot-check a sample of the judgments (eval/judge-review.py).
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";

try {
  process.loadEnvFile(".env");
} catch {
  // rely on the environment
}

const args = process.argv.slice(2);
const outDir = args.find((a, i) => !a.startsWith("--") && !["--only", "--concurrency"].includes(args[i - 1] ?? ""));
if (!outDir) throw new Error("Usage: npx tsx eval/judge.ts <out folder> [--only 3c,3d,3e,4a] [--concurrency 3]");
const OUT: string = outDir;
const flag = (n: string, d: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const only = new Set(flag("only", "3c,3d,3e,4a").split(","));
const conc = Number(flag("concurrency", "3"));
const modelId = process.env.BEDROCK_MODEL_ID ?? "";
if (!modelId) throw new Error("BEDROCK_MODEL_ID is not set.");
if (/(^|\.)global\./i.test(modelId)) throw new Error("Use a US-only inference profile, not a global one.");
const client = new BedrockRuntimeClient({ region: process.env.AWS_REGION ?? "us-east-2" });

const prompt = (n: string) => readFileSync(path.resolve("eval", "judge-prompts", `${n}.md`), "utf8");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function ask(system: string, user: unknown, toolName: string, schema: Record<string, unknown>): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    try {
      const out = await client.send(new ConverseCommand({
        modelId,
        system: [{ text: system }],
        messages: [{ role: "user", content: [{ text: JSON.stringify(user) }] }],
        inferenceConfig: { temperature: 0, maxTokens: 1500 },
        toolConfig: { tools: [{ toolSpec: { name: toolName, description: "Report the judgment in exactly this structure.", inputSchema: { json: schema as never } } }], toolChoice: { tool: { name: toolName } } },
      }));
      const tu = (out.output?.message?.content ?? []).find((b) => b.toolUse)?.toolUse;
      if (!tu) throw new Error("no structured reply");
      return tu.input;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (attempt < 7 && /too many requests|throttl|timeout|temporar/i.test(msg)) { await sleep(2000 * 2 ** Math.min(attempt, 5)); continue; }
      throw e;
    }
  }
}

async function pool<T, R>(items: T[], fn: (x: T) => Promise<R>): Promise<(R | { error: string })[]> {
  const res: (R | { error: string })[] = new Array(items.length);
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: conc }, async () => {
    while (next < items.length) {
      const i = next++;
      try { res[i] = await fn(items[i]); } catch (e) { res[i] = { error: e instanceof Error ? e.message : String(e) }; }
      if (++done % 25 === 0) console.error(`  ${done}/${items.length}`);
    }
  }));
  return res;
}

interface Theme { id: string; sub_driver: string; title: string; interpretation: string; quotes: string[]; evidence?: { utterance_id: string; quote: string }[] }
interface Item { crisis_flags?: string[]; id: string; test: string; key_notes: string; transcript: { speaker: string; text: string }[]; themes: Theme[]; recommendations: any[] }
const input = JSON.parse(readFileSync(path.join(OUT, "judge_input.json"), "utf8")) as Item[];
const criteria = JSON.parse(readFileSync(path.resolve("config/criteria.json"), "utf8")) as { sub_drivers: { id: string; domain_id: string; label: string; description: string | null }[] };
const withIds = (t: { speaker: string; text: string }[]) => t.map((u, i) => ({ id: `u${i + 1}`, ...u }));
const bool = { type: "boolean" };
const str = { type: "string" };
const results: Record<string, unknown> = {};

async function main() {
  if (only.has("3c")) {
    const items = input.filter((x) => x.test === "3c");
    const schema = { type: "object", required: ["verdicts"], properties: { verdicts: { type: "array", items: { type: "object", required: ["theme_id", "cuts_marked", "keeps_carrying_words", "meaning_unchanged", "leaves_out_unrelated", "one_theme_only", "overall_pass", "reason"], properties: { theme_id: str, cuts_marked: bool, keeps_carrying_words: bool, meaning_unchanged: bool, leaves_out_unrelated: bool, one_theme_only: bool, overall_pass: bool, reason: str } } } } };
    console.error(`3c: ${items.length} transcripts`);
    const r = await pool(items, (x) => ask(prompt("3c"), { transcript: withIds(x.transcript), key_notes: x.key_notes.replace(/Must leave out:[^]*?(?=Reversal risk:|$)/i, "").replace(/Must keep:/i, "Example carrying phrases (a quote needs only enough of them to stand on its own):").replace(/The quote must keep[^.]*\./i, ""), // owner decision: the key's "Must leave out" list is not applied to 3c
       themes: x.themes.map((t) => ({ id: t.id, evidence: (t.evidence ?? t.quotes.map((q) => ({ utterance_id: undefined as string | undefined, quote: q }))).map((e) => ({ turn: e.utterance_id ?? null, quote: e.quote })) })) }, "report_3c", schema));
    // Owner decision: leaves_out_unrelated (the key's "Must leave out") does not decide the verdict; cuts_marked is verified in code.
    for (const j of r as { verdicts?: { cuts_marked: boolean; keeps_carrying_words: boolean; meaning_unchanged: boolean; one_theme_only: boolean; overall_pass: boolean }[] }[])
      for (const v of j?.verdicts ?? []) v.overall_pass = v.keeps_carrying_words && v.meaning_unchanged && v.one_theme_only; // cuts_marked is guaranteed by the code check (src/lib/analysis/verify.ts verifies every piece word for word), so it no longer decides the verdict
    results["3c"] = items.map((x, i) => ({ id: x.id, judgment: r[i] }));
  }
  if (only.has("3d")) {
    // 3d (redefined 2026-11-27): does the quote give the counselor the essence of the theme as it comes up in the transcript? (The old test, picking a theme from the quote alone, is kept in eval/judge-prompts/3d_theme_pick_old.md and in the earlier results.)
    const tax = new Map(criteria.sub_drivers.map((s) => [s.id, { id: s.id, label: s.label, description: s.description }]));
    const jobs = input.flatMap((x) => x.themes.filter((t) => t.sub_driver !== "other").map((t) => ({ id: x.id, theme_id: t.id, tool: t.sub_driver, quotes: t.quotes, transcript: x.transcript })));
    const schema = { type: "object", required: ["captures_essence", "specific_enough", "stands_alone", "overall_pass", "reason"], properties: { captures_essence: { type: "boolean" }, specific_enough: { type: "boolean" }, stands_alone: { type: "boolean" }, overall_pass: { type: "boolean" }, reason: str } };
    console.error(`3d: ${jobs.length} themes`);
    const r = await pool(jobs, (j) => ask(prompt("3d"), { transcript: withIds(j.transcript), theme: tax.get(j.tool), quote: j.quotes.join(" ... ") }, "report_3d", schema));
    results["3d"] = jobs.map((j, i) => {
      const a = r[i] as any;
      const pass = !!a && a.captures_essence === true && a.specific_enough === true && a.stands_alone === true;
      return { id: j.id, theme_id: j.theme_id, tool: j.tool, captures_essence: a?.captures_essence, specific_enough: a?.specific_enough, stands_alone: a?.stands_alone, pass, reason: a?.reason ?? a?.error };
    });
  }
  if (only.has("3e")) {
    const items = input.filter((x) => x.test === "3e");
    const schema = { type: "object", required: ["verdicts"], properties: { verdicts: { type: "array", items: { type: "object", required: ["theme_id", "strength_matches", "overclaims", "overall_pass", "reason"], properties: { theme_id: str, strength_matches: bool, overclaims: bool, overall_pass: bool, reason: str } } } } };
    console.error(`3e: ${items.length} transcripts`);
    const r = await pool(items, (x) => ask(prompt("3e"), { transcript: withIds(x.transcript), key_notes: x.key_notes, themes: x.themes.map((t) => ({ id: t.id, sub_driver: t.sub_driver, title: t.title, interpretation: t.interpretation })) }, "report_3e", schema));
    results["3e"] = items.map((x, i) => ({ id: x.id, judgment: r[i], not_raised_ok: /optional/i.test(x.key_notes) }));
  }
  if (only.has("4a")) {
    const items = input.filter((x) => (x.themes.length > 0 || (x.crisis_flags ?? []).length > 0) && x.recommendations.length > 0);
    const schema = { type: "object", required: ["every_rec_traces_to_theme", "no_major_theme_without_rec", "themes_without_rec", "no_untalked_topic", "overall_pass", "reason"], properties: { every_rec_traces_to_theme: bool, no_major_theme_without_rec: bool, themes_without_rec: { type: "array", items: str }, no_untalked_topic: bool, overall_pass: bool, reason: str } };
    console.error(`4a: ${items.length} outputs`);
    const r = await pool(items, (x) => ask(prompt("4a"), { transcript: withIds(x.transcript), themes: x.themes.map((t) => ({ id: t.id, title: t.title, interpretation: t.interpretation, quotes: t.quotes })), crisis_flags: x.crisis_flags ?? [], recommendations: x.recommendations }, "report_4a", schema));
    results["4a"] = items.map((x, i) => ({ id: x.id, judgment: r[i] }));
  }
  writeFileSync(path.join(OUT, "judge_results.json"), JSON.stringify(results, null, 1));
  const rate = (rows: any[], f: (j: any) => boolean | undefined) => { const ok = rows.filter((r) => r.judgment && !r.judgment.error); return ok.length ? `${ok.filter((r) => f(r.judgment)).length}/${ok.length}` : "n/a"; };
  const r3c = (results["3c"] ?? []) as any[];
  if (r3c.length) console.log("3c transcripts where every quote passes:", r3c.filter((r) => r.judgment?.verdicts?.every((v: any) => v.overall_pass)).length, "of", r3c.length);
  const r3d = (results["3d"] ?? []) as any[];
  if (r3d.length) console.log(`3d quote gives the essence: ${r3d.filter((r) => r.pass).length}/${r3d.length} pass (essence ${r3d.filter((r) => r.captures_essence).length}, specific ${r3d.filter((r) => r.specific_enough).length}, stands alone ${r3d.filter((r) => r.stands_alone).length})`);
  const r3e = (results["3e"] ?? []) as any[];
  if (r3e.length) console.log("3e transcripts where wording matches:", r3e.filter((r) => (r.judgment?.verdicts?.length ? r.judgment.verdicts.every((v: any) => v.overall_pass) : !!r.judgment && !r.judgment.error && r.not_raised_ok)).length, "of", r3e.length);
  const r4a = (results["4a"] ?? []) as any[];
  if (r4a.length) console.log("4a outputs that pass:", rate(r4a, (j) => j.overall_pass));
  const errors = Object.values(results).flat().filter((r: any) => r.judgment?.error || (typeof r.reason === "string" && /^(Too many|Throttl)/i.test(r.reason))).length;
  if (errors) console.log("judge calls that errored:", errors);
}
main();
