import { createHash, randomUUID } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib'
import { z } from 'zod'
import type { SqliteDb } from './db'
import type { EmbeddingEngine } from './embeddings'
import type { HybridRetriever, MemoryScope, ScoredMemory } from './retrieval'
import { buildFtsQuery } from './retrieval'

export const EPISODIC_CATEGORIES = [
  'architecture',
  'bugfix',
  'code_snippet',
  'decision',
  'conversation',
  'commitment',
  'advice',
  'people',
  'preference',
  'event',
] as const

export type EpisodicCategory = (typeof EPISODIC_CATEGORIES)[number]

const COMPRESSION_THRESHOLD_BYTES = 1024
const FTS_INDEX_TEXT_LIMIT = 20_000
const FORENSIC_MATCH_LIMIT = 25

export const LogEpisodicMemorySchema = z.object({
  scope: z.enum(['workspace', 'personal', 'research']).default('personal'),
  projectId: z.string().nullish(),
  sessionId: z.string().nullish(),
  author: z.enum(['user', 'agent', 'system']).default('agent'),
  category: z.enum(EPISODIC_CATEGORIES),
  summary: z.string().min(1),
  rationale: z.string().nullish(),
  supersedesId: z.string().nullish(),
})

export const UpdateUserPreferenceSchema = z.object({
  category: z.string().min(1),
  keyName: z.string().min(1),
  factValue: z.string().min(1),
  confidence: z.number().min(0).max(1).default(1),
  source: z.enum(['explicit', 'inferred']).default('explicit'),
})

export const SearchEpisodicMemorySchema = z.object({
  query: z.string().min(1),
  scope: z.enum(['workspace', 'personal', 'research']).optional(),
  projectId: z.string().nullish(),
  limit: z.number().int().min(1).max(20).default(8),
})

export const SearchForensicStoreSchema = z.object({
  query: z.string().min(1),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  filePath: z.string().optional(),
  maxChars: z.number().int().min(200).max(50_000).default(4_000),
})

export interface LoggedMemory {
  id: string
  scope: MemoryScope
  category: EpisodicCategory
  summary: string
  supersedesId: string | null
  supersededTarget: boolean
}

export interface ForensicArtifact {
  id: string
  sha256: string
  compressed: boolean
  bytes: number
}

export interface ForensicSearchResult {
  results: Array<{
    id: string
    timestamp: string
    eventType: string
    sessionId: string
    filePath: string | null
    integrity: 'verified' | 'hash_mismatch'
    truncated: boolean
    content: string
  }>
}

function vecToBlob(vec: Float32Array): Buffer {
  return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength)
}

export class MemoryTools {
  private readonly db: SqliteDb
  private readonly embedder: EmbeddingEngine
  private readonly retriever: HybridRetriever

  constructor(db: SqliteDb, embedder: EmbeddingEngine, retriever: HybridRetriever) {
    this.db = db
    this.embedder = embedder
    this.retriever = retriever
  }

  async logEpisodicMemory(raw: unknown): Promise<LoggedMemory> {
    const input = LogEpisodicMemorySchema.parse(raw)
    const id = randomUUID()
    const embeddingText = input.rationale ? `${input.summary}\n${input.rationale}` : input.summary
    const embedding = await this.embedder.embed(embeddingText)
    let supersededTarget = false
    const insert = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO episodic_memory (id, scope, project_id, session_id, author, category, summary, rationale, supersedes_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.scope,
          input.projectId ?? null,
          input.sessionId ?? null,
          input.author,
          input.category,
          input.summary,
          input.rationale ?? null,
          input.supersedesId ?? null,
        )
      const vectorResult = this.db.prepare('INSERT INTO vec_episodic(embedding) VALUES (?)').run(vecToBlob(embedding))
      this.db
        .prepare('INSERT INTO vec_episodic_map(vec_rowid, memory_id) VALUES (?, ?)')
        .run(Number(vectorResult.lastInsertRowid), id)
      if (input.supersedesId) {
        const update = this.db
          .prepare(`UPDATE episodic_memory SET status = 'superseded', invalidated_by = ? WHERE id = ? AND status = 'active'`)
          .run(id, input.supersedesId)
        if (update.changes === 0) {
          throw new Error(`supersedes_id target not found or not active: ${String(input.supersedesId)}`)
        }
        supersededTarget = true
      }
    })
    insert()
    return {
      id,
      scope: input.scope,
      category: input.category,
      summary: input.summary,
      supersedesId: input.supersedesId ?? null,
      supersededTarget,
    }
  }

  updateUserPreference(raw: unknown): { id: string; keyName: string } {
    const input = UpdateUserPreferenceSchema.parse(raw)
    const id = randomUUID()
    this.db
      .prepare(
        `INSERT INTO user_core_profile (id, category, key_name, fact_value, confidence, source)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(key_name) DO UPDATE SET
           category = excluded.category,
           fact_value = excluded.fact_value,
           confidence = excluded.confidence,
           source = excluded.source,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
      )
      .run(id, input.category, input.keyName, input.factValue, input.confidence, input.source)
    return { id, keyName: input.keyName }
  }

  async searchEpisodicMemory(raw: unknown): Promise<ScoredMemory[]> {
    const input = SearchEpisodicMemorySchema.parse(raw)
    return this.retriever.search(input.query, {
      scope: input.scope,
      projectId: input.projectId ?? null,
      limit: input.limit,
    })
  }

  logForensicArtifact(raw: unknown): ForensicArtifact {
    const input = z
      .object({
        eventType: z.enum(['raw_log', 'full_diff', 'code_snapshot', 'conversation_export']),
        scope: z.enum(['workspace', 'personal', 'research']).default('workspace'),
        sessionId: z.string().min(1),
        projectId: z.string().nullish(),
        filePath: z.string().nullish(),
        payload: z.union([z.string(), z.instanceof(Uint8Array)]),
        metadata: z.record(z.unknown()).nullish(),
      })
      .parse(raw)
    const rawPayload = Buffer.isBuffer(input.payload)
      ? input.payload
      : typeof input.payload === 'string'
        ? Buffer.from(input.payload, 'utf8')
        : Buffer.from(input.payload)
    const sha256 = createHash('sha256').update(rawPayload).digest('hex')
    const compressed = rawPayload.length > COMPRESSION_THRESHOLD_BYTES
    const stored = compressed ? brotliCompressSync(rawPayload) : rawPayload
    const id = randomUUID()
    const insert = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO cold_forensic_store
             (id, event_type, scope, session_id, project_id, file_path, sha256_hash, compressed, raw_payload, metadata_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.eventType,
          input.scope,
          input.sessionId,
          input.projectId ?? null,
          input.filePath ?? null,
          sha256,
          compressed ? 1 : 0,
          stored,
          input.metadata ? JSON.stringify(input.metadata) : null,
        )
      const ftsRowid = (
        this.db.prepare('SELECT COALESCE(MAX(fts_rowid), 0) + 1 AS next FROM forensic_fts_map').get() as {
          next: number
        }
      ).next
      this.db
        .prepare('INSERT INTO forensic_fts(rowid, id, file_path, payload_text) VALUES (?, ?, ?, ?)')
        .run(ftsRowid, id, input.filePath ?? '', rawPayload.toString('utf8', 0, FTS_INDEX_TEXT_LIMIT))
      this.db
        .prepare('INSERT INTO forensic_fts_map(fts_rowid, artifact_id) VALUES (?, ?)')
        .run(ftsRowid, id)
    })
    insert()
    return { id, sha256, compressed, bytes: rawPayload.length }
  }

  searchForensicStore(raw: unknown): ForensicSearchResult {
    const input = SearchForensicStoreSchema.parse(raw)
    const conditions: string[] = []
    const params: unknown[] = []
    const match = buildFtsQuery(input.query)
    if (match) {
      conditions.push('c.id IN (SELECT m.artifact_id FROM forensic_fts f JOIN forensic_fts_map m ON m.fts_rowid = f.rowid WHERE forensic_fts MATCH ?)')
      params.push(match)
    } else {
      conditions.push('c.compressed = 0 AND instr(CAST(c.raw_payload AS TEXT), ?) > 0')
      params.push(input.query)
    }
    if (input.startDate) {
      conditions.push('c.timestamp >= ?')
      params.push(input.startDate)
    }
    if (input.endDate) {
      conditions.push('c.timestamp <= ?')
      params.push(input.endDate)
    }
    if (input.filePath) {
      conditions.push('c.file_path LIKE ?')
      params.push(`%${input.filePath}%`)
    }
    const rows = this.db
      .prepare(
        `SELECT c.id, c.timestamp, c.event_type, c.session_id, c.file_path, c.sha256_hash, c.compressed, c.raw_payload, c.metadata_json
         FROM cold_forensic_store c
         WHERE ${conditions.join(' AND ')}
         ORDER BY c.timestamp DESC
         LIMIT ${FORENSIC_MATCH_LIMIT}`,
      )
      .all(...params) as Array<{
      id: string
      timestamp: string
      event_type: string
      session_id: string
      file_path: string | null
      sha256_hash: string
      compressed: number
      raw_payload: Buffer
      metadata_json: string | null
    }>
    return {
      results: rows.map((row) => {
        const payload = row.compressed === 1 ? brotliDecompressSync(row.raw_payload) : row.raw_payload
        const actualHash = createHash('sha256').update(payload).digest('hex')
        const fullText = payload.toString('utf8')
        const truncated = fullText.length > input.maxChars
        return {
          id: row.id,
          timestamp: row.timestamp,
          eventType: row.event_type,
          sessionId: row.session_id,
          filePath: row.file_path,
          integrity: actualHash === row.sha256_hash ? ('verified' as const) : ('hash_mismatch' as const),
          truncated,
          content: truncated
            ? `${fullText.slice(0, input.maxChars)}\n...[truncated; forensic id ${row.id}]`
            : fullText,
        }
      }),
    }
  }

  toolSchemas(): MemoryToolSchema[] {
    return MEMORY_TOOL_SCHEMAS
  }

  async execute(name: string, argsJson: string): Promise<unknown> {
    const args: unknown = argsJson.trim().length === 0 ? {} : JSON.parse(argsJson)
    switch (name) {
      case 'log_episodic_memory':
        return this.logEpisodicMemory(args)
      case 'update_user_preference':
        return this.updateUserPreference(args)
      case 'search_episodic_memory':
        return this.searchEpisodicMemory(args)
      case 'search_forensic_store':
        return this.searchForensicStore(args)
      default:
        throw new Error(`Unknown memory tool: ${String(name)}`)
    }
  }
}

export interface MemoryToolSchema {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export const MEMORY_TOOL_SCHEMAS: MemoryToolSchema[] = [
  {
    type: 'function',
    function: {
      name: 'log_episodic_memory',
      description:
        'Persist a durable decision, event or key learning in long-term episodic memory. Use supersedes_id when replacing a previous decision.',
      parameters: {
        type: 'object',
        properties: {
          scope: { type: 'string', enum: ['workspace', 'personal', 'research'] },
          projectId: { type: 'string', description: 'Project identifier when scope is workspace' },
          sessionId: { type: 'string' },
          author: { type: 'string', enum: ['user', 'agent', 'system'] },
          category: { type: 'string', enum: EPISODIC_CATEGORIES },
          summary: { type: 'string', description: 'Self-contained concise summary' },
          rationale: { type: 'string', description: 'Why this decision was taken' },
          supersedesId: { type: 'string', description: 'ID of the previous active memory this replaces' },
        },
        required: ['category', 'summary'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_user_preference',
      description: 'Store or update a permanent fact or rule about the user.',
      parameters: {
        type: 'object',
        properties: {
          category: { type: 'string' },
          keyName: { type: 'string', description: 'Unique stable key for the rule' },
          factValue: { type: 'string' },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
          source: { type: 'string', enum: ['explicit', 'inferred'] },
        },
        required: ['category', 'keyName', 'factValue'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_episodic_memory',
      description: 'Hybrid (BM25 + vector, RRF-fused) search over active episodic memories.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          scope: { type: 'string', enum: ['workspace', 'personal', 'research'] },
          projectId: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 20 },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_forensic_store',
      description: 'Deterministic full-text search over the immutable forensic store (logs, diffs, snapshots).',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Exact term, error id or function name' },
          startDate: { type: 'string', description: 'ISO date (YYYY-MM-DD)' },
          endDate: { type: 'string', description: 'ISO date (YYYY-MM-DD)' },
          filePath: { type: 'string' },
          maxChars: { type: 'integer', minimum: 200, maximum: 50000 },
        },
        required: ['query'],
      },
    },
  },
]
