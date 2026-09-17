-- v6: dual-tenant legacy memory.
-- The creator's existing ledger becomes an immutable, public legacy profile.
-- Secondary operators get isolated L1 state and may only write OPERATOR memories.

ALTER TABLE episodic_memory
    ADD COLUMN subject_type TEXT NOT NULL DEFAULT 'CREATOR'
        CHECK (subject_type IN ('CREATOR', 'OPERATOR'));

ALTER TABLE episodic_memory
    ADD COLUMN operator_id TEXT NOT NULL DEFAULT 'owner';

ALTER TABLE episodic_memory
    ADD COLUMN privacy_tier TEXT NOT NULL DEFAULT 'PUBLIC_LEGACY'
        CHECK (privacy_tier IN ('PUBLIC_LEGACY', 'FAMILY_ONLY', 'CONFIDENTIAL_VAULT'));

ALTER TABLE episodic_memory
    ADD COLUMN is_immutable INTEGER NOT NULL DEFAULT 0
        CHECK (is_immutable IN (0, 1));

UPDATE episodic_memory
SET subject_type = 'CREATOR',
    operator_id = 'owner',
    privacy_tier = 'PUBLIC_LEGACY',
    is_immutable = 1;

CREATE INDEX IF NOT EXISTS idx_episodic_privacy
    ON episodic_memory(privacy_tier, subject_type, operator_id);

CREATE INDEX IF NOT EXISTS idx_episodic_operator_status
    ON episodic_memory(operator_id, subject_type, status, timestamp);

-- Rebuild L1 because SQLite cannot add operator_id to the existing UNIQUE
-- identity in place. The table-level UNIQUE handles named projects; the two
-- partial indexes below handle NULL project_id without SQLite's NULL loophole.
CREATE TABLE task_context_v6 (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    project_id TEXT,
    operator_id TEXT NOT NULL DEFAULT 'owner',
    key_name TEXT NOT NULL,
    value_json TEXT NOT NULL,
    expires_at TEXT,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE (scope, project_id, operator_id, key_name)
);

INSERT INTO task_context_v6 (
    id, scope, project_id, operator_id, key_name, value_json, expires_at, updated_at
)
SELECT id, scope, project_id, 'owner', key_name, value_json, expires_at, updated_at
FROM task_context;

DROP TABLE task_context;
ALTER TABLE task_context_v6 RENAME TO task_context;

CREATE INDEX idx_task_context_scope_operator
    ON task_context(scope, operator_id, updated_at);

CREATE INDEX idx_task_context_expiry
    ON task_context(expires_at);

CREATE UNIQUE INDEX idx_task_context_identity
    ON task_context(scope, operator_id, key_name)
    WHERE project_id IS NULL;

CREATE UNIQUE INDEX idx_task_context_project_identity
    ON task_context(scope, project_id, operator_id, key_name)
    WHERE project_id IS NOT NULL;
