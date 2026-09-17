-- v2: L1 medium-term task context uses nullable project_id (per-mode state
-- without a project) and expiry indexes. Rebuilds task_context created by v1
-- with project_id TEXT NOT NULL. Existing v1 installs carry no live L1 data
-- worth preserving (the table was never written by code), so a clean rebuild
-- is safe. Never edit v1; append-only from here on.

DROP TABLE IF EXISTS task_context;

CREATE TABLE IF NOT EXISTS task_context (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    project_id TEXT,
    key_name TEXT NOT NULL,
    value_json TEXT NOT NULL,
    expires_at TEXT,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE (scope, project_id, key_name)
);

CREATE INDEX IF NOT EXISTS idx_task_context_scope ON task_context(scope, updated_at);
CREATE INDEX IF NOT EXISTS idx_task_context_expiry ON task_context(expires_at);
