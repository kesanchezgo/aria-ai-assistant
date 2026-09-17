-- v4: make nullable project task-context keys truly unique.
--
-- SQLite treats NULL values as distinct inside a table UNIQUE constraint, so
-- UNIQUE(scope, project_id, key_name) allowed duplicate per-mode rows whenever
-- project_id was NULL. Keep the nullable public representation, collapse any
-- legacy NULL duplicates by updated_at (rowid breaks ties). The existing
-- table constraint still covers non-NULL projects, including the empty string,
-- which is a distinct project rather than a sentinel for NULL.

DELETE FROM task_context
WHERE rowid IN (
    SELECT rowid FROM (
        SELECT rowid, ROW_NUMBER() OVER (
            PARTITION BY scope, key_name
            ORDER BY updated_at DESC, rowid DESC
        ) AS duplicate_rank
        FROM task_context
        WHERE project_id IS NULL
    )
    WHERE duplicate_rank > 1
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_task_context_identity
ON task_context(scope, key_name) WHERE project_id IS NULL;
