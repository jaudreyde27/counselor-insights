"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { splitByQuotes } from "@/lib/quote-highlight";
import { ReviewChip, ThemeReview, type ReviewState } from "./ThemeReview";
import { SmallCaps } from "./ui";

export interface WorkspaceTheme {
  id: string;
  label: string;
  domain: string;
  title: string;
  interpretation: string;
  review_status: ReviewState;
  review_reason: string | null;
  review_auto?: boolean;
  quotes: Array<{ quote: string; utterance_idx: number }>;
}

export interface WorkspaceLine {
  id: string;
  idx: number;
  speaker: "counselor" | "student";
  text: string;
}

/**
 * Themes on the left, transcript on the right. Each theme has a number; the quotes it relies on are
 * highlighted in the transcript with the same number next to them. Picking a theme (or a quote) darkens
 * its quotes and scrolls to them, so the link between a theme and its evidence is always visible.
 */
export function SessionWorkspace({
  themes,
  lines,
  transcriptAction,
  progress,
}: {
  themes: WorkspaceTheme[];
  lines: WorkspaceLine[];
  transcriptAction: ReactNode;
  /** Review progress above the themes (count, accept all, or the all-reviewed message). */
  progress?: ReactNode;
}) {
  const [activeTheme, setActiveTheme] = useState<string | null>(null);
  const [activeLine, setActiveLine] = useState<number | null>(null);

  const numberOf = useMemo(() => new Map(themes.map((t, i) => [t.id, i + 1])), [themes]);
  const itemsByLine = useMemo(() => {
    const m = new Map<number, Array<{ quote: string; id: string }>>();
    for (const t of themes) for (const q of t.quotes) m.set(q.utterance_idx, [...(m.get(q.utterance_idx) ?? []), { quote: q.quote, id: t.id }]);
    return m;
  }, [themes]);

  const scrollToLine = (idx: number) =>
    document.getElementById(`u-${idx}`)?.scrollIntoView({ block: "center", behavior: "smooth" });

  // arriving from a quote link on the student page (#u-3) selects that line and its theme
  useEffect(() => {
    const fromHash = () => {
      const m = /^#u-(\d+)$/.exec(window.location.hash);
      if (!m) return;
      const idx = Number(m[1]);
      setActiveLine(idx);
      setActiveTheme(itemsByLine.get(idx)?.[0]?.id ?? null);
      setTimeout(() => scrollToLine(idx), 50);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, [itemsByLine]);

  const pickTheme = (t: WorkspaceTheme) => {
    const same = activeTheme === t.id;
    setActiveTheme(same ? null : t.id);
    setActiveLine(null);
    if (!same && t.quotes[0]) scrollToLine(t.quotes[0].utterance_idx);
  };
  const pickQuote = (t: WorkspaceTheme, idx: number) => {
    setActiveTheme(t.id);
    setActiveLine(idx);
    scrollToLine(idx);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[2fr_3fr] lg:items-start">
      {themes.length > 0 && (
        <section aria-label="Themes" className="space-y-3 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto lg:pr-1">
          <h2 className="text-lg font-semibold">Themes in this session</h2>
          {progress}
          {themes.map((t, i) => {
            const active = activeTheme === t.id;
            return (
              <article
                key={t.id}
                className={`rounded-xl border bg-surface p-4 transition-colors ${active ? "border-accent ring-1 ring-accent/40" : "border-line"} ${t.review_status === "rejected" ? "opacity-80" : ""}`}
              >
                <button type="button" onClick={() => pickTheme(t)} className="flex w-full items-start gap-3 text-left" aria-pressed={active}>
                  <span
                    className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                      active ? "bg-accent text-white" : "bg-accent-soft text-accent-dark"
                    }`}
                  >
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs text-muted">
                      {t.domain} · {t.label}
                    </span>
                    <span className="mt-0.5 block font-semibold">{t.title}</span>
                  </span>
                  <ReviewChip status={t.review_status} />
                </button>
                <p className="mt-2 pl-9 text-sm leading-relaxed">{t.interpretation}</p>
                <ul className="mt-3 space-y-2 pl-9">
                  {t.quotes.map((q, j) => (
                    <li key={j}>
                      <button
                        type="button"
                        onClick={() => pickQuote(t, q.utterance_idx)}
                        className={`block w-full border-l-2 pl-3 text-left text-sm hover:underline ${
                          activeLine === q.utterance_idx && active ? "border-accent font-medium" : "border-accent/40"
                        }`}
                      >
                        &ldquo;{q.quote}&rdquo;
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="mt-4 border-t border-line pt-3 pl-9">
                  <ThemeReview themeId={t.id} status={t.review_status} reason={t.review_reason} auto={t.review_auto} />
                </div>
              </article>
            );
          })}
        </section>
      )}

      <section className={`rounded-xl border border-line bg-surface p-5 ${themes.length === 0 ? "lg:col-span-2" : ""}`}>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Transcript</h2>
          {transcriptAction}
        </div>
        <ol className="space-y-1">
          {lines.map((u) => {
            const segs = splitByQuotes(u.text, itemsByLine.get(u.idx) ?? []);
            const isActiveLine = activeLine === u.idx;
            return (
              <li
                key={u.id}
                id={`u-${u.idx}`}
                className={`scroll-mt-20 rounded-lg px-3 py-2 ${isActiveLine ? "bg-accent-soft outline outline-1 outline-accent/40" : ""}`}
              >
                <SmallCaps accent={u.speaker === "student"}>{u.speaker === "student" ? "Student" : "Counselor"}</SmallCaps>
                <p className="mt-0.5 text-sm">
                  {segs.map((seg, i) => {
                    if (seg.ids.length === 0) return seg.text;
                    const on = activeTheme !== null && seg.ids.includes(activeTheme);
                    return (
                      <span key={i}>
                        <mark
                          className={`rounded px-0.5 text-inherit ${on ? "bg-accent/45 font-medium" : activeTheme ? "bg-accent/10" : "bg-accent/20"}`}
                        >
                          {seg.text}
                        </mark>
                        {seg.ids.map((id) => (
                          <sup
                            key={id}
                            className={`ml-0.5 rounded-full px-1.5 py-px text-[10px] font-semibold ${
                              activeTheme === id ? "bg-accent text-white" : "bg-accent-soft text-accent-dark"
                            }`}
                          >
                            {numberOf.get(id)}
                          </sup>
                        ))}
                      </span>
                    );
                  })}
                </p>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
