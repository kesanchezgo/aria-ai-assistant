-- v3: Fase A2 — motor cognitivo y estilometría dinámica.
-- Append-only: nunca editar v1/v2, solo añadir.
-- Tablas nuevas: stylometry_ledger (huella lingüística con decaimiento),
-- interlocutor_graph (vínculos y confianza), aspirations_ledger (metas vitales).
-- La tabla `people` de v1 queda como alias legacy; el grafo vincular real es
-- interlocutor_graph (trust_score + interaction_policy + friction_history).

CREATE TABLE IF NOT EXISTS stylometry_ledger (
    id TEXT PRIMARY KEY,
    window_start TEXT NOT NULL,
    window_end TEXT NOT NULL,
    turns INTEGER NOT NULL DEFAULT 0,
    filler_hits TEXT NOT NULL DEFAULT '{}',
    avg_turn_chars REAL NOT NULL DEFAULT 0,
    question_ratio REAL NOT NULL DEFAULT 0,
    code_ratio REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_stylo_window ON stylometry_ledger(window_end);

CREATE TABLE IF NOT EXISTS interlocutor_graph (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    relation_type TEXT NOT NULL DEFAULT 'stranger'
        CHECK (relation_type IN ('family','friend','colleague','stranger','other')),
    trust_score REAL NOT NULL DEFAULT 0.3 CHECK (trust_score >= 0.0 AND trust_score <= 1.0),
    interaction_policy TEXT NOT NULL DEFAULT 'formal-brief',
    friction_history TEXT NOT NULL DEFAULT '[]',
    notes TEXT,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_interlocutor_name ON interlocutor_graph(name);

CREATE TABLE IF NOT EXISTS aspirations_ledger (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL DEFAULT 'curiosity'
        CHECK (category IN ('existential','career','curiosity','creative')),
    statement TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active','evolving','achieved')),
    notes TEXT,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_aspirations_status ON aspirations_ledger(status, category);
