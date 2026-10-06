import { Buffer } from 'node:buffer'
import type { SqliteDb } from './db'
import type { EmbeddingEngine } from './embeddings'

export type MemoryScope = 'workspace' | 'personal' | 'research'
export type MemoryStatus = 'active' | 'superseded' | 'deprecated'
export type SubjectType = 'CREATOR' | 'OPERATOR'
export type PrivacyTier = 'PUBLIC_LEGACY' | 'FAMILY_ONLY' | 'CONFIDENTIAL_VAULT'

/**
 * Reciprocal Rank Fusion constant from the canonical paper (Cormack, Clarke
 * & Buettcher, SIGIR 2009); standard default across IR systems.
 */
export const RRF_K = 60

/**
 * Minimum cosine similarity accepted from the dense retrieval path. The value
 * is intentionally exported/configurable: 0.35 keeps useful paraphrase
 * candidates while rejecting more weakly related vector-only noise.
 */
export const DEFAULT_MIN_VECTOR_RELEVANCE = 0.35

/** Final deterministic floor applied to vector-backed fused results. */
export const DEFAULT_MIN_RELEVANCE_FLOOR = DEFAULT_MIN_VECTOR_RELEVANCE

/**
 * `vec0` uses L2 distance unless a different metric is declared on the table.
 * This project stores L2-normalized vectors, so cosine similarity is
 * `1 - (L2 distance² / 2)`. Keeping the conversion here prevents treating a
 * lower-is-better sqlite-vec distance as a higher-is-better relevance score.
 */
export function sqliteVecDistanceToCosineRelevance(distance: number): number {
  if (!Number.isFinite(distance) || distance < 0) return -1
  return Math.max(-1, Math.min(1, 1 - (distance * distance) / 2))
}

function normalizeRelevanceFloor(value: number, name: string): number {
  if (!Number.isFinite(value) || value < -1 || value > 1) {
    throw new RangeError(`${name} must be a finite number between -1 and 1`)
  }
  return value
}

/**
 * Bypass historico: si el usuario pregunta por el pasado descartado, el
 * retrieval incluye superseded/deprecated JUNTO a la vigente (marcadas por
 * status) en vez de ocultarlas. Sin esto, "que usabamos antes" fuerza al
 * LLM a alucinar porque el filtro `active` lo oculta todo.
 */
export function wantsHistoricalScope(query: string): boolean {
  return /(antes de|que us[aá]bamos|que (era|ten[ií]amos) antes|por qu[eé] lo descartamos|por que lo descartamos|historia de|evoluci[oó]n de|como era antes|cómo era antes|versiones anteriores|que hab[ií]a antes)/i.test(
    query,
  )
}

export interface HybridSearchFilters {
  scope?: MemoryScope
  projectId?: string | null
  /** String-compatible category filter; the concrete enum lives in tools.ts. */
  category?: string
  fromIso?: string | null
  toIso?: string | null
  limit?: number
  /** Minimum cosine relevance for dense candidates before RRF fusion. */
  minVectorRelevance?: number
  /** Final floor for entries that have a dense-retrieval contribution. */
  minRelevanceFloor?: number
  /** Active tenant used to enforce privacy before ranking. */
  activeOperator?: string
  /** Social-graph identity used to derive family/stranger access. */
  interlocutorName?: string | null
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
  /** Columnas de tenant que viajan en el SELECT (aislamiento estricto). */
  subject_type: string
  operator_id: string
  privacy_tier: string
  is_immutable: number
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
  supersedes_id: string | null
  subject_type: SubjectType
  operator_id: string
  privacy_tier: PrivacyTier
  is_immutable: number
}

const EPISODIC_COLUMNS = `em.id, em.timestamp, em.scope, em.project_id, em.session_id,
  em.author, em.category, em.summary, em.rationale, em.status, em.supersedes_id,
  em.subject_type, em.operator_id, em.privacy_tier, em.is_immutable`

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
  vectorRelevance: number | null
}

export class HybridRetriever {
  private readonly db: SqliteDb
  private readonly embedder: EmbeddingEngine
  readonly rrfK: number
  private readonly adaptiveDefault: boolean
  private readonly minVectorRelevance: number
  private readonly minRelevanceFloor: number

  private privacyAccess(filters: HybridSearchFilters): { sql: string; params: unknown[] } {
    const activeOperator = filters.activeOperator?.trim() || 'owner'
    if (activeOperator === 'owner') {
      return {
        sql: "((em.subject_type = 'CREATOR' AND em.privacy_tier IN ('PUBLIC_LEGACY', 'FAMILY_ONLY', 'CONFIDENTIAL_VAULT')) OR (em.subject_type = 'OPERATOR' AND em.operator_id = ?))",
        params: ['owner'],
      }
    }

    // Elevación family desde la IDENTIDAD del operador autenticado (grafo
    // social), nunca desde el nombre adjunto a la consulta: un operador
    // familiar ve FAMILY_ONLY del creador; el resto solo PUBLIC.
    let familyTrusted = false
    const identityRows = this.db.prepare(
      'SELECT relation_type, trust_score FROM interlocutor_graph WHERE name = ?',
    ).all(activeOperator) as Array<{ relation_type: string; trust_score: number }>
    // Nombres ambiguos se tratan como desconocidos, a propósito.
    familyTrusted = identityRows.length === 1 && identityRows[0].relation_type === 'family' && identityRows[0].trust_score >= 0.8
    const tiers = familyTrusted ? ['PUBLIC_LEGACY', 'FAMILY_ONLY'] : ['PUBLIC_LEGACY']
    const placeholders = tiers.map(() => '?').join(', ')
    // Aislamiento estricto: los tiers de legado aplican ÚNICAMENTE a registros
    // del Creador. Sin el filtro de subject_type, un operador secundario
    // recuperaría memorias PUBLIC_LEGACY de OTROS operadores (fuga bob<-alice).
    return {
      sql: `((em.subject_type = 'CREATOR' AND em.privacy_tier IN (${placeholders})) OR (em.subject_type = 'OPERATOR' AND em.operator_id = ?))`,
      params: [...tiers, activeOperator],
    }
  }

  private isVisible(row: EpisodicRow, filters: HybridSearchFilters): boolean {
    const activeOperator = filters.activeOperator?.trim() || 'owner'
    if (activeOperator === 'owner') {
      return (row.subject_type === 'CREATOR' && ['PUBLIC_LEGACY', 'FAMILY_ONLY', 'CONFIDENTIAL_VAULT'].includes(row.privacy_tier))
        || (row.subject_type === 'OPERATOR' && row.operator_id === 'owner')
    }
    // Elevación family desde la IDENTIDAD del operador autenticado (grafo
    // social), nunca desde el nombre adjunto a la consulta.
    let familyTrusted = false
    const identityRows = this.db.prepare(
      'SELECT relation_type, trust_score FROM interlocutor_graph WHERE name = ?',
    ).all(activeOperator) as Array<{ relation_type: string; trust_score: number }>
    familyTrusted = identityRows.length === 1 && identityRows[0].relation_type === 'family' && identityRows[0].trust_score >= 0.8
    // Aislamiento estricto: los tiers de legado solo alcanzan al Creador;
    // las memorias de otro operador nunca son visibles aunque sean PUBLIC.
    const isCreatorTierAllowed = row.subject_type === 'CREATOR' && (
      row.privacy_tier === 'PUBLIC_LEGACY' || (familyTrusted && row.privacy_tier === 'FAMILY_ONLY')
    )
    return isCreatorTierAllowed || (row.subject_type === 'OPERATOR' && row.operator_id === activeOperator)
  }

  constructor(
    db: SqliteDb,
    embedder: EmbeddingEngine,
    rrfK: number = RRF_K,
    adaptiveDefault = false,
    minVectorRelevance: number = DEFAULT_MIN_VECTOR_RELEVANCE,
    minRelevanceFloor: number = DEFAULT_MIN_RELEVANCE_FLOOR,
  ) {
    this.db = db
    this.embedder = embedder
    this.rrfK = rrfK
    this.adaptiveDefault = adaptiveDefault
    this.minVectorRelevance = normalizeRelevanceFloor(minVectorRelevance, 'minVectorRelevance')
    this.minRelevanceFloor = normalizeRelevanceFloor(minRelevanceFloor, 'minRelevanceFloor')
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
    const privacy = this.privacyAccess(filters)
    const sql = `SELECT ${EPISODIC_COLUMNS}
      FROM episodic_fts f
      JOIN episodic_memory em ON em.rowid = f.rowid
      WHERE episodic_fts MATCH ?
        AND (? IS NULL OR em.status = ?)
        AND (? IS NULL OR em.scope = ?)
        AND (? IS NULL OR em.project_id = ?)
        AND (? IS NULL OR em.category = ?)
        AND (? IS NULL OR em.timestamp >= ?)
        AND (? IS NULL OR em.timestamp <= ?)
        AND ${privacy.sql}
      ORDER BY bm25(episodic_fts)
      LIMIT ?`
    const scope = filters.scope ?? null
    const projectId = filters.projectId ?? null
    const category = filters.category ?? null
    const from = filters.fromIso ?? null
    const to = filters.toIso ?? null
    const status = filters.includeInactive ? null : 'active'
    const rows = this.db
      .prepare(sql)
      .all(match, status, status, scope, scope, projectId, projectId, category, category, from, from, to, to, ...privacy.params, limit) as EpisodicRow[]
    const queryTerms = queryTermsOf(query)
    const coverage = computeTermCoverage(queryTerms, rows)
    return { rows, coverage }
  }

  /**
   * Historical retrieval must preserve explicit causal lineage even when an
   * ancestor shares no lexical terms with the question. The relevance floor
   * protects normal retrieval from vector noise; a `supersedes_id` edge is a
   * stronger, audited signal and is therefore restored only for historical
   * queries.
   */
  private causalAncestors(seed: EpisodicRow, filters: HybridSearchFilters): EpisodicRow[] {
    const ancestors: EpisodicRow[] = []
    const seen = new Set<string>()
    const privacy = this.privacyAccess(filters)
    let nextId = seed.supersedes_id
    while (nextId && !seen.has(nextId)) {
      seen.add(nextId)
      const row = this.db
        .prepare(`SELECT ${EPISODIC_COLUMNS} FROM episodic_memory em WHERE em.id = ? AND ${privacy.sql}`)
        .get(nextId, ...privacy.params) as EpisodicRow | undefined
      if (!row) break
      if (filters.scope && row.scope !== filters.scope) break
      if (filters.projectId && row.project_id !== filters.projectId) break
      if (filters.category && row.category !== filters.category) break
      if (filters.fromIso && row.timestamp < filters.fromIso) break
      if (filters.toIso && row.timestamp > filters.toIso) break
      if (!filters.includeInactive && row.status !== 'active') break
      if (!this.isVisible(row, filters)) break
      ancestors.push(row)
      nextId = row.supersedes_id
    }
    return ancestors
  }

  /** KNN vector candidates (nearest first). Rank 1 = nearest. */
  vectorSearch(
    queryVector: Float32Array,
    filters: HybridSearchFilters,
    limit: number,
  ): Array<{ row: EpisodicRow; distance: number; relevance: number }> {
    if (queryVector.length === 0) return []
    const minVectorRelevance = normalizeRelevanceFloor(
      filters.minVectorRelevance ?? this.minVectorRelevance,
      'minVectorRelevance',
    )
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
    const privacy = this.privacyAccess(filters)
    const rows = this.db
      .prepare(`SELECT ${EPISODIC_COLUMNS} FROM episodic_memory em WHERE em.id IN (${idPlaceholders}) AND ${privacy.sql}`)
      .all(...memoryIds, ...privacy.params) as EpisodicRow[]
    const rowById = new Map(rows.map((row) => [row.id, row]))

    const result: Array<{ row: EpisodicRow; distance: number; relevance: number }> = []
    for (const hit of knn) {
      const memoryId = memoryIdByRowid.get(hit.vec_rowid)
      if (!memoryId) continue
      const row = rowById.get(memoryId)
      if (!row) continue
      if (!filters.includeInactive && row.status !== 'active') continue
      if (filters.scope && row.scope !== filters.scope) continue
      if (filters.projectId && row.project_id !== filters.projectId) continue
      if (filters.category && row.category !== filters.category) continue
      if (filters.fromIso && row.timestamp < filters.fromIso) continue
      if (filters.toIso && row.timestamp > filters.toIso) continue
      const relevance = sqliteVecDistanceToCosineRelevance(hit.distance)
      if (relevance < minVectorRelevance) continue
      result.push({ row, distance: hit.distance, relevance })
    }
    return result
  }

  /**
   * Hybrid retrieval: BM25 + cosine KNN fused with Reciprocal Rank Fusion
   * (score(d) = sum over systems of 1/(k + rank)). sqlite-vec 0.1.x cannot
   * filter inside KNN, so vector candidates are post-filtered; the pool
   * multiplier absorbs the loss.
   *
   * Causalidad reversa (pregunta historica explicita): por defecto solo
   * `active` para no servir decisiones muertas como vigentes. Si el prompt
   * pide el pasado descartado ("antes de", "que usabamos", "por que lo
   * descartamos"), el bypass trae superseded/deprecated JUNTO a la activa
   * vigente, marcadas por status para que el modelo narre el cambio sin
   * alucinar. Ver `wantsHistoricalScope`.
   */
  async search(query: string, filters: HybridSearchFilters = {}): Promise<ScoredMemory[]> {
    const historical = filters.includeInactive ?? wantsHistoricalScope(query)
    const effective: HybridSearchFilters = { ...filters, includeInactive: historical }
    const limit = effective.limit ?? 5
    const minRelevanceFloor = normalizeRelevanceFloor(
      effective.minRelevanceFloor ?? this.minRelevanceFloor,
      'minRelevanceFloor',
    )
    const pool = Math.max(limit * (effective.candidateFactor ?? 4), 20)
    const queryVector = await this.embedder.embed(query)
    const vectorRows = this.vectorSearch(queryVector, effective, pool)

    const adaptive = effective.adaptive ?? this.adaptiveDefault
    const detailed = adaptive ? this.lexicalSearchDetailed(query, effective, pool) : null
    const lexicalRows = detailed ? detailed.rows : this.lexicalSearch(query, effective, pool)
    const coverage = detailed ? detailed.coverage : 1

    const fused = new Map<string, FusionEntry>()
    for (let i = 0; i < lexicalRows.length; i += 1) {
      const rank = i + 1
      const row = lexicalRows[i]
      const weight = adaptive ? Math.pow(coverage, effective.coverageAlpha ?? 1) : 1
      if (weight <= 0) break
      fused.set(row.id, {
        row,
        score: weight / (this.rrfK + rank),
        lexicalRank: rank,
        vectorRank: null,
        vectorDistance: null,
        vectorRelevance: null,
      })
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
        existing.vectorRelevance = candidate.relevance
      } else {
        fused.set(candidate.row.id, {
          row: candidate.row,
          score: contribution,
          lexicalRank: null,
          vectorRank: rank,
          vectorDistance: candidate.distance,
          vectorRelevance: candidate.relevance,
        })
      }
    }

    if (historical) {
      // Add explicit ancestors after fusion, so they are not lost merely
      // because the historical question uses different vocabulary. Their
      // score stays immediately below the causal child and they bypass the
      // vector floor because the causal edge is the relevance proof.
      const seeds = [...fused.values()]
      for (const seed of seeds) {
        let childScore = seed.score
        for (const ancestor of this.causalAncestors(seed.row, effective)) {
          if (fused.has(ancestor.id)) {
            childScore = Math.max(0, childScore - Number.EPSILON)
            continue
          }
          childScore = Math.max(0, childScore - Number.EPSILON)
          fused.set(ancestor.id, {
            row: ancestor,
            score: childScore,
            lexicalRank: null,
            vectorRank: null,
            vectorDistance: null,
            vectorRelevance: null,
          })
        }
      }
    }

    return [...fused.values()]
      .filter((entry) => entry.vectorRelevance === null || entry.vectorRelevance >= minRelevanceFloor)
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
        subject_type: entry.row.subject_type,
        operator_id: entry.row.operator_id,
        privacy_tier: entry.row.privacy_tier,
        is_immutable: entry.row.is_immutable,
        score: entry.score,
        lexicalRank: entry.lexicalRank,
        vectorRank: entry.vectorRank,
        vectorDistance: entry.vectorDistance,
      }))
  }
}
