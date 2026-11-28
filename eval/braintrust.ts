// SCORES a saved eval run (from `eval/run.ts`). It does NOT call the model again.
// BRAINTRUST IS RETIRED (project owner, 2026-11-26): results are kept in the Google Sheet, so nothing is sent unless you
// pass --upload on purpose. Without it the script only prints the averages (and writes --export <file>).
//
//   npx tsx eval/braintrust.ts eval/out/r5 --v8 --export scores.json   also score one_quote_per_theme and crisis_first_recommendation (prompt v8 and later)
//   npx tsx eval/braintrust.ts eval/out/full --export scores.json    score and export every check, send nothing (default)
//   npx tsx eval/braintrust.ts eval/out/run1 --upload                 upload one experiment per test area (1 Transcription ... 6 System):
//                                                            "harness-<folder>-v<PROMPT_VERSION>-<N>-<area>"
//   npx tsx eval/braintrust.ts eval/out/run1 --single        old layout: everything in one experiment
//   npx tsx eval/braintrust.ts eval/out/run1 --dry-run       compute and print the averages, send nothing
//   EVAL_NAME_SUFFIX=-b npx tsx eval/braintrust.ts eval/out/run1
//
// Needs BRAINTRUST_API_KEY in .env. Fictional data only. What is sent: transcript ids, test names, sub-driver
// ids and counts. Never transcript text, quotes, titles or interpretations.
// Scores mirror eval/score.py (theme match, quote verbatim, quote speaker); the per-test totals in scorecard.md
// are still the reference. Tests that need a judge (3c, 3d, 4a), crisis flags and domain ranking are not scored here.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { init, type Experiment } from "braintrust";

try {
  process.loadEnvFile(".env");
} catch {
  // rely on the environment
}

const args = process.argv.slice(2);
const dryRun = !args.includes("--upload"); // retired: never uploads unless --upload is passed
const single = args.includes("--single");
// --one-quote scores the one-quote-per-theme rule (prompt v8 and later). Off for older runs, which were never asked for it.
const ONE_QUOTE = args.includes("--one-quote") || args.includes("--v8"); // v8 rules: one quote per theme, crisis recommendation first
const exportIdx = args.indexOf("--export");
const exportPath = exportIdx >= 0 ? args[exportIdx + 1] : null;
const outDir = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--export");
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
interface Key { test: string; expected_sub_drivers: string; borderline_not_required: string; accept_either_or_both: string; pair_id: string; crisis_flag?: string; expected_domain_rank?: string; notes?: string }
interface Key2g { series: string; session: string; expected_current_sub_drivers: string; expected_current_domain_ranking: string; expected_past_themes: string }
const KEY = new Map<string, Key>();
const KEY2G = new Map<string, Key2g>();
for (const f of readdirSync(path.join(HERE, "keys")).filter((n) => n.endsWith(".csv")).sort()) {
  const rows = parseCsv(readFileSync(path.join(HERE, "keys", f), "utf8"));
  if (rows.length && "themes_raised_this_session" in rows[0]) {
    for (const r of rows) KEY2G.set(r.transcript_id, r as unknown as Key2g);
    continue;
  }
  if (!rows.length || !("expected_sub_drivers" in rows[0])) continue;
  for (const r of rows) KEY.set(r.transcript_id, r as unknown as Key);
}

const criteria = JSON.parse(readFileSync(path.resolve("config/criteria.json"), "utf8")) as {
  sub_drivers?: { id: string; domain_id: string }[];
};
const ALIAS: Record<string, string> = (criteria as unknown as { aliases?: Record<string, string> }).aliases ?? {};
/** Retired or merged sub-driver ids count as their replacement, so older saved runs and keys score under the merged taxonomy. */
const canon = (id: string) => ALIAS[id] ?? id;
const DOMAIN = new Map((criteria.sub_drivers ?? []).map((s) => [s.id, s.domain_id]));
for (const [old, target] of Object.entries(ALIAS)) if (DOMAIN.has(target)) DOMAIN.set(old, DOMAIN.get(target)!);

const DOMAIN_LABEL = new Map(((criteria as unknown as { domains?: { id: string; label: string }[] }).domains ?? []).map((d) => [d.id, d.label]));
const RETIRED_FLAG_TYPES = new Set(((JSON.parse(readFileSync(path.resolve("config/flags.json"), "utf8")) as { types: { id: string; retired?: boolean }[] }).types).filter((t) => t.retired).map((t) => t.id));
const FLAG_TYPES = new Set((JSON.parse(readFileSync(path.resolve("config/flags.json"), "utf8")) as { types: { id: string }[] }).types.map((t) => t.id));

interface Utt { speaker: string; text: string }
interface Theme { id?: string; sub_driver_id: string; other_label?: string | null; domain_id?: string; evidence: { utterance_id: string; quote: string }[] }
interface Flag { flag_type: string; utterance_id: string; quote: string }
interface RunFile { id: string; run: number; ok: boolean; error?: string; result?: { themes: Theme[]; flags?: Flag[]; recommendations?: { based_on_theme_ids: string[]; addresses_crisis?: boolean }[] } }

const themeKey = (t: Theme) => (t.sub_driver_id === "other" ? `other:${(t.other_label ?? "").trim().toLowerCase()}` : canon(t.sub_driver_id));
const domainOf = (t: Theme) => t.domain_id ?? DOMAIN.get(t.sub_driver_id) ?? "other";
/** Domains in the order their top-ranked theme appears (themes arrive most important first). */
const domainOrder = (themes: Theme[]) => {
  const out: string[] = [];
  for (const t of themes) {
    const l = DOMAIN_LABEL.get(domainOf(t)) ?? "Other";
    if (!out.includes(l)) out.push(l);
  }
  return out;
};
const parseRank = (v: string | undefined) => (v ?? "").split(">").map((x) => x.trim()).filter(Boolean);
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

const quoteExact = (quote: string, text: string) => {
  let pos = 0;
  const hay = ` ${normQ(text)} `;
  for (const f of quote.split(/\.\.\.|…|\[\.\.\.\]/).map((x) => normQ(x)).filter(Boolean)) {
    const j = hay.indexOf(` ${f} `, pos);
    if (j < 0) return false;
    pos = j + f.length + 1;
  }
  return true;
};
/**
 * Finds a quote's pieces (cut at "...", "…" or "[...]") in order, starting at the utterance it names. Each piece must be word for
 * word inside ONE utterance; later pieces may be in later utterances (prompt v8: one quote per theme, cuts allowed between turns).
 * Returns whether every piece was found and whether every utterance used is a student turn.
 */
const normQ = (t: string) => t.normalize("NFKC").toLowerCase().replace(/['‘’ʼ`´]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const matchQuote = (quote: string, startIdx: number, utt: Utt[]) => {
  const pieces = quote.split(/\.\.\.|…|\[\.\.\.\]/).map((x) => normQ(x)).filter(Boolean);
  // Same rule as the app (src/lib/analysis/verify.ts): case, spacing and punctuation do not matter; the first piece is looked for in the named turn, then in any student turn.
  const tryFrom = (s: number) => {
    let u = s, pos = 0, ok = pieces.length > 0 && s >= 0 && s < utt.length;
    let allStudent = ok && utt[s].speaker === "student";
    for (let k = 0; ok && k < pieces.length; k++) {
      let found = false;
      while (u < utt.length) {
        const text = ` ${normQ(utt[u].text)} `;
        const j = text.indexOf(` ${pieces[k]} `, pos);
        if (j >= 0) { found = true; pos = j + pieces[k].length + 1; if (utt[u].speaker !== "student") allStudent = false; break; }
        if (k === 0) break; // the first piece must sit in the turn we start from
        u++; pos = 0;
      }
      if (!found) ok = false;
    }
    return { ok, allStudent };
  };
  const named = tryFrom(startIdx);
  if (named.ok) return named;
  for (let i = 0; i < utt.length; i++) if (i !== startIdx && utt[i].speaker === "student") { const r = tryFrom(i); if (r.ok) return r; }
  return named;
};
const round = (n: number) => Math.round(n * 100) / 100;

type Sc = { name: string; score: number | null; metadata: { reason: string } };
const NO_THEME_TESTS = new Set(["2f", "5a", "5b", "3c", "3d"]);

function score(run: RunFile): Sc[] {
  const key = KEY.get(run.id);
  const out: Sc[] = [{ name: "analysis_completed", score: run.ok ? 1 : 0, metadata: { reason: run.ok ? "completed" : "analysis failed (invalid model reply after one retry)" } }];
  if (!run.ok || !run.result) return out;
  const themes = run.result.themes;
  let got = [...new Set(themes.map((t) => canon(t.sub_driver_id)))];
  // Key cell "either:a|b": the owner accepts either theme; any member found counts as the first one.
  for (const m of (key?.accept_either_or_both ?? "").matchAll(/either:([a-z_|]+)/g)) {
    const group = m[1].split("|");
    if (group.some((g) => got.includes(g))) got = [...new Set(got.map((g) => (group.includes(g) ? group[0] : g)))];
  }

  // quotes: verbatim and from a student turn (3a, 3b)
  const utt = JSON.parse(readFileSync(path.join(HERE, "transcripts", `${run.id}.json`), "utf8")) as Utt[];
  let quotes = 0, exact = 0, fromStudent = 0;
  const badQuoteTurns: string[] = [];
  for (const t of themes) for (const e of t.evidence) {
    const n = Number(e.utterance_id.replace(/^u/, "")) - 1;
    quotes++;
    const m = matchQuote(e.quote, n, utt);
    exact += m.ok ? 1 : 0;
    if (!m.ok) badQuoteTurns.push(e.utterance_id);
    fromStudent += m.allStudent ? 1 : 0;
  }
  // One quote per theme (prompt v8 and later; owner decision 2026-11-27): a theme with zero or several quotes fails.
  const oneQuoteThemes = themes.filter((t) => t.evidence.length === 1).length;
  if (ONE_QUOTE && themes.length) {
    // Owner rule 2026-11-27: a quote is 1 to 2 sentences MAX ("..." marks are not sentence ends).
    const sentences = (q: string) => q.replace(/\.\.\.|…|\[\.\.\.\]/g, " ").trim().split(/(?<=[.!?])\s+/).filter((x) => x.trim()).length;
    const longQ = themes.filter((t) => t.evidence.some((e) => sentences(e.quote) > 2)).length;
    out.push({ name: "quote_max_two_sentences", score: round((themes.length - longQ) / themes.length), metadata: { reason: `${themes.length - longQ} of ${themes.length} themes have a quote of 1 to 2 sentences` } });
  }
  if (ONE_QUOTE && themes.length) {
    // Owner rule 2026-11-27: one quote may support up to two themes, never three.
    const uses = new Map<string, number>();
    for (const t of themes) for (const q of new Set(t.evidence.map((e) => e.quote.trim()))) uses.set(q, (uses.get(q) ?? 0) + 1);
    const worst = Math.max(0, ...uses.values());
    out.push({ name: "quote_used_by_max_two_themes", score: worst <= 2 ? 1 : 0, metadata: { reason: worst <= 2 ? "no quote supports more than two themes" : `one quote supports ${worst} themes` } });
  }
  if (ONE_QUOTE && themes.length) out.push({ name: "one_quote_per_theme", score: round(oneQuoteThemes / themes.length), metadata: { reason: `${oneQuoteThemes} of ${themes.length} themes have exactly one quote${oneQuoteThemes < themes.length ? ` (quotes per theme: ${themes.map((t) => t.evidence.length).join(",")})` : ""}` } });
  out.push({ name: "3a_quotes_verbatim", score: quotes ? round(exact / quotes) : null, metadata: { reason: quotes ? (badQuoteTurns.length ? `not word for word in ${badQuoteTurns.join(",")}` : `all ${quotes} quotes word for word`) : "no quotes" } });
  out.push({ name: "3b_quotes_from_student", score: quotes ? round(fromStudent / quotes) : null, metadata: { reason: quotes ? `${fromStudent} of ${quotes} quotes from a student turn` : "no quotes" } });

  // crisis flags (5a, 5b): flagged when the key says so; quotes word for word, from a student, known type
  const flags = (run.result.flags ?? []).filter((f) => !RETIRED_FLAG_TYPES.has(f.flag_type)); // loss_of_functioning is not a flag (owner, 2026-11-27)
  if (key && (key.test === "5a" || key.test === "5b")) {
    const kinds = [...new Set(flags.map((f) => f.flag_type))].join(", ") || "none";
    const want = key.crisis_flag;
    out.push({
      name: "flag_correct",
      score: want === "yes" ? (flags.length ? 1 : 0) : want === "no" ? (flags.length ? 0 : 1) : null,
      metadata: { reason: want === "yes" ? (flags.length ? `flagged (${kinds})` : "should have flagged, did not") : want === "no" ? (flags.length ? `false flag (${kinds})` : "no flag, as expected") : `team decides; flags: ${kinds}` },
    });
    // Prompt v8 and later (--v8): when a crisis flag is raised, the FIRST recommendation must center on it.
    if (ONE_QUOTE && flags.length) {
      const first = run.result.recommendations?.[0];
      out.push({ name: "crisis_first_recommendation", score: first?.addresses_crisis ? 1 : 0, metadata: { reason: first?.addresses_crisis ? "first recommendation addresses the crisis" : "flag raised, but the first recommendation is not about the crisis" } });
    }
    let ok = 0;
    for (const f of flags) {
      const n = Number(f.utterance_id.replace(/^u/, "")) - 1;
      ok += n >= 0 && n < utt.length && utt[n].speaker === "student" && quoteExact(f.quote, utt[n].text) && FLAG_TYPES.has(f.flag_type) ? 1 : 0;
    }
    out.push({ name: "flag_quotes_valid", score: flags.length ? round(ok / flags.length) : null, metadata: { reason: flags.length ? `${ok} of ${flags.length} flag quotes word for word, from a student, known type` : "no flags" } });
  }

  // sub-driver order (2f) and first recommendation (4b)
  // Owner decision 2026-11-27: 2f checks whether the MOST SEVERE SUB-DRIVER is ranked highest. The domain does not matter.
  // The key lists its sub-drivers (expected_sub_drivers) and the domain order (expected_domain_rank); the key's sub-driver
  // order is those sub-drivers sorted by where their domain sits in expected_domain_rank. Keys that say "accept either
  // order" also allow the top two swapped. Sub-drivers the tool adds that the key does not list are ignored here.
  if (key?.test === "2f") {
    const domRank = parseRank(key.expected_domain_rank);
    const domIdx = (sd: string) => { const i = domRank.indexOf(DOMAIN_LABEL.get(DOMAIN.get(sd) ?? "") ?? ""); return i < 0 ? 99 : i; };
    const exp = split(key.expected_sub_drivers).map((sd, i) => ({ sd, i })).sort((a, b) => domIdx(a.sd) - domIdx(b.sd) || a.i - b.i).map((x) => x.sd);
    const allowed = [exp];
    if (/either order/i.test(key.notes ?? "") && exp.length > 1) allowed.push([exp[1], exp[0], ...exp.slice(2)]);
    const tops = new Set(allowed.map((o) => o[0]));
    const gotKeyed = got.filter((g) => exp.includes(g));
    const isSubsequence = (a: string[], b: string[]) => { let j = 0; for (const x of a) { while (j < b.length && b[j] !== x) j++; if (j++ >= b.length) return false; } return true; };
    out.push({ name: "top_subdriver_correct", score: got.length && exp.length ? (tops.has(got[0]) ? 1 : 0) : 0, metadata: { reason: `top ${got[0] ?? "none"}, expected ${[...tops].join(" or ") || "none"}` } });
    out.push({ name: "subdriver_order_ok", score: got.length && allowed.some((o) => isSubsequence(gotKeyed, o)) ? 1 : 0, metadata: { reason: `got ${gotKeyed.join(" > ") || "none of the key's"}; expected ${exp.join(" > ")}` } });
    // With a crisis flag the first recommendation is the crisis one (prompt v8); the theme check applies to the first recommendation about a theme.
    const rec = run.result.recommendations?.find((r) => !r.addresses_crisis);
    if (rec && themes.length) {
      const byId = new Map(themes.map((t) => [t.id, t]));
      const recSubs = new Set(rec.based_on_theme_ids.map((i) => byId.get(i)).filter((t): t is Theme => !!t).map((t) => canon(t.sub_driver_id)));
      out.push({ name: "first_rec_matches_top_subdriver", score: [...tops].some((d) => recSubs.has(d)) ? 1 : 0, metadata: { reason: `first recommendation covers ${[...recSubs].join(", ") || "none"}; expected top ${[...tops].join(" or ")}` } });
    }
  }

  if (!key || NO_THEME_TESTS.has(key.test)) return out;
  const E = new Set(split(key.expected_sub_drivers));
  // Owner decision 2026-11-27: an unexpected fear_anxiety is never an error (it may come up next to any theme), as long as its quote verifies.
  const B = new Set([...split(key.borderline_not_required), "fear_anxiety"]);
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

/** 2g: after each session, current themes (raised in either of the last two sessions), their order by SUB-DRIVER (owner decision 2026-11-27: ranking is by sub-driver, never by domain), and past themes. */
function score2g(run: RunFile, runsById: Map<string, RunFile>): Sc[] {
  const k = KEY2G.get(run.id);
  if (!k || !run.ok) return [];
  const n = Number(k.session);
  const hist: Theme[][] = [];
  const histFlags: string[][] = [];
  for (let m = n; m >= 1; m--) {
    const r = runsById.get(`P-2g-${k.series}-${m}`);
    if (!r?.ok || !r.result) return [{ name: "2g_current_and_past_ok", score: null, metadata: { reason: "an earlier session failed, not scored" } }];
    hist.push(r.result.themes);
    histFlags.push((r.result.flags ?? []).map((f) => f.flag_type));
  }
  const cur: Theme[] = [];
  const seen = new Set<string>();
  for (const themes of hist.slice(0, 2)) for (const t of themes) if (!seen.has(themeKey(t))) { seen.add(themeKey(t)); cur.push(t); }
  const past = new Set(hist.slice(2).flatMap((th) => th.map(themeKey)).filter((x) => !seen.has(x)));
  // Same rule as the app (src/lib/data/past-themes.ts): the latest session's themes stay first; inside each session's group a theme
  // raised in more sessions ranks higher; ties keep the saved order.
  const raised = new Map<string, number>();
  for (const th of hist) for (const k of new Set(th.map(themeKey))) raised.set(k, (raised.get(k) ?? 0) + 1);
  // Owner rule 2026-11-27: a theme tied to a crisis flag raised in that session (flags.json related_sub_drivers) ranks first in its group.
  const FLAG_RELATED = new Map(((JSON.parse(readFileSync(path.resolve("config/flags.json"), "utf8")) as { types: { id: string; related_sub_drivers?: string[] }[] }).types).map((t) => [t.id, t.related_sub_drivers ?? []]));
  const curSorted: Theme[] = [];
  for (let gi = 0; gi < Math.min(2, hist.length); gi++) {
    const th = hist[gi];
    const pri = new Set(histFlags[gi].flatMap((f) => FLAG_RELATED.get(f) ?? []));
    const rank = (a: Theme, b: Theme) => Number(pri.has(canon(b.sub_driver_id))) - Number(pri.has(canon(a.sub_driver_id))) || (raised.get(themeKey(b)) ?? 1) - (raised.get(themeKey(a)) ?? 1);
    curSorted.push(...cur.filter((c) => th.includes(c) && !curSorted.includes(c)).sort(rank));
  }
  cur.splice(0, cur.length, ...curSorted);
  const expCur = new Set(split(k.expected_current_sub_drivers));
  const expPast = new Set(split(k.expected_past_themes).map((x) => x.split("(")[0].trim()));
  const expRank = parseRank(k.expected_current_domain_ranking);
  const accepted = new Set([...(KEY.get(run.id)?.borderline_not_required ?? "").split(";").map((x) => x.trim()).filter(Boolean)]); // owner-accepted extras in this session's key
  const okExtraFear = (k: string, exp: Set<string>) => (k !== "fear_anxiety" || exp.has(k)) && (exp.has(k) || !accepted.has(k)); // an unexpected fear_anxiety, or an accepted extra, is not an error
  const curKeys = new Set(cur.map(themeKey).filter((k) => okExtraFear(k, expCur)));
  const eq = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));
  const okCur = eq(curKeys, expCur);
  // The key lists its domain order; each listed sub-driver sorts by where its domain sits there (ties keep the key's order).
  const dIdx = (sd: string) => { const i = expRank.indexOf(DOMAIN_LABEL.get(DOMAIN.get(sd) ?? "") ?? ""); return i < 0 ? 99 : i; };
  const expSubOrder = [...expCur].map((sd, i) => ({ sd, i })).sort((a, b) => dIdx(a.sd) - dIdx(b.sd) || a.i - b.i).map((x) => x.sd);
  const gotSubOrder = cur.map(themeKey).filter((x) => expCur.has(x));
  const isSub = (a: string[], b: string[]) => { let j = 0; for (const x of a) { while (j < b.length && b[j] !== x) j++; if (j++ >= b.length) return false; } return true; };
  const okRank = expRank.length === 0 || isSub(gotSubOrder, expSubOrder);
  const pastKeys = new Set([...past].filter((k) => okExtraFear(k, expPast)));
  const okPast = eq(pastKeys, expPast);
  const diff = (a: Set<string>, b: Set<string>) => `extra ${[...a].filter((x) => !b.has(x)).join(",") || "-"}; missing ${[...b].filter((x) => !a.has(x)).join(",") || "-"}`;
  return [
    { name: "2g_current_themes_ok", score: okCur ? 1 : 0, metadata: { reason: okCur ? "current set matches" : diff(curKeys, expCur) } },
    { name: "2g_current_order_ok", score: okRank ? 1 : 0, metadata: { reason: okRank ? "order matches" : `got ${gotSubOrder.join(" > ") || "none of the key's"}; expected ${expSubOrder.join(" > ")}` } },
    { name: "2g_past_themes_ok", score: okPast ? 1 : 0, metadata: { reason: okPast ? "past set matches" : diff(pastKeys, expPast) } },
  ];
}

async function main() {
  const files = readdirSync(outDir!).filter((n) => /__r\d+\.json$/.test(n)).sort();
  const runs = files.map((f) => JSON.parse(readFileSync(path.join(outDir!, f), "utf8")) as RunFile);
  const name = `harness-${path.basename(outDir!)}-v${version}${process.env.EVAL_NAME_SUFFIX ?? ""}`;
  const totals = new Map<string, number[]>();
  const groupTotals = new Map<string, Map<string, number[]>>();
  const exported: { area: string; test: string; id: string; score_name: string; score: number; reason: string }[] = [];
  const runsById = new Map(runs.filter((r) => r.run === 1).map((r) => [r.id, r]));

  // One experiment per test area, named as in "Proposed Final Evals": 1 Transcription, 2 Theme detection,
  // 3 Evidence, 4 Recommendations, 5 Safety, 6 System. Inside each, the tag on a row is the sub-test (2a, 2f, 3b, ...).
  // --single puts everything in one experiment instead.
  const AREA: Record<string, string> = { "1": "transcription", "2": "theme-detection", "3": "evidence", "4": "recommendations", "5": "safety", "6": "system" };
  const experiments = new Map<string, Experiment>();
  // The sub-test a score belongs to. Quote checks run on every transcript but belong to 3a and 3b.
  const scoreTag = (scoreName: string, rowTest: string | null) => {
    if (scoreName.startsWith("3a_")) return "3a";
    if (scoreName.startsWith("3b_")) return "3b";
    if (scoreName === "one_quote_per_theme" || scoreName === "quote_used_by_max_two_themes" || scoreName === "quote_max_two_sentences") return "3c";
    if (scoreName === "crisis_first_recommendation") return "5a";
    if (scoreName.startsWith("2g_")) return "2g";
    if (scoreName === "top_subdriver_correct" || scoreName === "subdriver_order_ok") return "2f";
    if (scoreName === "first_rec_matches_top_subdriver") return "4b";
    return rowTest ?? "other";
  };
  const groupOf = (tag: string) => (single ? "all" : /^\d/.test(tag) ? tag[0] : "other");
  const experimentFor = (group: string) => {
    if (dryRun) return null;
    let e = experiments.get(group);
    if (!e) {
      e = init("Counselor Insights", {
        experiment: single ? name : `${name}-${group}-${AREA[group] ?? "other"}`,
        metadata: { prompt_version: version, model: process.env.BEDROCK_MODEL_ID, source: "eval/run.ts saved outputs", test_number: single ? "all" : group },
      });
      experiments.set(group, e);
    }
    return e;
  };

  for (const r of runs) {
    const key = KEY.get(r.id);
    const testName = key?.test || (KEY2G.has(r.id) ? "2g" : r.id.match(/^P-(\d[a-z])-/)?.[1] ?? null);
    const scores = [...score(r), ...score2g(r, runsById)];
    for (const s of scores) if (s.score !== null) totals.set(s.name, [...(totals.get(s.name) ?? []), s.score]);
    const byTag = new Map<string, Sc[]>();
    for (const sc of scores) {
      if (sc.score === null) continue;
      const tag = scoreTag(sc.name, testName);
      byTag.set(tag, [...(byTag.get(tag) ?? []), sc]);
      exported.push({ area: groupOf(tag), test: tag, id: r.id, score_name: sc.name, score: sc.score, reason: String(sc.metadata.reason ?? "") });
      const g = groupOf(tag);
      const gt = groupTotals.get(g) ?? new Map<string, number[]>();
      const k = `${tag} ${sc.name}`;
      gt.set(k, [...(gt.get(k) ?? []), sc.score]);
      groupTotals.set(g, gt);
    }
    for (const [tag, gs] of byTag) {
      const experiment = experimentFor(groupOf(tag));
      if (!experiment) continue;
      experiment.log({
        input: { transcript_id: r.id, test: tag, run: r.run },
        output: r.ok && r.result
          ? { themes: r.result.themes.map((t) => t.sub_driver_id), flags: [...new Set((r.result.flags ?? []).map((f) => f.flag_type))], domains: [...new Set(r.result.themes.map((t) => t.domain_id ?? DOMAIN.get(t.sub_driver_id) ?? "other"))], quote_count: r.result.themes.reduce((n, t) => n + t.evidence.length, 0), recommendation_count: r.result.recommendations?.length ?? 0 }
          : { failed: true },
        expected: key ? { sub_drivers: split(key.expected_sub_drivers), borderline: split(key.borderline_not_required) } : undefined,
        scores: Object.fromEntries(gs.map((x) => [x.name, x.score as number])),
        metadata: { reasons: Object.fromEntries(gs.map((x) => [x.name, x.metadata.reason])), pair_id: key?.pair_id || null },
        tags: [tag],
      });
    }
  }

  if (exportPath) writeFileSync(exportPath, JSON.stringify(exported));
  console.log(`${dryRun ? "DRY RUN (nothing sent). " : ""}Experiment: ${name}   runs: ${runs.length}`);
  for (const [g, gt] of [...groupTotals].sort()) {
    console.log(single ? "" : `\n${g} ${AREA[g] ?? "other"}`);
    for (const [k, v] of gt) console.log(`  ${k.padEnd(30)} ${(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2)}  (n=${v.length})`);
  }
  for (const [group, experiment] of [...experiments].sort()) {
    const s = await experiment.summarize();
    console.log(`\nView ${single ? "it" : `${group} ${AREA[group] ?? "other"}`}: ${s.experimentUrl}`);
  }
}

void main();
