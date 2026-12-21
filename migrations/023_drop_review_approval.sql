-- A predecessor counts as finished from acceptance on, so the review approval and the per-project switch are gone.
-- The CHECK of review_approved_by names review_approved_at, so it has to go first.
ALTER TABLE tickets DROP COLUMN review_approved_by;
ALTER TABLE tickets DROP COLUMN review_approved_at;
ALTER TABLE projects DROP COLUMN blocks_satisfied_at;
