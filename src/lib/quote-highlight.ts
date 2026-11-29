export interface QuoteItem {
  quote: string;
  /** which theme the quote supports */
  id: string;
}

export interface Segment {
  text: string;
  /** themes whose quotes cover this piece (empty for plain text) */
  ids: string[];
}

/**
 * Splits one transcript line into plain and quoted pieces so the quotes the analysis relied on
 * can be highlighted, and says which themes each quoted piece supports. Matching ignores case,
 * spacing and punctuation, the same way quote checking does.
 */
export function splitByQuotes(line: string, items: QuoteItem[]): Segment[] {
  const ranges: Array<{ start: number; end: number; ids: string[] }> = [];
  for (const { quote, id } of items) {
    // apostrophes are dropped from the quote, like quote checking does, and allowed anywhere inside a word of the line
    const words = quote.replace(/['‘’ʼ`´]/g, "").match(/[\p{L}\p{N}]+/gu);
    if (!words?.length) continue;
    const apos = "['‘’ʼ`´]?";
    const pattern = words.map((w) => [...w].join(apos)).join("[^\\p{L}\\p{N}]+");
    const m = new RegExp(pattern, "iu").exec(line);
    if (m) ranges.push({ start: m.index, end: m.index + m[0].length, ids: [id] });
  }
  ranges.sort((a, b) => a.start - b.start);

  // merge overlapping ranges, keeping every theme that touches them
  const merged: typeof ranges = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) {
      last.end = Math.max(last.end, r.end);
      for (const id of r.ids) if (!last.ids.includes(id)) last.ids.push(id);
    } else merged.push({ ...r, ids: [...r.ids] });
  }

  const out: Segment[] = [];
  let pos = 0;
  for (const r of merged) {
    if (r.start > pos) out.push({ text: line.slice(pos, r.start), ids: [] });
    out.push({ text: line.slice(r.start, r.end), ids: r.ids });
    pos = r.end;
  }
  if (pos < line.length) out.push({ text: line.slice(pos), ids: [] });
  return out.length ? out : [{ text: line, ids: [] }];
}
