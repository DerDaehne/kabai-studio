-- Who works the steps of a project. NULL means studio derives it, which is also where a deleted profile leads.
ALTER TABLE projects ADD COLUMN model_profile_id INTEGER REFERENCES agent_profiles(id) ON DELETE SET NULL;
ALTER TABLE projects ADD COLUMN coding_profile_id INTEGER REFERENCES agent_profiles(id) ON DELETE SET NULL;
ALTER TABLE projects ADD COLUMN critique_profile_id INTEGER REFERENCES agent_profiles(id) ON DELETE SET NULL;

-- A profile the human picked for a single run must not become what the project "used last".
ALTER TABLE runs ADD COLUMN one_off_profile INTEGER NOT NULL DEFAULT 0 CHECK (one_off_profile IN (0, 1));
