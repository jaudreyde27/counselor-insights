// Which themes are current and which are past, worked out from each session's saved themes.
// Pure functions: no database, no UI. Nothing is stored separately, so a re-run analysis or a deleted session can
// never leave a stale "past" entry behind, and a theme raised again moves back to current by itself.
//
// Rules (see the Past themes spec):
// - A theme is the same theme across sessions when it has the same sub-driver (for "other", the same label).
// - Current = raised in either of the two most recent analyzed sessions. Past = anything older that has not been
//   raised since. Students with fewer than three analyzed sessions have no past themes.
// - Current order: the latest session's themes first, then themes still current from the session before it. Inside each
//   of those two groups (owner, 2026-11-27) a theme raised in MORE sessions ranks higher, because a theme the student keeps
//   coming back to is the more important one; ties keep the saved most-important-first order. A theme tied to a crisis flag
//   raised in that session (priority_sub_drivers) ranks above everything else in its group.
// - A past entry shows the theme name, the number of sessions it was raised in, the date it was last raised, why it
//   was originally flagged (its interpretation) and one quote: the most recent one, with its session date.

export interface EvidenceView {
  quote: string;
  utterance_idx: number;
}

export interface SessionThemes<T extends ThemeLike> {
  session_id: string;
  session_date: string;
  /** Most important first (the saved position order). */
  themes: T[];
  /** Sub-drivers tied to a crisis flag raised in this session: they rank first inside the session's group. */
  priority_sub_drivers?: string[];
}

export interface ThemeLike {
  id: string;
  sub_driver_id: string;
  other_label: string | null;
  title: string;
  interpretation: string;
  evidence: EvidenceView[];
}

export type CurrentTheme<T extends ThemeLike> = T & { session_id: string; session_date: string };

export interface PastTheme<T extends ThemeLike> {
  key: string;
  theme: T;
  /** Sessions the theme was raised in, across all analyzed sessions (before and after any gap). */
  session_count: number;
  last_raised_date: string;
  last_raised_session_id: string;
}

/** The two most recent sessions decide what is current. */
export const CURRENT_WINDOW = 2;

export function themeKey(t: { sub_driver_id: string; other_label: string | null }): string {
  return t.sub_driver_id === "other"
    ? `other:${(t.other_label ?? "").trim().toLowerCase()}`
    : t.sub_driver_id;
}

/** `sessions` must be newest first. */
export function splitCurrentAndPast<T extends ThemeLike>(
  sessions: SessionThemes<T>[],
): { current: CurrentTheme<T>[]; past: PastTheme<T>[] } {
  const current: CurrentTheme<T>[] = [];
  const seen = new Set<string>();
  for (const s of sessions.slice(0, CURRENT_WINDOW)) {
    for (const t of s.themes) {
      const k = themeKey(t);
      if (seen.has(k)) continue;
      seen.add(k);
      current.push({ ...t, session_id: s.session_id, session_date: s.session_date });
    }
  }

  const past = new Map<string, PastTheme<T>>();
  const counts = new Map<string, number>();
  for (const s of sessions) {
    for (const k of new Set(s.themes.map(themeKey))) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  // Sort each session's group on its own (Array.sort is stable): the latest session's themes stay ahead of the session before.
  const group = (sid: string) => current.filter((t) => t.session_id === sid);
  const priorityOf = (sid: string) => new Set(sessions.find((x) => x.session_id === sid)?.priority_sub_drivers ?? []);
  const byRecurrence = (a: { sub_driver_id: string; other_label: string | null }, b: { sub_driver_id: string; other_label: string | null }) =>
    (counts.get(themeKey(b)) ?? 1) - (counts.get(themeKey(a)) ?? 1);
  const sorted: typeof current = [];
  for (const s of sessions.slice(0, CURRENT_WINDOW)) {
    const pri = priorityOf(s.session_id);
    sorted.push(...group(s.session_id).sort((a, b) => Number(pri.has(b.sub_driver_id)) - Number(pri.has(a.sub_driver_id)) || byRecurrence(a, b)));
  }
  current.splice(0, current.length, ...sorted);
  for (const s of sessions.slice(CURRENT_WINDOW)) {
    for (const t of s.themes) {
      const k = themeKey(t);
      if (seen.has(k) || past.has(k)) continue; // newest occurrence wins
      past.set(k, {
        key: k,
        theme: t,
        session_count: counts.get(k) ?? 1,
        last_raised_date: s.session_date,
        last_raised_session_id: s.session_id,
      });
    }
  }
  return { current, past: [...past.values()] };
}
