import { describe, expect, it } from "vitest";
import { readTranscriptFile, segmentLoose } from "@/lib/transcript-reader";
import type { LlmClient, LlmRequest } from "@/lib/llm";

// Fictional transcripts only. The model is a script: it records what it was sent and returns what the test says.
class Script implements LlmClient {
  readonly modelId = "script";
  readonly requests: LlmRequest[] = [];
  constructor(private reply: unknown | (() => never)) {}
  async completeJson(req: LlmRequest) {
    this.requests.push(req);
    if (typeof this.reply === "function") return (this.reply as () => never)();
    return this.reply;
  }
}
const never = () => new Script(() => { throw new Error("the model must not be called"); });

describe("transcripts with the usual labels never reach the model", () => {
  it("reads Counselor: and Student: lines (and the wider label words) without a model call", async () => {
    const llm = never();
    const res = await readTranscriptFile("a.txt", "Therapist: How are you?\nClient: Tired.\nCounselor: Tell me more.\nStudent: Exams.", llm);
    expect(res).toEqual({
      ok: true,
      utterances: [
        { speaker: "counselor", text: "How are you?" },
        { speaker: "student", text: "Tired." },
        { speaker: "counselor", text: "Tell me more." },
        { speaker: "student", text: "Exams." },
      ],
    });
    expect(llm.requests).toHaveLength(0);
  });

  it("reads the JSON list, including capitalized or alternative speaker names", async () => {
    const llm = never();
    const res = await readTranscriptFile("a.json", JSON.stringify([{ speaker: "Counselor", text: "Hi" }, { speaker: "CLIENT", text: "Hello" }]), llm);
    expect(res.ok && res.utterances.map((u) => u.speaker)).toEqual(["counselor", "student"]);
    expect(llm.requests).toHaveLength(0);
  });

  it("does not call the model for a file that is too large or for unreadable JSON", async () => {
    const llm = never();
    expect((await readTranscriptFile("a.txt", "x".repeat(200_001), llm)).ok).toBe(false);
    expect((await readTranscriptFile("a.json", "{not json", llm)).ok).toBe(false);
    expect(llm.requests).toHaveLength(0);
  });
});

describe("splitting a transcript that has other labels or none", () => {
  it("replaces up to four speaker labels with letters and keeps the words exactly", () => {
    const out = segmentLoose("Dr. Lee: How was the week?\nMei: Long.\nThe exams were hard.\nDr. Lee: Say more.");
    expect(out.mode).toBe("labeled");
    expect(out.segments).toEqual([
      { label: "A", text: "How was the week?" },
      { label: "B", text: "Long. The exams were hard." },
      { label: "A", text: "Say more." },
    ]);
    expect(out.labelNames).toEqual(["dr. lee", "mei"]);
  });

  it("treats lines with no labels as one turn per line", () => {
    const out = segmentLoose("How was the week?\n\nLong.\r\nSay more.");
    expect(out).toMatchObject({ mode: "unlabeled", segments: [{ text: "How was the week?" }, { text: "Long." }, { text: "Say more." }] });
  });

  it("does not read a stray 'Note:' in speech as a speaker label", () => {
    const out = segmentLoose("How was it?\nNote: I slept badly.\nWhat else?\nNothing.\nOkay.");
    expect(out.mode).toBe("unlabeled");
  });
});

describe("reading with the model (any other layout)", () => {
  it("maps unknown labels to roles, sends letters instead of the real labels, and keeps the exact text", async () => {
    const llm = new Script({ label_roles: { A: "counselor", B: "student" } });
    const res = await readTranscriptFile("a.txt", "Dr. Lee: How was the week?\nMei Tanaka: Long. The exams were hard.\nDr. Lee: Say more.", llm);
    expect(res).toEqual({
      ok: true,
      utterances: [
        { speaker: "counselor", text: "How was the week?" },
        { speaker: "student", text: "Long. The exams were hard." },
        { speaker: "counselor", text: "Say more." },
      ],
    });
    expect(llm.requests).toHaveLength(1);
    expect(llm.requests[0].schemaName).toBe("label_speakers");
    const sent = llm.requests[0].user;
    expect(sent).not.toContain("Lee");
    expect(sent).not.toContain("Mei");
    expect(sent).toContain('"label":"A"');
    expect(llm.requests[0].system).toMatch(/who is speaking/i);
  });

  it("sends mixed labels (Student: plus another name) to the model instead of merging them into one speaker", async () => {
    const llm = new Script({ label_roles: { A: "student", B: "counselor" } });
    const res = await readTranscriptFile("a.txt", "Student: I am tired.\nDr. Lee: Tell me more.\nStudent: Exams.", llm);
    expect(res.ok && res.utterances.map((u) => [u.speaker, u.text])).toEqual([
      ["student", "I am tired."],
      ["counselor", "Tell me more."],
      ["student", "Exams."],
    ]);
  });

  it("labels a transcript with no labels at all, one character per turn", async () => {
    const llm = new Script({ sequence: "CSCS" });
    const res = await readTranscriptFile("a.txt", "How was the week?\nLong.\nSay more.\nThe exams.", llm);
    expect(res.ok && res.utterances.map((u) => u.speaker)).toEqual(["counselor", "student", "counselor", "student"]);
    expect(JSON.parse(llm.requests[0].user)).toMatchObject({ mode: "unlabeled", segments: [{ n: 1, text: "How was the week?" }, { n: 2 }, { n: 3 }, { n: 4 }] });
  });

  it("refuses a reply that is the wrong length, has bad characters, or misses a label", async () => {
    for (const reply of [{ sequence: "CS" }, { sequence: "CSXS" }, { sequence: 5 }, {}, null, "student"]) {
      const res = await readTranscriptFile("a.txt", "How was the week?\nLong.\nSay more.\nThe exams.", new Script(reply));
      expect(res.ok).toBe(false);
    }
    const missing = await readTranscriptFile("a.txt", "Dr. Lee: Hi there.\nMei: Hello.", new Script({ label_roles: { A: "counselor" } }));
    expect(missing.ok).toBe(false);
  });

  it("says so when no turn is the student's", async () => {
    const res = await readTranscriptFile("a.txt", "How was the week?\nSay more.", new Script({ sequence: "CC" }));
    expect(res).toMatchObject({ ok: false });
    expect(!res.ok && res.error).toMatch(/student/i);
  });

  it("gives a plain message (and no crash) when the model is unavailable", async () => {
    const res = await readTranscriptFile("a.txt", "How was the week?\nLong.", new Script(() => { throw new Error("Too many tokens per day"); }));
    expect(res).toMatchObject({ ok: false });
    expect(!res.ok && res.error).toMatch(/right now/i);
    expect(!res.ok && res.error).not.toMatch(/tokens/i);
  });

  it("asks for line breaks when the whole file is a single block", async () => {
    const llm = new Script({ sequence: "C" });
    const res = await readTranscriptFile("a.txt", "How was the week? Long. Say more.", llm);
    expect(res).toMatchObject({ ok: false });
    expect(llm.requests).toHaveLength(0);
  });

  it("builds the model only when it is needed (a factory is not called for the usual labels)", async () => {
    let built = 0;
    await readTranscriptFile("a.txt", "Counselor: Hi.\nStudent: Hello.", () => { built++; return new Script({}); });
    expect(built).toBe(0);
    await readTranscriptFile("a.txt", "Hi there.\nHello.", () => { built++; return new Script({ sequence: "CS" }); });
    expect(built).toBe(1);
  });
});
