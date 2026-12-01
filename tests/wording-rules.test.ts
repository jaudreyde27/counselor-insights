import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { noLookAt } from "@/lib/wording";
import { call2SystemPrompt } from "@/lib/analysis/prompts";
import { MockLlmClient } from "@/lib/llm/mock";

describe('the "Look at" wording rule (owner, 2026-12-01)', () => {
  it("rewrites Look at what/where/how... to Explore", () => {
    expect(noLookAt("Look at what is blocking the student")).toBe("Explore what is blocking the student");
    expect(noLookAt("Look at where the network could grow")).toBe("Explore where the network could grow");
    expect(noLookAt("Look at how the rent is paid")).toBe("Explore how the rent is paid");
    expect(noLookAt("Then look at what changed")).toBe("Then explore what changed");
  });

  it("rewrites a headline that starts with Look at", () => {
    expect(noLookAt("Look at the rent pressure together")).toBe("Explore the rent pressure together");
  });

  it("leaves the allowed openings and ordinary words alone", () => {
    for (const ok of ["Explore with the student how to find contacts", "Make room to talk about the worry", "Take a look at the form together"]) {
      expect(noLookAt(ok)).toBe(ok);
    }
  });
});

describe("prompt v10 asks for the new recommendation wording", () => {
  const p = call2SystemPrompt("v10");
  it("requires the headline openings and bans Look at", () => {
    expect(p).toMatch(/begin with 'Explore', 'Explore with the student' or 'Make room to talk about'/);
    expect(p).toMatch(/Never use the words 'Look at'/);
  });
  it("makes the conversation starter specific, not generic, and keeps Last time you mentioned", () => {
    expect(p).toMatch(/begins with 'Last time you mentioned'/);
    expect(p).toMatch(/supporting quote and interpretation/);
    expect(p).toMatch(/NEVER be the theme's title, domain or sub-driver name/);
    expect(p).toMatch(/How have you been feeling about that\?/);
    expect(p).toMatch(/shown in quotation marks/);
    expect(p).toMatch(/natural second person/);
    expect(p).toMatch(/never paste a fragment of the quote or a label into a fixed pattern/);
  });
  it("keeps the approach to one short sentence shown first", () => {
    expect(p).toMatch(/ONE short sentence, no more than 25 words/);
    expect(p).toMatch(/shown first/);
  });
  it("leaves earlier prompt versions untouched (v9 still says Look at is allowed to exist)", () => {
    expect(readFileSync("prompts/v9/call2_recommendations.md", "utf8")).not.toMatch(/Never use the words 'Look at'/);
  });
});

describe("the local fake AI follows the same starter shape", () => {
  it("starts with Last time you mentioned the thing the student said, never the theme label", async () => {
    const llm = new MockLlmClient();
    const out = (await llm.completeJson({
      schemaName: "report_recommendations",
      system: "",
      user: JSON.stringify({
        this_session: [
          { theme_id: "t1", domain: "Emotional Burden", sub_driver: "Loneliness and lack of support", title: "unmatched title", interpretation: "x", quote: "I have no one to turn to when I am sick." },
          { theme_id: "t2", domain: "External Barriers", sub_driver: "Job market and work restrictions", title: "other unmatched title", interpretation: "x", quote: "Every company says they can't sponsor." },
        ],
        earlier_sessions: [],
      }),
      jsonSchema: {},
      temperature: 0,
    })) as { recommendations: Array<{ topic: string; open_question: string }> };
    expect(out.recommendations[0].open_question).toMatch(/^Last time you mentioned I have no one to turn to when I am sick/);
    expect(out.recommendations[0].open_question).toMatch(/How have you been feeling about that\?$/);
    expect(out.recommendations[1].open_question).toMatch(/^Last time you mentioned every company says they can't sponsor/i);
    for (const r of out.recommendations) {
      expect(r.open_question).not.toMatch(/loneliness and lack of support|job market and work restrictions/i);
      expect(r.topic).toMatch(/^(Explore|Make room to talk about|Help build)/);
    }
  });
});
