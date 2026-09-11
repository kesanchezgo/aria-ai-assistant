-- DDL de Base de Datos para SQLite + sqlite-vec + FTS5
-- Compatible con entornos locales sin dependencia de servidores externos.

PRAGMA foreign_keys = ON;

-- 1. Tabla de Perfil y Hechos Duraderos del Usuario
CREATE TABLE IF NOT EXISTS user_core_profile (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,         -- 'stack_preference', 'work_style', 'language_rule'
    key_name TEXT NOT NULL UNIQUE,
    fact_value TEXT NOT NULL,
    confidence REAL DEFAULT 1.0,    -- 0.0 a 1.0 según validación del usuario
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 2. Bitácora Episódica y Decisiones Técnicas (Memoria L2)
CREATE TABLE IF NOT EXISTS episodic_memory (
    id TEXT PRIMARY KEY,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    project_id TEXT NOT NULL,
    category TEXT NOT NULL,         -- 'architecture', 'bugfix', 'code_snippet', 'decision'
    summary TEXT NOT NULL,
    rationale TEXT,                 -- Justificación técnica de la decisión
    status TEXT DEFAULT 'active',   -- 'active', 'superseded', 'deprecated'
    supersedes_id TEXT,             -- Puntero causal hacia la decisión que reemplaza
    FOREIGN KEY (supersedes_id) REFERENCES episodic_memory(id)
);

CREATE INDEX IF NOT EXISTS idx_episodic_time ON episodic_memory(timestamp);
CREATE INDEX IF NOT EXISTS idx_episodic_proj_status ON episodic_memory(project_id, status);

-- 3. Tabla Virtual FTS5 para Búsqueda Léxica Exacta (BM25)
CREATE VIRTUAL TABLE IF NOT EXISTS episodic_fts USING fts5(
    id UNINDEXED,
    summary,
    rationale,
    content='episodic_memory',
    content_rowid='rowid'
);

-- Triggers de sincronización FTS5
CREATE TRIGGER IF NOT EXISTS trg_episodic_ai AFTER INSERT ON episodic_memory BEGIN
    INSERT INTO episodic_fts(rowid, id, summary, rationale) 
    VALUES (new.rowid, new.id, new.summary, new.rationale);
END;

CREATE TRIGGER IF NOT EXISTS trg_episodic_ad AFTER DELETE ON episodic_memory BEGIN
    INSERT INTO episodic_fts(episodic_fts, rowid, id, summary, rationale) 
    VALUES('delete', old.rowid, old.id, old.summary, old.rationale);
END;

-- 4. Almacén Vectorial Embebido (sqlite-vec)
-- Dimensión 384 para modelos ligeros locales (all-MiniLM-L6-v2 / bge-small)
CREATE VIRTUAL TABLE IF NOT EXISTS vec_episodic USING vec0(
    id TEXT PRIMARY KEY,
    embedding FLOAT[384]
);

-- 5. Almacén Forense Frío Inmutable (Nivel L3)
CREATE TABLE IF NOT EXISTS cold_forensic_store (
    id TEXT PRIMARY KEY,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    event_type TEXT NOT NULL,       -- 'raw_log', 'full_diff', 'code_snapshot'
    session_id TEXT NOT NULL,
    file_path TEXT,
    sha256_hash TEXT NOT NULL,
    raw_payload TEXT NOT NULL,      -- Texto crudo o comprimido
    metadata_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_forensic_search ON cold_forensic_store(timestamp, file_path);
