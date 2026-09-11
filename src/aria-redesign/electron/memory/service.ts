import fs from 'node:fs'
import path from 'node:path'
import { openDatabase, resolveDbPath } from './db'
import type { SqliteDb } from './db'
import { createDefaultEmbedder } from './embeddings'
import type { EmbeddingEngine } from './embeddings'
import { HybridRetriever, RRF_K } from './retrieval'
import type { MemoryScope, MemoryStatus, ScoredMemory } from './retrieval'
import { MemoryTools } from './tools'
import type { ForensicArtifact, ForensicSearchResult, LoggedMemory } from './tools'
import { heuristicConsolidationCandidate } from './orchestrator'
import { loadIdentityKernel } from './identity'

export interface MemoryEngineStatus {
  dbPath: string
  modelId: string
  dimensions: number
  onnx: boolean
  episodicActive: number
  profileFacts: number
  forensicArtifacts: number
}

export interface MemoryFact {
  category: string
  keyName: string
  factValue: string
  confidence: number
}

export interface MemoryContext {
  kernel: string
  facts: MemoryFact[]
  memories: ScoredMemory[]
}

export interface IdentityContext {
  kernel: string
  facts: MemoryFact[]
  commitments: Array<{ id: string; timestamp: string; summary: string }>
}

export interface EpisodicListItem {
  id: string
  timestamp: string
  scope: MemoryScope
  projectId: string | null
  sessionId: string | null
  author: string
  category: string
  summary: string
  rationale: string | null
  status: MemoryStatus
}

export interface ProfileListItem extends MemoryFact {
  id: string
  keyName: string
  updatedAt: string
}

interface ProfileFactRow {
  category: string
  key_name: string
  fact_value: string
  confidence: number
}

function resolveIdentityPath(): string | undefined {
  const candidates = [
    process.env['ARIA_IDENTITY_PATH'],
    path.join(process.cwd(), 'electron', 'memory', 'identity-kernel.es.md'),
  ].filter((value): value is string => Boolean(value))
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate
    } catch {
      // keep trying
    }
  }
  return undefined
}

export class MemoryService {
  private readonly db: SqliteDb
  private readonly embedder: EmbeddingEngine
  readonly tools: MemoryTools
  private readonly retriever: HybridRetriever
  readonly dbPath: string

  private constructor(db: SqliteDb, embedder: EmbeddingEngine, retriever: HybridRetriever, dbPath: string) {
    this.db = db
    this.embedder = embedder
    this.retriever = retriever
    this.dbPath = dbPath
    this.tools = new MemoryTools(db, embedder, retriever)
  }

  static async create(dbPath?: string): Promise<MemoryService> {
    const resolvedPath = resolveDbPath(dbPath)
    const db = openDatabase({ path: resolvedPath })
    const embedder = await createDefaultEmbedder(true)
    const retriever = new HybridRetriever(db, embedder, RRF_K, true)
    return new MemoryService(db, embedder, retriever, resolvedPath)
  }

  status(): MemoryEngineStatus {
    const count = (sql: string): number =>
      Number((this.db.prepare(sql).get() as { total: number }).total)
    return {
      dbPath: this.dbPath,
      modelId: this.embedder.modelId,
      dimensions: this.embedder.dimensions,
      onnx: this.embedder.modelId !== 'feature-hashing-v1',
      episodicActive: count("SELECT COUNT(*) AS total FROM episodic_memory WHERE status = 'active'"),
      profileFacts: count('SELECT COUNT(*) AS total FROM user_core_profile'),
      forensicArtifacts: count('SELECT COUNT(*) AS total FROM cold_forensic_store'),
    }
  }

  kernel(): string {
    try {
      return loadIdentityKernel(resolveIdentityPath())
    } catch {
      return ''
    }
  }

  facts(limit = 24): MemoryFact[] {
    const rows = this.db
      .prepare('SELECT category, key_name, fact_value, confidence FROM user_core_profile ORDER BY updated_at DESC LIMIT ?')
      .all(limit) as ProfileFactRow[]
    return rows.map((row) => ({
      category: row.category,
      keyName: row.key_name,
      factValue: row.fact_value,
      confidence: row.confidence,
    }))
  }

  async search(query: string, limit = 5): Promise<ScoredMemory[]> {
    return this.retriever.search(query, { limit })
  }

  /**
   * Slow-moving identity context for native personalization sync
   * (ChatGPT custom instructions via AI-REQUEST /personalization/account).
   * Per-turn retrieval does NOT belong here.
   */
  identity(): IdentityContext {
    interface CommitmentRow {
      id: string
      timestamp: string
      summary: string
    }
    const commitments = this.db
      .prepare(
        `SELECT id, timestamp, summary FROM episodic_memory
         WHERE category = 'commitment' AND status = 'active'
         ORDER BY timestamp DESC LIMIT 5`,
      )
      .all() as CommitmentRow[]
    return {
      kernel: this.kernel(),
      facts: this.facts(12),
      commitments,
    }
  }

  async context(query: string, limit = 5): Promise<MemoryContext> {
    const memories = await this.search(query, limit)
    return { kernel: this.kernel(), facts: this.facts(), memories }
  }

  async log(raw: unknown): Promise<LoggedMemory> {
    return this.tools.logEpisodicMemory(raw)
  }

  async logScope(input: {
    scope?: MemoryScope
    projectId?: string | null
    sessionId?: string | null
    category: string
    summary: string
    rationale?: string | null
  }): Promise<LoggedMemory> {
    return this.tools.logEpisodicMemory(input)
  }

  preference(raw: unknown): { id: string; keyName: string } {
    return this.tools.updateUserPreference(raw)
  }

  /** Recent episodic memories (any status) or retrieval hits when a query is given. */
  async listEpisodic(query: string | null, limit = 50): Promise<EpisodicListItem[]> {
    if (query && query.trim().length > 0) {
      const results = await this.retriever.search(query, { limit })
      return results.map((memory) => ({
        id: memory.id,
        timestamp: memory.timestamp,
        scope: memory.scope,
        projectId: memory.projectId,
        sessionId: memory.sessionId,
        author: memory.author,
        category: memory.category,
        summary: memory.summary,
        rationale: memory.rationale,
        status: memory.status,
      }))
    }
    const rows = this.db
      .prepare(
        `SELECT id, timestamp, scope, project_id, session_id, author, category, summary, rationale, status
         FROM episodic_memory ORDER BY timestamp DESC LIMIT ?`,
      )
      .all(limit) as Array<Record<string, unknown>>
    return rows.map((row) => ({
      id: String(row['id']),
      timestamp: String(row['timestamp']),
      scope: row['scope'] as unknown as EpisodicListItem['scope'],
      projectId: (row['project_id'] as string | null) ?? null,
      sessionId: (row['session_id'] as string | null) ?? null,
      author: String(row['author']),
      category: String(row['category']),
      summary: String(row['summary']),
      rationale: (row['rationale'] as string | null) ?? null,
      status: row['status'] as unknown as EpisodicListItem['status'],
    }))
  }

  listProfile(limit = 100): ProfileListItem[] {
    const rows = this.db
      .prepare(
        `SELECT id, category, key_name, fact_value, confidence, updated_at
         FROM user_core_profile ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(limit) as Array<{
      id: string
      category: string
      key_name: string
      fact_value: string
      confidence: number
      updated_at: string
    }>
    return rows.map((row) => ({
      id: row.id,
      category: row.category,
      keyName: row.key_name,
      factValue: row.fact_value,
      confidence: row.confidence,
      updatedAt: row.updated_at,
    }))
  }

  /** Decision-ledger primitive: immutable, SHA-256 + timestamped artifact. */
  logForensic(raw: unknown): ForensicArtifact {
    return this.tools.logForensicArtifact(raw)
  }

  searchForensic(raw: unknown): ForensicSearchResult {
    return this.tools.searchForensicStore(raw)
  }

  /** Manual invalidation: the ledger is append-only, nothing is deleted. */
  invalidateEpisodic(id: string): { invalidated: boolean } {
    const result = this.db
      .prepare(`UPDATE episodic_memory SET status = 'deprecated' WHERE id = ? AND status = 'active'`)
      .run(id)
    return { invalidated: result.changes > 0 }
  }

  deleteProfile(keyName: string): { deleted: boolean } {
    const result = this.db.prepare('DELETE FROM user_core_profile WHERE key_name = ?').run(keyName)
    return { deleted: result.changes > 0 }
  }

  async consolidate(prompt: string, reply: string): Promise<{ logged: boolean; memory?: LoggedMemory }> {
    const candidate = heuristicConsolidationCandidate(prompt, reply)
    if (!candidate) return { logged: false }
    const memory = await this.tools.logEpisodicMemory({
      scope: 'personal',
      author: 'agent',
      category: candidate.category,
      summary: candidate.summary,
      rationale: candidate.rationale,
    })
    return { logged: true, memory }
  }
}

let singleton: Promise<MemoryService> | null = null

export function getMemoryService(): Promise<MemoryService> {
  if (!singleton) singleton = MemoryService.create()
  return singleton
}

export function resetMemoryService(): void {
  singleton = null
}
