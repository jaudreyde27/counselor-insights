import type { Evidence, Utterance } from "./types";

/**
 * Lowercases and reduces text to words separated by single spaces, so that
 * differences in case, spacing and punctuation (including curly vs straight
 * quotes) do not matter when comparing a quote to an utterance.
 */
export function normalizeForQuote(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['‘’ʼ`´]/g, "") // it's / it’s / its all compare equal
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Splits a quote at its cut marks ("...", "…" or "[...]") into the pieces that were actually said. */
export function quotePieces(quote: string): string[] {
  return quote.split(/\.\.\.|…|\[\.\.\.\]/).map((p) => p.trim()).filter((p) => normalizeForQuote(p) !== "");
}

/**
 * Finds the pieces of a quote in order, starting in the utterance the model named. Each piece must be one contiguous
 * run of whole words inside one STUDENT utterance. The first piece must be in the named utterance; later pieces come
 * later in the same utterance or in later student utterances (counselor lines in between are skipped, never quoted).
 * A quote without cut marks is one piece, so the old rule (one contiguous run in one utterance) still holds.
 * Returns true when every piece is found in order.
 */
function piecesFoundInOrder(pieces: string[], utterances: Utterance[], startIndex: number): boolean {
  let u = startIndex;
  let from = 0; // word offset inside utterance u where the next piece may start
  for (const piece of pieces) {
    const words = normalizeForQuote(piece);
    let found = false;
    while (u < utterances.length && !found) {
      const cur = utterances[u];
      if (cur.speaker !== "student") { u++; from = 0; continue; }
      const text = ` ${normalizeForQuote(cur.text)} `;
      const at = text.indexOf(` ${words} `, from);
      if (at >= 0) {
        found = true;
        from = at + words.length + 1; // the next piece must start after this one
      } else if (u === startIndex && piece === pieces[0]) {
        return false; // the first piece must sit in the named utterance
      } else {
        u++; from = 0;
      }
    }
    if (!found) return false;
  }
  return true;
}

export type DropReason = "empty_quote" | "unknown_utterance" | "wrong_speaker" | "quote_not_found";

export interface EvidenceCheck {
  kept: Evidence[];
  dropped: Array<{ evidence: Evidence; reason: DropReason }>;
}

/**
 * Verifies evidence items against the stored utterances (SPEC.md 6.3):
 * 1. the utterance id must exist in this session,
 * 2. the quote must appear as a contiguous run of whole words in that utterance (after normalizing case, whitespace
 *    and punctuation on both sides). A quote shortened with "..." is checked piece by piece, in order, each piece
 *    word for word in a student utterance, starting at the named one and possibly continuing in later student turns,
 * 3. the utterance must be the student's (themes are about the student).
 * Anything that fails is dropped. This is code, never the model.
 */
export function verifyEvidence(items: Evidence[], utterances: Utterance[]): EvidenceCheck {
  const byId = new Map(utterances.map((u) => [u.id, u]));
  const kept: Evidence[] = [];
  const dropped: EvidenceCheck["dropped"] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const quote = normalizeForQuote(item.quote);
    const utterance = byId.get(item.utterance_id);
    let reason: DropReason | null = null;

    if (!quote) reason = "empty_quote";
    else if (!utterance) reason = "unknown_utterance";
    else if (utterance.speaker !== "student") reason = "wrong_speaker";
    else if (!piecesFoundInOrder(quotePieces(item.quote), utterances, utterances.indexOf(utterance))) reason = "quote_not_found";

    if (reason) {
      dropped.push({ evidence: item, reason });
      continue;
    }
    const key = `${item.utterance_id}|${quote}`;
    if (seen.has(key)) continue; // exact repeat: keep one, not counted as a failure
    seen.add(key);
    kept.push(item);
  }
  return { kept, dropped };
}
