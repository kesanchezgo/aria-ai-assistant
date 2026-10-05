-- HOCMA schema: SQLite + sqlite-vec + FTS5 (local-first, no external services).
-- Applied by db.ts through PRAGMA user_version migrations. Append new versions
-- as separate migration files; never edit an already-released version.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- Permanent facts about the user (dynamic half of the identity kernel).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_core_profile (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    key_name TEXT NOT NULL UNIQUE,
    fact_value TEXT NOT NULL,
    confidence REAL NOT NULL DEFAULT 1.0 CHECK (confidence >= 0.0 AND confidence <= 1.0),
    source TEXT NOT NULL DEFAULT 'explicit' CHECK (source IN ('explicit','inferred')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Minimal social graph so the twin can remember people.
CREATE TABLE IF NOT EXISTS people (
    id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    relationship TEXT CHECK (relationship IS NULL OR relationship IN ('family','friend','colleague','stranger','other')),
    notes TEXT,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_people_name ON people(display_name);

-- ---------------------------------------------------------------------------
-- L2: episodic ledger + causal graph. Append-only: corrections supersede,
-- nothing is deleted (historical audit stays indexed).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS episodic_memory (
    id TEXT PRIMARY KEY,
    timestamp TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    scope TEXT NOT NULL DEFAULT 'personal' CHECK (scope IN ('workspace','personal','research')),
    project_id TEXT,
    session_id TEXT,
    author TEXT NOT NULL DEFAULT 'agent' CHECK (author IN ('user','agent','system')),
    category TEXT NOT NULL,
    summary TEXT NOT NULL,
    rationale TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','superseded','deprecated')),
    supersedes_id TEXT REFERENCES episodic_memory(id),
    invalidated_by TEXT REFERENCES episodic_memory(id)
);

CREATE INDEX IF NOT EXISTS idx_episodic_time ON episodic_memory(timestamp);
CREATE INDEX IF NOT EXISTS idx_episodic_scope_status ON episodic_memory(scope, project_id, status);
CREATE INDEX IF NOT EXISTS idx_episodic_supersedes ON episodic_memory(supersedes_id);

-- Lexical index (BM25) kept in sync via triggers (external-content FTS5).
CREATE VIRTUAL TABLE IF NOT EXISTS episodic_fts USING fts5(
    id UNINDEXED,
    summary,
    rationale,
    content='episodic_memory',
    content_rowid='rowid'
);

CREATE TRIGGER IF NOT EXISTS trg_episodic_ai AFTER INSERT ON episodic_memory BEGIN
    INSERT INTO episodic_fts(rowid, id, summary, rationale)
    VALUES (new.rowid, new.id, new.summary, new.rationale);
END;

CREATE TRIGGER IF NOT EXISTS trg_episodic_ad AFTER DELETE ON episodic_memory BEGIN
    INSERT INTO episodic_fts(episodic_fts, rowid, id, summary, rationale)
    VALUES ('delete', old.rowid, old.id, old.summary, old.rationale);
END;

-- Defensive resync; status-only updates reindex identical text (no-op cost).
CREATE TRIGGER IF NOT EXISTS trg_episodic_au AFTER UPDATE ON episodic_memory BEGIN
    INSERT INTO episodic_fts(episodic_fts, rowid, id, summary, rationale)
    VALUES ('delete', old.rowid, old.id, old.summary, old.rationale);
    INSERT INTO episodic_fts(rowid, id, summary, rationale)
    VALUES (new.rowid, new.id, new.summary, new.rationale);
END;

-- Dense vector index. sqlite-vec 0.1.x vec0 does not support TEXT primary
-- keys, so vectors live under implicit rowids and a mapping table joins
-- them back to the ledger (version-proof against extension upgrades).
CREATE VIRTUAL TABLE IF NOT EXISTS vec_episodic USING vec0(embedding FLOAT[384]);

CREATE TABLE IF NOT EXISTS vec_episodic_map (
    vec_rowid INTEGER PRIMARY KEY,
    memory_id TEXT NOT NULL UNIQUE REFERENCES episodic_memory(id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------------------
-- L3: immutable forensic store. Append-only, SHA-256 verified, brotli
-- compressed above 1 KiB. Searchable text mirrored into contentless FTS5.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cold_forensic_store (
    id TEXT PRIMARY KEY,
    timestamp TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    event_type TEXT NOT NULL CHECK (event_type IN ('raw_log','full_diff','code_snapshot','conversation_export')),
    scope TEXT NOT NULL DEFAULT 'workspace' CHECK (scope IN ('workspace','personal','research')),
    session_id TEXT NOT NULL,
    project_id TEXT,
    file_path TEXT,
    sha256_hash TEXT NOT NULL,
    compressed INTEGER NOT NULL DEFAULT 0 CHECK (compressed IN (0,1)),
    raw_payload BLOB NOT NULL,
    metadata_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_forensic_time_path ON cold_forensic_store(timestamp, file_path);
CREATE INDEX IF NOT EXISTS idx_forensic_hash ON cold_forensic_store(sha256_hash);

-- Auditoría de tool calls del agente (retención: últimas 1000 filas).
CREATE TABLE IF NOT EXISTS tool_audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tool TEXT NOT NULL,
    args_json TEXT,
    result TEXT,
    ok INTEGER NOT NULL DEFAULT 1,
    timestamp TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE VIRTUAL TABLE IF NOT EXISTS forensic_fts USING fts5(
    id UNINDEXED,
    file_path,
    payload_text,
    content=''
);

-- ---------------------------------------------------------------------------
-- L1: medium-term task context. Live per-mode state (interview/english/...) .
-- Bounded lifetime via expires_at; long-term truth lives in L2/L3.
-- ---------------------------------------------------------------------------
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

-- Contentless FTS5 exposes only rowid, so a mapping table joins matches back
-- to the store (same pattern as vec_episodic_map).
CREATE TABLE IF NOT EXISTS forensic_fts_map (
    fts_rowid INTEGER PRIMARY KEY,
    artifact_id TEXT NOT NULL UNIQUE REFERENCES cold_forensic_store(id) ON DELETE CASCADE
);
