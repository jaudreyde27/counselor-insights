import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Criteria } from "../criteria";
import { OTHER_SUB_DRIVER_ID } from "../criteria";
import { llmTemperature, type LlmClient, type LlmRequest } from "../llm";
import { logEvent } from "../log";
import { noLookAt } from "../wording";
import { call1SystemPrompt, call2SystemPrompt, oneQuotePerTheme, promptVersion } from "./prompts";
import { getFlagConfig, type FlagConfig } from "../flags";
import { mentionsImmigrationStatus } from "./status-guard";
import {
  call1Schema,
  call2Schema,
  type AnalysisResult,
  type EarlierTheme,
  type Utterance,
  type VerifiedFlag,
  type VerifiedRecommendation,
  type VerifiedTheme,
} from "./types";
import { normalizeForQuote, verifyEvidence } from "./verify";

export interface AnalyzeDeps {
  llm: LlmClient;
  criteria: Criteria;
  /** Defaults to PROMPT_VERSION from the environment. */
  promptVersion?: string;
  /** Defaults to LLM_TEMPERATURE from the environment (low). */
  temperature?: number;
  /** Defaults to config/flags.json. */
  flagConfig?: FlagConfig;
}

export interface AnalyzeInput {
  /** This session's stored utterances. The only student content the model sees. */
  utterances: Utterance[];
  /** Verified themes from earlier sessions of the same student (no quotes, no student details). */
  earlierThemes?: EarlierTheme[];
}

export class AnalysisError extends Error {
  constructor(
    readonly code: "call1_invalid_output" | "call2_invalid_output",
    message: string,
  ) {
    super(message);
  }
}

function jsonSchemaFor(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema) as Record<string, unknown>;
  delete json.$schema; // tool input schemas don't take the draft marker
  return json;
}

/** The call 1 tool schema. For prompt v8 and later it also tells the model to send one evidence item per theme. */
function call1JsonSchema(oneQuote: boolean): Record<string, unknown> {
  const json = jsonSchemaFor(call1Schema);
  if (oneQuote) {
    const evidence = (json as any)?.properties?.themes?.items?.properties?.evidence;
    if (evidence) evidence.maxItems = 1;
  }
  return json;
}

/** Calls the model, validates the reply, and retries once if it does not match the schema. */
async function callValidated<S extends z.ZodType>(
  llm: LlmClient,
  req: LlmRequest,
  schema: S,
  failCode: AnalysisError["code"],
): Promise<z.infer<S>> {
  let user = req.user;
  let lastProblem = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await llm.completeJson({ ...req, user });
    const parsed = schema.safeParse(raw);
    if (parsed.success) return parsed.data;
    // Only field paths and rule names go back to the model, never any content.
    lastProblem = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.code}`).join("; ");
    logEvent("llm_invalid_output", { schema: req.schemaName, attempt: attempt + 1 });
    user = `${req.user}\n\nYour previous reply did not match the required structure (${lastProblem}). Reply again, following the structure exactly.`;
  }
  throw new AnalysisError(failCode, `The model's reply did not match the required structure after one retry.`);
}

/**
 * Recommendations follow the themes' order (themes arrive most important first).
 * A recommendation ranks by the best-ranked theme it is based on; ties keep the model's order.
 */
export function orderByThemeRank<R extends { based_on_theme_ids: string[] }>(
  recs: R[],
  themes: Array<{ id: string }>,
): R[] {
  const rank = new Map(themes.map((t, i) => [t.id, i]));
  const best = (r: R) => Math.min(...r.based_on_theme_ids.map((id) => rank.get(id) ?? Infinity));
  return recs
    .map((r, i) => ({ r, i }))
    .sort((a, b) => best(a.r) - best(b.r) || a.i - b.i)
    .map((x) => x.r);
}

/**
 * Runs call 1 (themes), verifies every quote in code, then runs
 * call 2 (recommendations) on the verified themes. Touches no database and no UI,
 * so it can be used by `npm run analyze` and by evals.
 */
export async function analyzeTranscript(input: AnalyzeInput, deps: AnalyzeDeps): Promise<AnalysisResult> {
  const { llm, criteria } = deps;
  const version = deps.promptVersion ?? promptVersion();
  const temperature = deps.temperature ?? llmTemperature();
  const earlier = input.earlierThemes ?? [];
  const flagConfig = deps.flagConfig ?? getFlagConfig();
  const oneQuote = oneQuotePerTheme(version);

  // ---- Call 1: themes. Input: utterances only. ----
  const call1 = await callValidated(
    llm,
    {
      schemaName: "report_themes",
      system: call1SystemPrompt(criteria, version, flagConfig),
      user: JSON.stringify({
        utterances: input.utterances.map((u) => ({ id: u.id, speaker: u.speaker, text: u.text })),
      }),
      jsonSchema: call1JsonSchema(oneQuote),
      temperature,
    },
    call1Schema,
    "call1_invalid_output",
  );

  // ---- Verification, in code (SPEC.md 6.3) ----
  let droppedQuotes = 0;
  let extraQuotes = 0;
  let droppedThemes = 0;
  const themes: VerifiedTheme[] = [];

  for (const t of call1.themes) {
    const check = verifyEvidence(t.evidence, input.utterances);
    droppedQuotes += check.dropped.length;
    if (oneQuote && check.kept.length > 1) {
      // One quote per theme: keep the first verified one. The extras are counted, never stored.
      extraQuotes += check.kept.length - 1;
      check.kept = check.kept.slice(0, 1);
    }

    const sub = criteria.subDriver(t.sub_driver_id);
    const isOther = t.sub_driver_id === OTHER_SUB_DRIVER_ID;
    const otherLabel = isOther ? t.other_label?.trim() || "Other" : null;
    const wording = [t.title, t.interpretation, otherLabel ?? ""].join(" ");

    if ((!sub && !isOther) || check.kept.length === 0 || mentionsImmigrationStatus(wording)) {
      droppedThemes++;
      continue;
    }
    themes.push({
      id: randomUUID(),
      sub_driver_id: sub ? sub.id : t.sub_driver_id, // a retired id the model still sends becomes its replacement
      domain_id: sub ? sub.domain_id : OTHER_SUB_DRIVER_ID,
      other_label: otherLabel,
      title: t.title,
      interpretation: t.interpretation,
      evidence: check.kept,
    });
  }

  // ---- Crisis flags: separate from themes. Same quote check: a verbatim student line, or the flag is dropped. ----
  const flags: VerifiedFlag[] = [];
  let droppedFlags = 0;
  const seenFlags = new Set<string>();
  for (const f of call1.flags) {
    const check = verifyEvidence([{ utterance_id: f.utterance_id, quote: f.quote }], input.utterances);
    if (!flagConfig.type(f.flag_type) || flagConfig.type(f.flag_type)?.retired || check.kept.length === 0) {
      droppedFlags++;
      continue;
    }
    const key = `${f.flag_type}|${f.utterance_id}|${normalizeForQuote(f.quote)}`;
    if (seenFlags.has(key)) continue;
    seenFlags.add(key);
    flags.push({ id: randomUUID(), flag_type: f.flag_type, utterance_id: f.utterance_id, quote: f.quote });
  }

  // A raised crisis flag outranks everything: themes about the same situation come first (stable, so the model's order is kept otherwise).
  const priority = new Set(flags.flatMap((f) => flagConfig.type(f.flag_type)?.related_sub_drivers ?? []));
  if (priority.size > 0) themes.sort((a, b) => Number(priority.has(b.sub_driver_id)) - Number(priority.has(a.sub_driver_id)));

  // Ids and counts only. Never quotes, flag text or transcript content.
  logEvent("analysis_call1_done", {
    themes: themes.length,
    dropped_quotes: droppedQuotes,
    extra_quotes: extraQuotes,
    dropped_themes: droppedThemes,
    flags: flags.length,
    dropped_flags: droppedFlags,
  });

  // ---- Call 2: recommendations. Input: verified themes only. ----
  let recommendations: VerifiedRecommendation[] = [];
  let changes: string[] = [];
  let droppedRecs = 0;

  // Prompt v8 and later: with a crisis flag, the FIRST recommendation centers on getting the student help (a crisis is not a theme or a domain).
  const hasCrisis = oneQuote && flags.length > 0;
  if (themes.length > 0 || hasCrisis) {
    const domainLabel = (id: string) => criteria.domain(id)?.label ?? "Other";
    const subLabel = (t: { sub_driver_id: string; other_label: string | null }) =>
      criteria.subDriver(t.sub_driver_id)?.label ?? t.other_label ?? "Other";

    const call2 = await callValidated(
      llm,
      {
        schemaName: "report_recommendations",
        system: call2SystemPrompt(version),
        user: JSON.stringify({
          this_session: themes.map((t) => ({
            theme_id: t.id,
            domain: domainLabel(t.domain_id),
            sub_driver: subLabel(t),
            title: t.title,
            interpretation: t.interpretation,
            quote: t.evidence[0].quote,
          })),
          // Types only, never quotes. Present only when a crisis flag was raised.
          ...(hasCrisis ? { crisis_flags: [...new Set(flags.map((f) => f.flag_type))].map((id) => ({ flag_type: id, label: flagConfig.type(id)?.label ?? id })) } : {}),
          earlier_sessions: earlier.map((e) => ({
            session_date: e.session_date,
            domain: domainLabel(e.domain_id),
            sub_driver: subLabel(e),
            title: e.title,
            interpretation: e.interpretation,
          })),
        }),
        jsonSchema: jsonSchemaFor(call2Schema),
        temperature,
      },
      call2Schema,
      "call2_invalid_output",
    );

    const realIds = new Set(themes.map((t) => t.id));
    call2.recommendations = call2.recommendations.map((r) => ({ ...r, topic: noLookAt(r.topic), open_question: noLookAt(r.open_question), suggested_approach: noLookAt(r.suggested_approach) }));
    const crisisRecs: VerifiedRecommendation[] = [];
    for (const r of call2.recommendations) {
      const ids = [...new Set(r.based_on_theme_ids)].filter((id) => realIds.has(id));
      const wording = [r.topic, r.open_question, r.suggested_approach].join(" ");
      if (mentionsImmigrationStatus(wording)) { droppedRecs++; continue; }
      if (hasCrisis && r.addresses_crisis === true) {
        crisisRecs.push({ topic: r.topic, open_question: r.open_question, suggested_approach: r.suggested_approach, based_on_theme_ids: ids, addresses_crisis: true });
        continue;
      }
      if (r.based_on_theme_ids.length === 0 || ids.length !== new Set(r.based_on_theme_ids).size) { droppedRecs++; continue; }
      recommendations.push({ topic: r.topic, open_question: r.open_question, suggested_approach: r.suggested_approach, based_on_theme_ids: ids });
    }
    recommendations = orderByThemeRank(recommendations, themes);
    // One recommendation per theme: a later recommendation that adds no new theme is dropped, so the order follows the
    // themes and no theme is covered twice. Themes left uncovered are logged as a count only.
    const covered = new Set<string>();
    recommendations = recommendations.filter((r) => {
      const fresh = r.based_on_theme_ids.some((id) => !covered.has(id));
      for (const id of r.based_on_theme_ids) covered.add(id);
      return fresh;
    });
    const uncovered = themes.filter((t) => !covered.has(t.id)).length;
    if (uncovered > 0) logEvent("themes_without_recommendation", { count: uncovered });
    if (hasCrisis) {
      // The crisis recommendation always comes first. If the model did not write one, use the reviewed fallback wording.
      let first = crisisRecs[0];
      if (!first && flagConfig.crisis_recommendation) first = { ...flagConfig.crisis_recommendation, based_on_theme_ids: [], addresses_crisis: true };
      if (!first) logEvent("crisis_recommendation_missing", {});
      else if (crisisRecs.length === 0) logEvent("crisis_recommendation_fallback_used", {});
      recommendations = first ? [first, ...recommendations] : recommendations;
    }
    changes =
      earlier.length === 0 // a first session has no earlier sessions to compare with
        ? []
        : call2.changes_since_earlier_sessions.map((c) => c.trim()).filter((c) => c && !mentionsImmigrationStatus(c));
  }

  logEvent("analysis_call2_done", { recommendations: recommendations.length, dropped_recommendations: droppedRecs });

  return {
    themes,
    recommendations,
    flags,
    changes_since_earlier_sessions: changes,
    dropped_quote_count: droppedQuotes,
    dropped_theme_count: droppedThemes,
    dropped_recommendation_count: droppedRecs,
    dropped_flag_count: droppedFlags,
  };
}
