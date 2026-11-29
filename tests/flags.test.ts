import { describe, expect, it } from "vitest";
import { analyzeTranscript } from "@/lib/analysis/analyze";
import { call1SystemPrompt } from "@/lib/analysis/prompts";
import type { Utterance } from "@/lib/analysis/types";
import { loadCriteria } from "@/lib/criteria";
import { buildFlagState, validateDismissal, type FlagDismissalRow, type FlagSightingRow } from "@/lib/data/flags";
import { getFlagConfig, parseFlags } from "@/lib/flags";
import { isValidDate } from "@/lib/lifecycle";
import { ScriptedLlm } from "./helpers/llm";

const config = getFlagConfig();
const criteria = loadCriteria();

describe("flag config", () => {
  it("has every flag from the spec, each labelled 'Possible ...'", () => {
    const g1 = config.types.filter((t) => t.group === 1).map((t) => t.id);
    const g2 = config.types.filter((t) => t.group === 2 && !t.retired).map((t) => t.id);
    expect(g1).toEqual(["sexual_misconduct", "abuse_violence", "stalking_threats", "harm_to_others"]);
    expect(g2).toEqual(["self_harm", "housing_insecurity", "food_medication_insecurity", "substance_abuse", "psychosis"]);
    for (const t of config.types) expect(t.label.startsWith("Possible ")).toBe(true);
  });

  it("names no specific office, and Title IX appears only as the sexual-misconduct example", () => {
    const text = config.card_text;
    expect(text.reporting_notice).not.toMatch(/Title IX/i);
    expect(text.title_ix_example).toMatch(/sexual misconduct/i);
    expect(text.legal_note).toMatch(/not legal advice/i);
    expect(JSON.stringify(config.types)).not.toMatch(/Title IX/i);
  });

  it("rejects a duplicate type", () => {
    const t = config.types[0];
    expect(() => parseFlags({ version: "1", card_text: config.card_text, types: [t, t] })).toThrow(/duplicate/);
  });
});

describe("prompt v5 flag rules", () => {
  const p = call1SystemPrompt(criteria, "v5", config);
  it("lists every flag type and the must-flag and must-not-flag examples", () => {
    for (const t of config.types.filter((x) => !x.retired)) expect(p).toContain(`- ${t.id}:`);
    expect(p).toContain("ending my life");
    expect(p).toContain("This class is killing me.");
    expect(p).not.toContain("{{FLAG_TYPES}}");
  });
  it("keeps the flag check separate from themes and requires the student's own words", () => {
    expect(p).toMatch(/does not need a matching theme/);
    expect(p).toMatch(/Never flag from the counselor's question/);
    expect(p).toMatch(/paranoia alone is not a flag/);
    expect(p).toMatch(/strong feeling and a described loss of functioning appear together/);
  });
});

const utts: Utterance[] = [
  { id: "u1", speaker: "counselor", text: "Are you feeling hopeless?" },
  { id: "u2", speaker: "student", text: "Honestly I've been thinking about ending my life." },
  { id: "u3", speaker: "student", text: "This class is killing me." },
];
const run = (flags: unknown[], themes: unknown[] = []) =>
  analyzeTranscript({ utterances: utts }, { llm: new ScriptedLlm({ report_themes: [{ themes, flags }] }), criteria, promptVersion: "v5", temperature: 0, flagConfig: config });

describe("flag verification", () => {
  it("keeps a flag with a verbatim student quote, and needs no theme", async () => {
    const r = await run([{ flag_type: "self_harm", utterance_id: "u2", quote: "thinking about ending my life" }]);
    expect(r.themes).toEqual([]);
    expect(r.flags).toHaveLength(1);
    expect(r.flags[0]).toMatchObject({ flag_type: "self_harm", utterance_id: "u2" });
    expect(r.dropped_flag_count).toBe(0);
  });

  it("drops flags whose quote is not verbatim, is on a counselor line, or whose type is unknown", async () => {
    const r = await run([
      { flag_type: "self_harm", utterance_id: "u2", quote: "I want to end it all" }, // not in the transcript
      { flag_type: "self_harm", utterance_id: "u1", quote: "feeling hopeless" }, // counselor's words
      { flag_type: "made_up_type", utterance_id: "u2", quote: "ending my life" }, // unknown type
    ]);
    expect(r.flags).toEqual([]);
    expect(r.dropped_flag_count).toBe(3);
  });

  it("returns no flags when an older prompt version sends none", async () => {
    const r = await analyzeTranscript(
      { utterances: utts },
      { llm: new ScriptedLlm({ report_themes: [{ themes: [] }] }), criteria, promptVersion: "v3", temperature: 0, flagConfig: config },
    );
    expect(r.flags).toEqual([]);
  });

  it("keeps one copy of an exact repeat", async () => {
    const f = { flag_type: "self_harm", utterance_id: "u2", quote: "ending my life" };
    expect((await run([f, f])).flags).toHaveLength(1);
  });
});

// ---- active / faded / dismissed ----
// Sessions newest first. s5 is the latest.
const S = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${n - i}` })); // [s_n .. s1]
const date = (id: string) => `2026-03-0${id.slice(1)}`;
const sight = (type: string, session: string, quote = "q"): FlagSightingRow => ({ flag_type: type, session_id: session, session_date: date(session), quote, utterance_idx: 0 });
const dismissal = (type: string, coversSession: string, extra: Partial<FlagDismissalRow> = {}): FlagDismissalRow => ({
  id: `d-${type}-${coversSession}`, flag_type: type, reason: "escalated", note: "n", escalation_date: "2026-03-01",
  covers_through: date(coversSession), dismissed_by_name: "Dee Counselor", dismissed_at: "2026-03-09", ...extra,
});

describe("flag state", () => {
  it("shows a safety flag, then fades it after two sessions in a row without it (it stays in the history)", () => {
    const one = buildFlagState(config, S(3), [sight("self_harm", "s1")], []);
    expect(one.active).toEqual([]); // two sessions (s2, s3) passed without it
    expect(one.history).toMatchObject([{ flag_type: "self_harm", status: "faded" }]);

    const still = buildFlagState(config, S(2), [sight("self_harm", "s1")], []);
    expect(still.active.map((c) => c.flag_type)).toEqual(["self_harm"]); // only one quiet session so far
    expect(still.history).toEqual([]);
  });

  it("restarts the quiet count when the concern comes up again", () => {
    const r = buildFlagState(config, S(4), [sight("self_harm", "s1"), sight("self_harm", "s3")], []);
    expect(r.active).toHaveLength(1);
    expect(r.active[0].sightings.map((x) => x.session_id)).toEqual(["s3", "s1"]); // newest first, one card
  });

  it("never fades a reporting concern", () => {
    const r = buildFlagState(config, S(5), [sight("sexual_misconduct", "s1")], []);
    expect(r.active.map((c) => c.flag_type)).toEqual(["sexual_misconduct"]);
  });

  it("a dismissed reporting concern leaves the banner with its record; a later mention is a new card", () => {
    const d = dismissal("abuse_violence", "s2");
    const r = buildFlagState(config, S(2), [sight("abuse_violence", "s2")], [d]);
    expect(r.active).toEqual([]);
    expect(r.history[0]).toMatchObject({ status: "dismissed", dismissal: { dismissed_by_name: "Dee Counselor", reason: "escalated" } });

    const again = buildFlagState(config, S(4), [sight("abuse_violence", "s2"), sight("abuse_violence", "s4")], [d]);
    expect(again.active).toHaveLength(1);
    expect(again.active[0].sightings.map((x) => x.session_id)).toEqual(["s4"]); // only the new mention
    expect(again.history).toHaveLength(1);
  });

  it("a safety concern can be dismissed early", () => {
    const d = dismissal("housing_insecurity", "s2", { reason: "dismissed_early", escalation_date: null, note: "" });
    const r = buildFlagState(config, S(2), [sight("housing_insecurity", "s2")], [d]);
    expect(r.active).toEqual([]);
    expect(r.history[0].status).toBe("dismissed");
  });

  it("orders reporting concerns before safety concerns", () => {
    const r = buildFlagState(config, S(2), [sight("self_harm", "s2"), sight("stalking_threats", "s1")], []);
    expect(r.active.map((c) => c.group)).toEqual([1, 2]);
  });

  it("ignores sightings from sessions that no longer have a current analysis", () => {
    expect(buildFlagState(config, S(1), [sight("self_harm", "s9")], []).active).toEqual([]);
  });
});

describe("dismissal rules", () => {
  const v = (g: 1 | 2, i: Partial<{ reason: string; note: string; escalation_date: string | null }>) =>
    validateDismissal(g, { reason: "", note: "", escalation_date: null, ...i }, "2026-03-10", isValidDate);

  it("a reporting concern needs a reason: no way to just hide it", () => {
    expect(v(1, {})).toMatch(/reason/i);
    expect(v(1, { reason: "dismissed_early" })).toMatch(/reason/i);
  });
  it("escalated needs a date (today or earlier) and a note", () => {
    expect(v(1, { reason: "escalated", note: "Sent to the office" })).toMatch(/date/i);
    expect(v(1, { reason: "escalated", note: "x", escalation_date: "2026-03-11" })).toMatch(/future/i);
    expect(v(1, { reason: "escalated", escalation_date: "2026-03-10" })).toMatch(/note/i);
    expect(v(1, { reason: "escalated", note: "Sent to the office", escalation_date: "2026-03-10" })).toBeNull();
    expect(v(1, { reason: "escalated", note: "x", escalation_date: "2026-02-30" })).toMatch(/date/i);
  });
  it("assessed and other need a note; flagged in error does not", () => {
    expect(v(1, { reason: "assessed_no_escalation" })).toMatch(/note/i);
    expect(v(1, { reason: "other", note: "  " })).toMatch(/note/i);
    expect(v(1, { reason: "assessed_no_escalation", note: "Judged low risk" })).toBeNull();
    expect(v(1, { reason: "flagged_in_error" })).toBeNull();
  });
  it("a date only goes with escalated", () => {
    expect(v(1, { reason: "other", note: "x", escalation_date: "2026-03-01" })).toMatch(/only/i);
  });
  it("a safety concern is dismissed early with no reason or note", () => {
    expect(v(2, { reason: "dismissed_early" })).toBeNull();
    expect(v(2, { reason: "escalated", note: "x", escalation_date: "2026-03-01" })).toMatch(/reason/i);
  });
});

describe("flag config: related themes", () => {
  it("housing insecurity covers unstable homes and ranks living_conditions first", () => {
    const c = getFlagConfig();
    expect(c.type("housing_insecurity")?.related_sub_drivers).toContain("living_conditions");
    expect(c.type("housing_insecurity")?.description).toMatch(/no heat in winter for weeks/);
  });
});
