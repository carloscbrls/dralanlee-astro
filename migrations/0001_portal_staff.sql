-- Staff sign-offs and training quiz results.
-- No patient data. Ops runs this once against the dralanlee-portal D1 database.
-- Do not run it from CI, and do not point it at a production database until
-- that database is the one created for this portal.
--
-- npx wrangler d1 execute dralanlee-portal --remote --file=migrations/0001_portal_staff.sql

CREATE TABLE IF NOT EXISTS signoffs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  module_id TEXT NOT NULL,
  acknowledged INTEGER NOT NULL CHECK (acknowledged IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_signoffs_created ON signoffs (created_at DESC);

CREATE TABLE IF NOT EXISTS quiz_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  module_id TEXT NOT NULL,
  lang TEXT NOT NULL,
  score INTEGER NOT NULL,
  passed INTEGER NOT NULL CHECK (passed IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_quiz_results_created ON quiz_results (created_at DESC);
