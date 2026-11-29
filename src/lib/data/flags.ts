// Which crisis flags are active, and what the history shows, worked out from each session's saved sightings and the
// counselor's dismissals. Pure functions: no database, no UI.
//
// Rules (see the Crisis flags spec):
// - One card per flag type. Its drop-down lists the quote and session date of every sighting it covers.
// - Reporting concerns (group 1) stay until the counselor dismisses them, with a recorded reason.
// - Safety and wellbeing concerns (group 2) stay until two analyzed sessions in a row pass without the concern, or the
//   counselor dismisses them early. They then leave the banner but stay in the history.
// - A dismissal closes the sightings in sessions up to `covers_through`. A later session that raises the concern
//   again starts a new card.

import type { FlagConfig, FlagGroup } from "../flags";

/** How many analyzed sessions in a row without the concern before a safety flag leaves the banner. */
export const QUIET_SESSIONS_BEFORE_FADING = 2;

export interface FlagSightingRow {
  flag_type: string;
  session_id: string;
  session_date: string;
  quote: string;
  utterance_idx: number;
}

export interface FlagDismissalRow {
  id: string;
  flag_type: string;
  reason: string;
  note: string;
  escalation_date: string | null;
  covers_through: string;
  dismissed_by_name: string;
  dismissed_at: string;
}

export interface FlagCard {
  flag_type: string;
  label: string;
  group: FlagGroup;
  /** Newest first. */
  sightings: FlagSightingRow[];
  latest_date: string;
}

export interface FlagHistoryEntry {
  flag_type: string;
  label: string;
  group: FlagGroup;
  first_date: string;
  last_date: string;
  status: "dismissed" | "faded";
  dismissal: FlagDismissalRow | null;
  sightings: FlagSightingRow[];
}

/**
 * `sessions` are the student's analyzed sessions, newest first (so a session's index is how many analyzed sessions
 * are newer than it). Sightings come only from each session's current analysis run.
 */
export function buildFlagState(
  config: FlagConfig,
  sessions: Array<{ id: string }>,
  sightings: FlagSightingRow[],
  dismissals: FlagDismissalRow[],
): { active: FlagCard[]; history: FlagHistoryEntry[] } {
  const pos = new Map(sessions.map((s, i) => [s.id, i]));
  const active: FlagCard[] = [];
  const history: FlagHistoryEntry[] = [];

  for (const type of config.types) {
    const mine = sightings
      .filter((x) => x.flag_type === type.id && pos.has(x.session_id))
      .sort((a, b) => (pos.get(b.session_id)! - pos.get(a.session_id)!) || a.utterance_idx - b.utterance_idx); // oldest first
    if (mine.length === 0) continue;
    const typeDismissals = dismissals.filter((d) => d.flag_type === type.id);

    // Split into episodes (one card each).
    const episodes: FlagSightingRow[][] = [];
    for (const x of mine) {
      const cur = episodes[episodes.length - 1];
      const prev = cur?.[cur.length - 1];
      let boundary = !cur;
      if (prev) {
        const dismissedBetween = typeDismissals.some((d) => prev.session_date <= d.covers_through && d.covers_through < x.session_date);
        const quietBetween =
          type.group === 2 && pos.get(prev.session_id)! - pos.get(x.session_id)! - 1 >= QUIET_SESSIONS_BEFORE_FADING;
        boundary = dismissedBetween || quietBetween;
      }
      if (boundary) episodes.push([x]);
      else cur.push(x);
    }

    episodes.forEach((ep, i) => {
      const last = ep[ep.length - 1];
      const next = episodes[i + 1]?.[0];
      const dismissal =
        typeDismissals
          .filter((d) => last.session_date <= d.covers_through && (!next || d.covers_through < next.session_date))
          .sort((a, b) => a.covers_through.localeCompare(b.covers_through))[0] ?? null;
      const newestFirst = [...ep].reverse();
      const faded = type.group === 2 && pos.get(last.session_id)! >= QUIET_SESSIONS_BEFORE_FADING;
      if (dismissal || faded) {
        history.push({
          flag_type: type.id,
          label: type.label,
          group: type.group,
          first_date: ep[0].session_date,
          last_date: last.session_date,
          status: dismissal ? "dismissed" : "faded",
          dismissal,
          sightings: newestFirst,
        });
      } else {
        active.push({ flag_type: type.id, label: type.label, group: type.group, sightings: newestFirst, latest_date: last.session_date });
      }
    });
  }

  // Reporting concerns first, then safety concerns; newest first within each.
  active.sort((a, b) => a.group - b.group || b.latest_date.localeCompare(a.latest_date));
  history.sort((a, b) => b.last_date.localeCompare(a.last_date));
  return { active, history };
}

export interface DismissInput {
  reason: string;
  note: string;
  escalation_date: string | null;
}

/** Checks a dismissal against the rules. Returns an error message, or null when it is fine. */
export function validateDismissal(
  group: FlagGroup,
  input: DismissInput,
  today: string,
  isValidDate: (v: string) => boolean,
): string | null {
  const allowed = group === 1 ? ["escalated", "assessed_no_escalation", "flagged_in_error", "other"] : ["dismissed_early"];
  if (!allowed.includes(input.reason)) return "Choose a reason.";
  const needsNote = !["flagged_in_error", "dismissed_early"].includes(input.reason);
  if (needsNote && input.note.trim().length === 0) return "Add a short note.";
  if (input.note.length > 1000) return "The note is too long.";
  if (input.reason === "escalated") {
    if (!input.escalation_date || !isValidDate(input.escalation_date)) return "Enter the escalation date.";
    if (input.escalation_date > today) return "The escalation date cannot be in the future.";
  } else if (input.escalation_date) {
    return "An escalation date only goes with that reason.";
  }
  return null;
}
