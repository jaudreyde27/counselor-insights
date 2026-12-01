import { readFileSync } from "node:fs";
import path from "node:path";
import type { LlmClient } from "./llm";
import { logEvent } from "./log";
import { parseTranscriptFile, roleOfLabel, type ParsedUtterance, type ParseResult } from "./transcript";
import type { Speaker } from "./analysis/types";

/** The most turns we will ask the model to label in one upload. */
const MAX_SEGMENTS = 2000;

const HELP =
  'We could not tell who is speaking in that file. Put each turn on its own line, or start each turn with "Counselor:" or "Student:".';

interface Segment {
  /** Anonymous label letter (A, B, ...) in labeled mode. Never the speaker's real label. */
  label?: string;
  text: string;
}

const LABEL_LINE = /^\s*([A-Za-z][A-Za-z0-9 .'_-]{0,29}?)\s*:\s*(\S.*)$/;

/**
 * Splits a transcript that does not use Counselor:/Student: into turns, without any model. If most lines start with
 * the same few "Name:" labels (at most four), it is "labeled" and the label is cut off and replaced by a letter.
 * Otherwise each non-empty line is one turn ("unlabeled").
 */
export function segmentLoose(raw: string): { mode: "labeled" | "unlabeled"; segments: Segment[]; labelNames: string[] } {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim()).filter(Boolean);
  const matches = lines.map((l) => LABEL_LINE.exec(l));
  const names = new Map<string, string>(); // lower-case label -> letter
  for (const m of matches) if (m && !names.has(m[1].trim().toLowerCase())) names.set(m[1].trim().toLowerCase(), "");
  const labeledLines = matches.filter(Boolean).length;
  const labeled = lines.length > 0 && names.size >= 1 && names.size <= 4 && labeledLines / lines.length >= 0.6;

  if (!labeled) return { mode: "unlabeled", segments: lines.map((text) => ({ text })), labelNames: [] };

  let next = 0;
  for (const k of names.keys()) names.set(k, String.fromCharCode(65 + next++));
  const segments: Segment[] = [];
  lines.forEach((line, i) => {
    const m = matches[i];
    if (m && names.has(m[1].trim().toLowerCase())) segments.push({ label: names.get(m[1].trim().toLowerCase()), text: m[2].trim() });
    else if (segments.length > 0) segments[segments.length - 1].text += " " + line; // more of the previous turn
    else segments.push({ label: undefined, text: line });
  });
  return { mode: "labeled", segments, labelNames: [...names.keys()] };
}

const SCHEMA = {
  type: "object",
  properties: {
    label_roles: { type: "object", additionalProperties: { type: "string", enum: ["counselor", "student"] } },
    sequence: { type: "string", pattern: "^[CS]+$" },
  },
};

function systemPrompt(): string {
  return readFileSync(/* turbopackIgnore: true */ path.resolve(process.cwd(), "prompts", "utility", "label_speakers.md"), "utf8");
}

/**
 * Reads an uploaded transcript in any layout. The strict formats (Counselor:/Student: lines, or the JSON list) never
 * touch the model. Anything else is split in code, and the model only decides WHO is speaking: it sees the transcript
 * text with the speakers' own labels replaced by letters, and answers with roles only. The words are never rewritten:
 * every turn keeps the exact text from the file, so quote checking still works.
 */
export async function readTranscriptFile(fileName: string, content: string, llm: LlmClient | (() => LlmClient), temperature = 0): Promise<ParseResult> {
  const text = content.replace(/^﻿/, "");
  const looksJson = /\.json$/i.test(fileName) || text.trimStart().startsWith("[");
  const loose = looksJson ? null : segmentLoose(text);
  // "Student:" mixed with another label (for example "Dr. Lee:") must not be read as one speaker, so it goes to the model.
  const hasOtherLabels = !!loose && loose.mode === "labeled" && loose.labelNames.some((n) => roleOfLabel(n) === null);

  if (!hasOtherLabels) {
    const strict = parseTranscriptFile(fileName, content);
    if (strict.ok) return strict;
    // Too large, or JSON that is unreadable: those errors are not about labels.
    if (looksJson || /too large/i.test(strict.error)) return strict;
  }

  const { mode, segments } = loose ?? segmentLoose(text);
  if (segments.length < 2 || segments.length > MAX_SEGMENTS) {
    return { ok: false, error: segments.length < 2 ? HELP : "That transcript has too many turns to read. Please split it into shorter files." };
  }

  let reply: unknown;
  try {
    reply = await (typeof llm === "function" ? llm() : llm).completeJson({
      schemaName: "label_speakers",
      system: systemPrompt(),
      user: JSON.stringify({ mode, segments: segments.map((s, i) => ({ n: i + 1, ...(s.label ? { label: s.label } : {}), text: s.text })) }),
      jsonSchema: SCHEMA,
      temperature,
    });
  } catch {
    logEvent("speaker_labels_failed", { mode, segments: segments.length, reason: "model_error" });
    return { ok: false, error: 'We could not read who is speaking in that file right now. Try again, or start each turn with "Counselor:" or "Student:".' };
  }

  const roles = rolesFrom(reply, mode, segments);
  if (!roles) {
    logEvent("speaker_labels_failed", { mode, segments: segments.length, reason: "bad_reply" });
    return { ok: false, error: HELP };
  }
  const utterances: ParsedUtterance[] = segments.map((s, i) => ({ speaker: roles[i], text: s.text }));
  if (!utterances.some((u) => u.speaker === "student")) {
    logEvent("speaker_labels_failed", { mode, segments: segments.length, reason: "no_student" });
    return { ok: false, error: 'We could not find the student in that file. Start the student\'s turns with "Student:".' };
  }
  logEvent("speaker_labels_inferred", { mode, segments: segments.length });
  return { ok: true, utterances };
}

/** One role per segment from the model's reply, or null if the reply cannot be trusted. */
function rolesFrom(reply: unknown, mode: "labeled" | "unlabeled", segments: Segment[]): Speaker[] | null {
  if (!reply || typeof reply !== "object") return null;
  const r = reply as { label_roles?: unknown; sequence?: unknown };
  if (mode === "unlabeled") {
    if (typeof r.sequence !== "string" || r.sequence.length !== segments.length || !/^[CS]+$/.test(r.sequence)) return null;
    return [...r.sequence].map((c) => (c === "C" ? "counselor" : "student"));
  }
  if (!r.label_roles || typeof r.label_roles !== "object") return null;
  const map = r.label_roles as Record<string, unknown>;
  const out: Speaker[] = [];
  for (const s of segments) {
    const role = s.label ? (typeof map[s.label] === "string" ? roleOfLabel(map[s.label] as string) : null) : null;
    if (!role) return null;
    out.push(role);
  }
  return out;
}
