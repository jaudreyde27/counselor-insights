import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { noLookAt } from "@/lib/wording";
import { call2SystemPrompt } from "@/lib/analysis/prompts";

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
    expect(p).toMatch(/name the actual situation/);
    expect(p).toMatch(/Never a generic prompt/);
  });
  it("keeps the approach to one short sentence shown first", () => {
    expect(p).toMatch(/ONE short sentence, no more than 25 words/);
    expect(p).toMatch(/shown first/);
  });
  it("leaves earlier prompt versions untouched (v9 still says Look at is allowed to exist)", () => {
    expect(readFileSync("prompts/v9/call2_recommendations.md", "utf8")).not.toMatch(/Never use the words 'Look at'/);
  });
});
