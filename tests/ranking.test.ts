import { describe, expect, it } from "vitest";
import { orderByThemeRank } from "@/lib/analysis/analyze";
import { call1SystemPrompt, call2SystemPrompt, DEFAULT_PROMPT_VERSION } from "@/lib/analysis/prompts";
import { loadCriteria } from "@/lib/criteria";

const themes = [{ id: "a" }, { id: "b" }, { id: "c" }];

describe("recommendations follow the theme order", () => {
  it("puts the recommendation for the top theme first", () => {
    const recs = [
      { topic: "second", based_on_theme_ids: ["b"] },
      { topic: "first", based_on_theme_ids: ["c", "a"] },
    ];
    expect(orderByThemeRank(recs, themes).map((r) => r.topic)).toEqual(["first", "second"]);
  });

  it("keeps the model's order on a tie and does not mutate the input", () => {
    const recs = [
      { topic: "x", based_on_theme_ids: ["b"] },
      { topic: "y", based_on_theme_ids: ["b"] },
    ];
    const copy = [...recs];
    expect(orderByThemeRank(recs, themes).map((r) => r.topic)).toEqual(["x", "y"]);
    expect(recs).toEqual(copy);
  });
});

describe("prompt v5 asks for an order but never a score", () => {
  const criteria = loadCriteria();
  it("is the default version", () => expect(DEFAULT_PROMPT_VERSION).toBe("v10"));
  it("call 1 asks for most important first, with impact, language, then time in session", () => {
    const p = call1SystemPrompt(criteria, "v5");
    expect(p).toMatch(/most important first/i);
    expect(p).toMatch(/Impact on daily life first/);
    expect(p).toMatch(/how strong the student's own language is/);
    expect(p).toMatch(/how much of the session the theme takes up/);
    expect(p).toMatch(/not ranked lower because it came up late/);
  });
  it("still forbids scores, numbers and severity labels", () => {
    expect(call1SystemPrompt(criteria, "v5")).toMatch(/do not add a number, score, rank field or severity label/i);
    expect(call2SystemPrompt("v5")).toMatch(/Do not add a number, score or severity label/);
  });
  it("call 2 puts the top theme first", () => {
    expect(call2SystemPrompt("v5")).toMatch(/first recommendation must address the first \(top\) theme/);
  });
});
