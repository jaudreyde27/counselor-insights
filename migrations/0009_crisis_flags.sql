-- 0009_crisis_flags: crisis flags (the product spec for Crisis flags, Past themes and Domain ranking).
-- This brings back what 0005_remove_crisis removed, in a new shape:
--  * flag_sightings: each flag the analysis found in a session (flag type, verified student quote). Tied to the
--    analysis run, so a re-run replaces a session's sightings (only each session's current run counts).
--  * flag_dismissals: the counselor's record when a flag is closed (their name, the date, the reason, the note).
-- Whether a flag is active, faded or dismissed is worked out when the page loads (src/lib/data/flags.ts).
-- Standard Postgres only.

CREATE TABLE flag_sightings (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  analysis_run_id  uuid NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
  session_id       uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  flag_type        text NOT NULL,   -- an id from config/flags.json
  utterance_id     uuid NOT NULL REFERENCES utterances(id) ON DELETE CASCADE,
  quote            text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX flag_sightings_run_idx ON flag_sightings(analysis_run_id);
CREATE INDEX flag_sightings_session_idx ON flag_sightings(session_id);

CREATE TABLE flag_dismissals (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id         uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  counselor_id       uuid NOT NULL REFERENCES counselors(id) ON DELETE CASCADE,
  flag_type          text NOT NULL,
  reason             text NOT NULL
    CHECK (reason IN ('escalated','assessed_no_escalation','flagged_in_error','other','dismissed_early')),
  note               text NOT NULL DEFAULT '',
  escalation_date    date,
  -- Sightings in sessions up to this date are closed by this dismissal. A later session that raises the
  -- concern again starts a new card.
  covers_through     date NOT NULL,
  dismissed_by_name  text NOT NULL,
  dismissed_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((reason = 'escalated') = (escalation_date IS NOT NULL)),
  CHECK (reason IN ('flagged_in_error','dismissed_early') OR length(btrim(note)) > 0)
);
CREATE INDEX flag_dismissals_student_idx ON flag_dismissals(student_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON flag_sightings, flag_dismissals TO app_user;
ALTER TABLE flag_sightings  ENABLE ROW LEVEL SECURITY;
ALTER TABLE flag_dismissals ENABLE ROW LEVEL SECURITY;

CREATE POLICY flag_sightings_own ON flag_sightings
  FOR ALL TO app_user
  USING (session_id IN (SELECT id FROM sessions))
  WITH CHECK (session_id IN (SELECT id FROM sessions));

CREATE POLICY flag_dismissals_own ON flag_dismissals
  FOR ALL TO app_user
  USING (counselor_id = app_current_counselor())
  WITH CHECK (counselor_id = app_current_counselor() AND student_id IN (SELECT id FROM students));
