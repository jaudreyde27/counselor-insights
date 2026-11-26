import type { PoolClient } from "pg";
import { getFlagConfig, type FlagGroup } from "../flags";
import { audit } from "./audit";
import {
  buildFlagState,
  validateDismissal,
  type DismissInput,
  type FlagDismissalRow,
  type FlagSightingRow,
} from "./flags";
import { isValidDate, pacificDate } from "../lifecycle";

/** The student's analyzed sessions (newest first), flag sightings from each session's current run, and dismissals. */
export async function loadFlagInputs(client: PoolClient, studentId: string) {
  const sessions = (
    await client.query<{ id: string }>(
      `SELECT s.id FROM sessions s
        WHERE s.student_id = $1 AND s.current_analysis_run_id IS NOT NULL
        ORDER BY s.session_date DESC, s.created_at DESC`,
      [studentId],
    )
  ).rows;
  const sightings = (
    await client.query<FlagSightingRow>(
      `SELECT f.flag_type, s.id AS session_id, to_char(s.session_date,'YYYY-MM-DD') AS session_date,
              f.quote, u.idx AS utterance_idx
         FROM sessions s
         JOIN flag_sightings f ON f.analysis_run_id = s.current_analysis_run_id
         JOIN utterances u ON u.id = f.utterance_id
        WHERE s.student_id = $1`,
      [studentId],
    )
  ).rows;
  const dismissals = (
    await client.query<FlagDismissalRow>(
      `SELECT id, flag_type, reason, note, to_char(escalation_date,'YYYY-MM-DD') AS escalation_date,
              to_char(covers_through,'YYYY-MM-DD') AS covers_through, dismissed_by_name,
              to_char(dismissed_at AT TIME ZONE 'America/Los_Angeles','YYYY-MM-DD') AS dismissed_at
         FROM flag_dismissals WHERE student_id = $1 ORDER BY dismissed_at`,
      [studentId],
    )
  ).rows;
  return { sessions, sightings, dismissals };
}

export type DismissResult = { ok: true } | { ok: false; code: "not_found" | "invalid"; message: string };

/**
 * Dismisses the active card of one flag type. Saves the counselor's name, the date, the reason and the note.
 * Reporting concerns need a reason (an escalation also needs its date and a note on where it went); there is no way
 * to just hide one. A safety concern can be dismissed early with no reason.
 */
export async function dismissFlag(
  client: PoolClient,
  counselor: { id: string; displayName: string },
  studentId: string,
  flagType: string,
  input: DismissInput,
): Promise<DismissResult> {
  const config = getFlagConfig();
  const type = config.type(flagType);
  if (!type) return { ok: false, code: "not_found", message: "Unknown flag." };

  const inputs = await loadFlagInputs(client, studentId);
  const card = buildFlagState(config, inputs.sessions, inputs.sightings, inputs.dismissals).active.find(
    (c) => c.flag_type === flagType,
  );
  if (!card) return { ok: false, code: "not_found", message: "That flag is not active." };

  const problem = validateDismissal(type.group as FlagGroup, input, pacificDate(), isValidDate);
  if (problem) return { ok: false, code: "invalid", message: problem };

  await client.query(
    `INSERT INTO flag_dismissals (student_id, counselor_id, flag_type, reason, note, escalation_date, covers_through, dismissed_by_name)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [studentId, counselor.id, flagType, input.reason, input.note.trim(), input.escalation_date, card.latest_date, counselor.displayName],
  );
  await audit(client, counselor.id, "dismiss_flag", { studentId });
  return { ok: true };
}
