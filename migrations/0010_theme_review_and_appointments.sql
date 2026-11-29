-- 0009_theme_review_and_appointments
-- 1) The counselor can accept or reject each theme the AI found. NULL means not reviewed yet.
--    The reason is only set on a rejection, from a short fixed list in the app.
ALTER TABLE themes
  ADD COLUMN review_status text CHECK (review_status IN ('accepted', 'rejected')),
  ADD COLUMN review_reason text,
  ADD COLUMN reviewed_at   timestamptz;
CREATE INDEX themes_unreviewed_idx ON themes(session_id) WHERE review_status IS NULL;

-- 2) Upcoming appointments for the calendar. The date and time are the counselor's own wall-clock
--    time (no time zone), the same way a session has only a date. The note is for the counselor and
--    is never sent to the analysis.
CREATE TABLE appointments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  counselor_id  uuid NOT NULL REFERENCES counselors(id) ON DELETE CASCADE,
  student_id    uuid NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  appt_date     date NOT NULL,
  appt_time     time NOT NULL,
  note          text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX appointments_counselor_date_idx ON appointments(counselor_id, appt_date);

GRANT SELECT, INSERT, UPDATE, DELETE ON appointments TO app_user;
ALTER TABLE appointments ENABLE ROW LEVEL SECURITY;
-- Same rule as sessions: it must belong to this counselor AND point at one of their students.
CREATE POLICY appointments_own ON appointments
  FOR ALL TO app_user
  USING (counselor_id = app_current_counselor())
  WITH CHECK (counselor_id = app_current_counselor() AND student_id IN (SELECT id FROM students));
