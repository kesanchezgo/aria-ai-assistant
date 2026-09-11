import { Buffer } from 'node:buffer'
import type { SqliteDb } from './db'
import type { EmbeddingEngine } from './embeddings'

export type MemoryScope = 'workspace' | 'personal' | 'research'
export type MemoryStatus = 'active' | 'superseded' | 'deprecated'

/**
 * Reciprocal Rank Fusion constant from the canonical paper (Cormack, Clarke
 * & Buettcher, SIGIR 2009); standard default across IR systems.
 */
export const RRF_K = 60

export interface HybridSearchFilters {
  scope?: MemoryScope
  projectId?: string | null
  fromIso?: string | null
  toIso?: string | null
  limit?: number
  /** Candidate pool multiplier before fusion (default 4, min pool 20). */
  candidateFactor?: number
  /**
   * Adaptive fusion: lexical contributions are weighted by query-term
   * coverage, so a lexically blind query (paraphrase) cannot pollute the
   * fusion. Defaults to false (canonical naive RRF).
   */
  adaptive?: boolean
  /** Coverage exponent for adaptive fusion (default 1). */
  coverageAlpha?: number
  /**
   * Include superseded/deprecated memories as candidates. Used by the
   * no-causal baseline (MemGPT-pattern) to measure how often retrieval
   * surfaces a stale decision when the ledger is not filtered.
   */
  includeInactive?: boolean
}

export interface ScoredMemory {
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
  score: number
  lexicalRank: number | null
  vectorRank: number | null
  vectorDistance: number | null
}

interface EpisodicRow {
  id: string
  timestamp: string
  scope: MemoryScope
  project_id: string | null
  session_id: string | null
  author: string
  category: string
  summary: string
  rationale: string | null
  status: MemoryStatus
}

const EPISODIC_COLUMNS = `em.id, em.timestamp, em.scope, em.project_id, em.session_id,
  em.author, em.category, em.summary, em.rationale, em.status`

/**
 * High-frequency function words poison OR queries: they match huge doc pools
 * whose bm25 ties are broken by internal order, burying real hits. Filtered
 * for both English and Spanish (the twin's two languages).
 */
const FTS_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'is',
  'are', 'was', 'were', 'be', 'been', 'it', 'this', 'that', 'these', 'those',
  'as', 'at', 'by', 'from', 'we', 'you', 'i', 'what', 'which', 'who', 'when',
  'how', 'why', 'do', 'does', 'did', 'not', 'no', 'yes', 'but', 'if', 'then',
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'al',
  'y', 'o', 'que', 'en', 'con', 'por', 'para', 'es', 'son', 'fue', 'ser',
  'cual', 'cuales', 'como', 'cuando', 'donde', 'porque', 'mi', 'tu', 'su',
])

export function buildFtsQuery(query: string): string {
  const tokens = queryTermsOf(query)
  if (tokens.length === 0) return ''
  return tokens.map((token) => `"${token.replace(/"/g, '""')}"`).join(' OR ')
}

const queryTermsOf = (query: string): string[] => {
  const tokens = query.match(/[\p{L}\p{N}_]+/gu) ?? []
  return [
    ...new Set(
      tokens
        .map((token) => token.toLowerCase())
        .filter((token) => token.length > 1 && !FTS_STOPWORDS.has(token)),
    ),
  ]
}

/** Splits text into lowercase word tokens (letters, digits, underscore). */
const wordTokens = (text: string): Set<string> => {
  const cleaned = text.toLowerCase().replace(/[^0-9a-z_]+/g, ' ')
  return new Set(cleaned.split(' ').filter((token) => token.length > 0))
}

/** Max fraction of distinct query terms present in any candidate row. */
export function computeTermCoverage(queryTerms: string[], rows: EpisodicRow[]): number {
  if (queryTerms.length === 0 || rows.length === 0) return 0
  let best = 0
  for (const row of rows) {
    const tokens = wordTokens(`${row.summary} ${row.rationale ?? ''}`)
    let matched = 0
    for (const term of queryTerms) {
      if (tokens.has(term)) matched += 1
    }
    best = Math.max(best, matched / queryTerms.length)
  }
  return best
}

interface FusionEntry {
  row: EpisodicRow
  score: number
  lexicalRank: number | null
  vectorRank: number | null
  vectorDistance: number | null
}

export class HybridRetriever {
  private readonly db: SqliteDb
  private readonly embedder: EmbeddingEngine
  readonly rrfK: number
  private readonly adaptiveDefault: boolean

  constructor(db: SqliteDb, embedder: EmbeddingEngine, rrfK: number = RRF_K, adaptiveDefault = false) {
    this.db = db
    this.embedder = embedder
    this.rrfK = rrfK
    this.adaptiveDefault = adaptiveDefault
  }

  /** BM25-ordered lexical candidates (best first). Rank 1 = best. */
  lexicalSearch(query: string, filters: HybridSearchFilters, limit: number): EpisodicRow[] {
    return this.lexicalSearchDetailed(query, filters, limit).rows
  }

  /**
   * Lexical candidates plus query-term coverage: the fraction of distinct
   * query terms matched by the best candidate. Coverage ~1 means the lexicon
   * genuinely saw the query; coverage ~0 means the hits are stray-token
   * noise (paraphrase queries) and must not drive the fusion.
   */
  lexicalSearchDetailed(
    query: string,
    filters: HybridSearchFilters,
    limit: number,
  ): { rows: EpisodicRow[]; coverage: number } {
    const match = buildFtsQuery(query)
    if (!match) return { rows: [], coverage: 0 }
    const sql = `SELECT ${EPISODIC_COLUMNS}
      FROM episodic_fts f
      JOIN episodic_memory em ON em.rowid = f.rowid
      WHERE episodic_fts MATCH ?
        AND (? IS NULL OR em.status = ?)
        AND (? IS NULL OR em.scope = ?)
        AND (? IS NULL OR em.project_id = ?)
        AND (? IS NULL OR em.timestamp >= ?)
        AND (? IS NULL OR em.timestamp <= ?)
      ORDER BY bm25(episodic_fts)
      LIMIT ?`
    const scope = filters.scope ?? null
    const projectId = filters.projectId ?? null
    const from = filters.fromIso ?? null
    const to = filters.toIso ?? null
    const status = filters.includeInactive ? null : 'active'
    const rows = this.db
      .prepare(sql)
      .all(match, status, status, scope, scope, projectId, projectId, from, from, to, to, limit) as EpisodicRow[]
    const queryTerms = queryTermsOf(query)
    const coverage = computeTermCoverage(queryTerms, rows)
    return { rows, coverage }
  }

  /** KNN vector candidates (nearest first). Rank 1 = nearest. */
  vectorSearch(
    queryVector: Float32Array,
    filters: HybridSearchFilters,
    limit: number,
  ): Array<{ row: EpisodicRow; distance: number }> {
    if (queryVector.length === 0) return []
    const blob = Buffer.from(queryVector.buffer, queryVector.byteOffset, queryVector.byteLength)
    const knn = this.db
      .prepare('SELECT v.rowid AS vec_rowid, v.distance FROM vec_episodic v WHERE v.embedding MATCH ? AND k = ? ORDER BY distance')
      .all(blob, limit) as Array<{ vec_rowid: number; distance: number }>
    if (knn.length === 0) return []

    const rowids = knn.map((hit) => hit.vec_rowid)
    const placeholders = rowids.map(() => '?').join(',')
    const mapRows = this.db
      .prepare(`SELECT vec_rowid, memory_id FROM vec_episodic_map WHERE vec_rowid IN (${placeholders})`)
      .all(...rowids) as Array<{ vec_rowid: number; memory_id: string }>
    const memoryIdByRowid = new Map(mapRows.map((row) => [row.vec_rowid, row.memory_id]))

    const memoryIds = [...new Set(memoryIdByRowid.values())]
    if (memoryIds.length === 0) return []
    const idPlaceholders = memoryIds.map(() => '?').join(',')
    const rows = this.db
      .prepare(`SELECT ${EPISODIC_COLUMNS} FROM episodic_memory em WHERE em.id IN (${idPlaceholders})`)
      .all(...memoryIds) as EpisodicRow[]
    const rowById = new Map(rows.map((row) => [row.id, row]))

    const result: Array<{ row: EpisodicRow; distance: number }> = []
    for (const hit of knn) {
      const memoryId = memoryIdByRowid.get(hit.vec_rowid)
      if (!memoryId) continue
      const row = rowById.get(memoryId)
      if (!row) continue
      if (!filters.includeInactive && row.status !== 'active') continue
      if (filters.scope && row.scope !== filters.scope) continue
      if (filters.projectId && row.project_id !== filters.projectId) continue
      if (filters.fromIso && row.timestamp < filters.fromIso) continue
      if (filters.toIso && row.timestamp > filters.toIso) continue
      result.push({ row, distance: hit.distance })
    }
    return result
  }

  /**
   * Hybrid retrieval: BM25 + cosine KNN fused with Reciprocal Rank Fusion
   * (score(d) = sum over systems of 1/(k + rank)). sqlite-vec 0.1.x cannot
   * filter inside KNN, so vector candidates are post-filtered; the pool
   * multiplier absorbs the loss.
   */
  async search(query: string, filters: HybridSearchFilters = {}): Promise<ScoredMemory[]> {
    const limit = filters.limit ?? 5
    const pool = Math.max(limit * (filters.candidateFactor ?? 4), 20)
    const queryVector = await this.embedder.embed(query)
    const vectorRows = this.vectorSearch(queryVector, filters, pool)

    const adaptive = filters.adaptive ?? this.adaptiveDefault
    const detailed = adaptive ? this.lexicalSearchDetailed(query, filters, pool) : null
    const lexicalRows = detailed ? detailed.rows : this.lexicalSearch(query, filters, pool)
    const coverage = detailed ? detailed.coverage : 1

    const fused = new Map<string, FusionEntry>()
    for (let i = 0; i < lexicalRows.length; i += 1) {
      const rank = i + 1
      const row = lexicalRows[i]
      const weight = adaptive ? Math.pow(coverage, filters.coverageAlpha ?? 1) : 1
      if (weight <= 0) break
      fused.set(row.id, { row, score: weight / (this.rrfK + rank), lexicalRank: rank, vectorRank: null, vectorDistance: null })
    }
    for (let i = 0; i < vectorRows.length; i += 1) {
      const rank = i + 1
      const candidate = vectorRows[i]
      const contribution = 1 / (this.rrfK + rank)
      const existing = fused.get(candidate.row.id)
      if (existing) {
        existing.score += contribution
        existing.vectorRank = rank
        existing.vectorDistance = candidate.distance
      } else {
        fused.set(candidate.row.id, {
          row: candidate.row,
          score: contribution,
          lexicalRank: null,
          vectorRank: rank,
          vectorDistance: candidate.distance,
        })
      }
    }

    return [...fused.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((entry) => ({
        id: entry.row.id,
        timestamp: entry.row.timestamp,
        scope: entry.row.scope,
        projectId: entry.row.project_id,
        sessionId: entry.row.session_id,
        author: entry.row.author,
        category: entry.row.category,
        summary: entry.row.summary,
        rationale: entry.row.rationale,
        status: entry.row.status,
        score: entry.score,
        lexicalRank: entry.lexicalRank,
        vectorRank: entry.vectorRank,
        vectorDistance: entry.vectorDistance,
      }))
  }
}
