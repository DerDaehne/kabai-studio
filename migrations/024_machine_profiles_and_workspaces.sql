-- A coding agent profile names an agent key of a paired machine (pool runner:<name>); command and arguments live only in
-- that machine's runner.json. A builtin profile runs in the server, so it can no longer sit in a machine's pool.
-- acp profiles could never be created in the UI and are dropped: their runs keep their history without a profile, and
-- those still open are ended and explained on the ticket first, because without a profile nothing could ever claim them.

INSERT INTO comments (ticket_id, author_kind, author, body, run_id)
SELECT r.ticket_id, 'system', 'system',
	'Run ' || r.id || CASE r.state WHEN 'paused' THEN ' (angehalten) wird nicht fortgesetzt' ELSE ' wurde abgebrochen' END
	|| ', weil Coding-Agent-Profile jetzt einen Agent auf einem Rechner nennen und das alte Profil entfällt.' || char(10)
	|| 'Ausweg: Lege unter Einstellungen → Agent-Profile ein neues an und starte mit „los“.', r.id
FROM runs r JOIN agent_profiles p ON p.id = r.agent_profile_id
WHERE p.executor = 'acp' AND (r.state IN ('queued', 'running', 'waiting_approval')
	-- halted stays set on a run that was resumed long ago; only one nobody continued still waits
	OR (r.halted = 1 AND NOT EXISTS (SELECT 1 FROM runs c WHERE c.resumed_from_run_id = r.id)))
ORDER BY r.id;

UPDATE runs SET state = 'cancelled', token_hash = NULL, finished_at = CURRENT_TIMESTAMP
WHERE state IN ('queued', 'running', 'waiting_approval')
	AND agent_profile_id IN (SELECT id FROM agent_profiles WHERE executor = 'acp');

-- Foreign keys are off while a migration runs, so ON DELETE SET NULL does not fire.
UPDATE runs SET agent_profile_id = NULL, halted = 0
WHERE agent_profile_id IN (SELECT id FROM agent_profiles WHERE executor = 'acp');

CREATE TABLE agent_profiles_new (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL UNIQUE CHECK (name <> ''),
	executor TEXT NOT NULL CHECK (executor IN ('builtin', 'acp')),
	provider TEXT, -- builtin
	base_url TEXT,
	model TEXT,
	agent TEXT, -- acp: key of an agent in the runner.json of the pool's machine
	-- Only a reference (secret:<name> or ${ENV_NAME}), never the key itself.
	api_key_ref TEXT CHECK (api_key_ref GLOB 'secret:?*' OR api_key_ref GLOB '${?*}'),
	params TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(params) AND json_type(params) = 'object'),
	extra_prompt TEXT NOT NULL DEFAULT '',
	permission_policy TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(permission_policy) AND json_type(permission_policy) = 'object'),
	max_steps INTEGER CHECK (max_steps > 0),
	max_tokens INTEGER CHECK (max_tokens > 0),
	created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
	updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
	pool TEXT NOT NULL DEFAULT 'local' CHECK (pool <> ''),
	CHECK (executor <> 'builtin' OR (provider IS NOT NULL AND model IS NOT NULL AND pool NOT GLOB 'runner:*')),
	CHECK (executor <> 'acp' OR (agent IS NOT NULL AND agent <> '' AND pool GLOB 'runner:?*'))
) STRICT;

INSERT INTO agent_profiles_new (id, name, executor, provider, base_url, model, api_key_ref, params, extra_prompt,
		permission_policy, max_steps, max_tokens, created_at, updated_at, pool)
	SELECT id, name, executor, provider, base_url, model, api_key_ref, params, extra_prompt, permission_policy, max_steps,
		max_tokens, created_at, updated_at,
		CASE WHEN pool NOT GLOB 'runner:*' THEN pool WHEN provider = 'openai-compatible' THEN 'local' ELSE 'cloud' END
	FROM agent_profiles WHERE executor = 'builtin';
DROP TABLE agent_profiles;
ALTER TABLE agent_profiles_new RENAME TO agent_profiles;

-- The workspace of a software project: keys of a paired machine and of a workspace in its runner.json, never a path.
ALTER TABLE projects ADD COLUMN machine TEXT;
ALTER TABLE projects ADD COLUMN workspace TEXT CHECK ((workspace IS NULL) = (machine IS NULL));
