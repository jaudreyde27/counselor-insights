// Usage: npx tsx eval/run.ts --out eval/out/run1 [--filter "^P-2a"] [--repeat 1] [--concurrency 4]
//
// Runs every transcript in eval/transcripts through the analysis (calls 1 and 2) and saves one JSON file per
// run in the --out folder. No database, no UI. Uses LLM_MODE from .env: "mock" tests the harness only;
// real results need Bedrock access. Fictional data only.
//
// 2g series (ids P-2g-<series>-<session>) run in session order and each session is given the earlier
// sessions' themes, the way the app does it.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { analyzeTranscript } from "../src/lib/analysis/analyze";
import type { EarlierTheme, Utterance } from "../src/lib/analysis/types";
import { loadCriteria } from "../src/lib/criteria";
import { createLlmClient } from "../src/lib/llm";

try {
  process.loadEnvFile(".env");
} catch {
  // rely on the environment
}

const lineSchema = z.array(z.object({ speaker: z.enum(["counselor", "student"]), text: z.string().min(1) })).min(1);

function arg(name: string, dflt?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : dflt;
}

async function pool<T>(items: T[], size: number, fn: (x: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

async function main() {
  const out = arg("out");
  if (!out) throw new Error("Usage: npx tsx eval/run.ts --out <folder> [--filter <regex>] [--repeat N] [--concurrency N]");
  const filter = new RegExp(arg("filter", ".")!);
  const repeat = Number(arg("repeat", "1"));
  const conc = Number(arg("concurrency", "4"));
  mkdirSync(out, { recursive: true });

  const dir = join(__dirname, "transcripts");
  const ids = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.replace(/\.json$/, ""))
    .filter((id) => filter.test(id))
    .sort();
  const criteria = loadCriteria();
  const llm = createLlmClient();
  if (process.env.LLM_MODE === "mock") console.error("(MOCK AI: this tests the harness only, not the tool.)");

  const load = (id: string): Utterance[] =>
    lineSchema.parse(JSON.parse(readFileSync(join(dir, `${id}.json`), "utf8"))).map((l, i) => ({ id: `u${i + 1}`, speaker: l.speaker, text: l.text }));

  const save = (id: string, run: number, body: object) => writeFileSync(join(out, `${id}__r${run}.json`), JSON.stringify({ id, run, ...body }, null, 2));

  const runOne = async (id: string, run: number, earlierThemes?: EarlierTheme[]) => {
    try {
      const result = await analyzeTranscript({ utterances: load(id), earlierThemes }, { llm, criteria });
      save(id, run, { ok: true, result });
      return result;
    } catch (e) {
      save(id, run, { ok: false, error: e instanceof Error ? e.message : String(e) });
      return undefined;
    }
  };

  const series = new Map<string, string[]>();
  const single: string[] = [];
  for (const id of ids) {
    const m = /^P-2g-(\d+)-(\d+)$/.exec(id);
    if (m) series.set(m[1], [...(series.get(m[1]) ?? []), id]);
    else single.push(id);
  }
  const jobs: Array<() => Promise<void>> = [];
  for (let r = 1; r <= repeat; r++) {
    for (const id of single) jobs.push(async () => void (await runOne(id, r)));
    for (const list of series.values())
      jobs.push(async () => {
        const earlier: EarlierTheme[] = [];
        for (const [k, id] of list.sort().entries()) {
          const res = await runOne(id, r, earlier.length ? earlier : undefined);
          const date = `2026-09-${String(1 + 7 * k).padStart(2, "0")}`;
          for (const t of res?.themes ?? [])
            earlier.push({ session_date: date, sub_driver_id: t.sub_driver_id, domain_id: t.domain_id, other_label: t.other_label, title: t.title, interpretation: t.interpretation });
        }
      });
  }
  let done = 0;
  await pool(jobs, conc, async (j) => {
    await j();
    process.stderr.write(`\r${++done}/${jobs.length} jobs`);
  });
  console.error(`\nSaved to ${out}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
