-- v5: allow multiple interlocutors with the same display name.
--
-- SQLite cannot drop a UNIQUE table constraint in place. Rebuild the table
-- instead, copying every legacy row and retaining its UUID as the identity key.
-- context_tag is nullable so existing v3 rows keep their untagged identity.

CREATE TABLE IF NOT EXISTS interlocutor_graph_v5 (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    context_tag TEXT DEFAULT NULL,
    relation_type TEXT NOT NULL DEFAULT 'stranger'
        CHECK (relation_type IN ('family','friend','colleague','stranger','other')),
    trust_score REAL NOT NULL DEFAULT 0.3 CHECK (trust_score >= 0.0 AND trust_score <= 1.0),
    interaction_policy TEXT NOT NULL DEFAULT 'formal-brief',
    friction_history TEXT NOT NULL DEFAULT '[]',
    notes TEXT,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

INSERT INTO interlocutor_graph_v5 (
    id, name, context_tag, relation_type, trust_score, interaction_policy,
    friction_history, notes, updated_at
)
SELECT
    id, name, NULL, relation_type, trust_score, interaction_policy,
    friction_history, notes, updated_at
FROM interlocutor_graph;

DROP TABLE interlocutor_graph;
ALTER TABLE interlocutor_graph_v5 RENAME TO interlocutor_graph;

CREATE INDEX IF NOT EXISTS idx_interlocutor_name ON interlocutor_graph(name);
