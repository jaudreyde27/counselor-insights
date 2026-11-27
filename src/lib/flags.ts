import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

// Crisis flags: what can be flagged and the words on the card live in config/flags.json, so wording (including the
// reporting notice, which someone qualified must review) can change without a code change.

const flagTypeSchema = z.object({
  id: z.string().min(1),
  /** 1 = reporting concern, 2 = safety and wellbeing concern. */
  group: z.union([z.literal(1), z.literal(2)]),
  label: z.string().min(1),
  description: z.string().min(1),
  /** A retired type is never offered to the model and never saved as a new flag; older saved flags still display. */
  retired: z.boolean().optional(),
  /** Themes about the same situation as this flag. When the flag is raised, those themes rank first (owner, 2026-11-27: anything that qualifies as a crisis flag outranks everything else). */
  related_sub_drivers: z.array(z.string()).optional(),
});

const flagsSchema = z.object({
  version: z.string().min(1),
  card_text: z.object({
    next_step: z.string().min(1),
    reporting_notice: z.string().min(1),
    title_ix_example: z.string().min(1),
    legal_note: z.string().min(1),
  }),
  types: z.array(flagTypeSchema).min(1),
  /** Fallback first recommendation, used only when a crisis flag is raised and the model did not write one (prompt v8 and later). Someone qualified must review this wording. */
  crisis_recommendation: z
    .object({ topic: z.string().min(1), open_question: z.string().min(1), suggested_approach: z.string().min(1) })
    .optional(),
});

export type FlagType = z.infer<typeof flagTypeSchema>;
export type FlagGroup = 1 | 2;
export type FlagConfig = z.infer<typeof flagsSchema> & { type(id: string): FlagType | undefined };

/** Only sexual misconduct may mention Title IX (as an example). */
export const TITLE_IX_FLAG_TYPE = "sexual_misconduct";

export function parseFlags(raw: unknown): FlagConfig {
  const data = flagsSchema.parse(raw);
  const ids = new Set<string>();
  for (const t of data.types) {
    if (ids.has(t.id)) throw new Error(`Flag config: duplicate flag type "${t.id}"`);
    ids.add(t.id);
  }
  const byId = new Map(data.types.map((t) => [t.id, t]));
  return { ...data, type: (id: string) => byId.get(id) };
}

let cached: FlagConfig | undefined;
export function getFlagConfig(): FlagConfig {
  cached ??= parseFlags(JSON.parse(readFileSync(/* turbopackIgnore: true */ path.resolve(process.cwd(), "config", "flags.json"), "utf8")));
  return cached;
}

/** The flag types as text for the prompt, by group. */
export function renderFlagTypes(flags: FlagConfig): string {
  const line = (t: FlagType) => `- ${t.id}: ${t.description}`;
  return [
    "Reporting concerns:",
    ...flags.types.filter((t) => t.group === 1 && !t.retired).map(line),
    "",
    "Safety and wellbeing concerns:",
    ...flags.types.filter((t) => t.group === 2 && !t.retired).map(line),
  ].join("\n");
}

/** Dismiss reasons. Reporting concerns need one of the first four; a safety concern can just be dismissed early. */
export const GROUP1_REASONS = ["escalated", "assessed_no_escalation", "flagged_in_error", "other"] as const;
export const GROUP2_REASONS = ["dismissed_early"] as const;
export type DismissReason = (typeof GROUP1_REASONS)[number] | (typeof GROUP2_REASONS)[number];

export const REASON_LABELS: Record<DismissReason, string> = {
  escalated: "Escalated to the appropriate office",
  assessed_no_escalation: "Assessed and judged not to need escalation",
  flagged_in_error: "Flagged in error because the tool misread the transcript",
  other: "Other",
  dismissed_early: "Dismissed early",
};
