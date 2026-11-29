import { describe, expect, it } from "vitest";
import { splitByQuotes } from "@/lib/quote-highlight";

const q = (quote: string, id = "a") => ({ quote, id });

describe("splitByQuotes", () => {
  it("marks a quote inside a longer line", () => {
    const segs = splitByQuotes("Honestly, I miss my mom's cooking a lot.", [q("I miss my mom's cooking")]);
    expect(segs.map((s) => s.text).join("")).toBe("Honestly, I miss my mom's cooking a lot.");
    expect(segs.filter((s) => s.ids.length).map((s) => s.text)).toEqual(["I miss my mom's cooking"]);
  });

  it("ignores case and punctuation differences", () => {
    const segs = splitByQuotes("It's fine, really.", [q("its FINE really")]);
    expect(segs.some((s) => s.ids.length)).toBe(true);
  });

  it("returns the line unchanged when nothing matches", () => {
    expect(splitByQuotes("hello there", [q("goodbye")])).toEqual([{ text: "hello there", ids: [] }]);
  });

  it("merges overlapping quotes and keeps both themes", () => {
    const segs = splitByQuotes("one two three four", [q("one two three", "a"), q("two three four", "b")]);
    expect(segs).toEqual([{ text: "one two three four", ids: ["a", "b"] }]);
  });
});
