-- 0012_degree_doctorate
-- A student's degree type can also be Doctorate.
ALTER TABLE students DROP CONSTRAINT IF EXISTS students_degree_type_check;
ALTER TABLE students ADD CONSTRAINT students_degree_type_check CHECK (degree_type IN ('bachelors', 'masters', 'doctorate'));
