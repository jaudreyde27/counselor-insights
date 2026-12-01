-- 0011_review_auto
-- A theme can be accepted automatically when a newer session is added for the same student (only the latest session
-- needs review). This flag tells an automatic accept apart from one the counselor made themselves.
ALTER TABLE themes ADD COLUMN review_auto boolean NOT NULL DEFAULT false;

-- Apply the rule to sessions that already exist: for every student, any theme still waiting in a session other than the
-- student's latest session is accepted automatically.
UPDATE themes t
   SET review_status = 'accepted', reviewed_at = now(), review_auto = true
  FROM sessions s
 WHERE t.analysis_run_id = s.current_analysis_run_id
   AND t.review_status IS NULL
   AND s.id <> (SELECT s2.id FROM sessions s2 WHERE s2.student_id = s.student_id ORDER BY s2.session_date DESC, s2.created_at DESC, s2.id DESC LIMIT 1);
