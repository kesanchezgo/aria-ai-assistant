import { createHash, randomUUID } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib'
import { z } from 'zod'
import type { SqliteDb } from './db'
import type { EmbeddingEngine } from './embeddings'
import type { HybridRetriever, MemoryScope, ScoredMemory } from './retrieval'
import { buildFtsQuery } from './retrieval'
import { DEFAULT_MEMORY_TENANT_CONFIG, normalizeMemoryTenantConfig } from './tenant'
import type { MemoryTenantConfig } from './tenant'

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
  'mental_model',
  'tension',
] as const

export type EpisodicCategory = (typeof EPISODIC_CATEGORIES)[number]

export const TASK_SCOPES = ['interview', 'english', 'meeting', 'code', 'debug', 'writing', 'general'] as const

export type TaskScope = (typeof TASK_SCOPES)[number]

/**
 * TTL por modo (revision experta externa 2026-09-13): refleja la realidad
 * humana del trabajo. Entrevista/escritura viven semanas; codigo/debug dias;
 * general horas. NULL/omitido = default del modo, nunca eterno.
 */
export const TASK_TTL_SECONDS: Record<TaskScope, number> = {
  interview: 2_592_000,
  english: 1_209_600,
  meeting: 1_209_600,
  code: 345_600,
  debug: 345_600,
  writing: 2_592_000,
  general: 172_800,
}

export const SetTaskContextSchema = z.object({
  scope: z.enum(TASK_SCOPES),
  projectId: z.string().nullish(),
  keyName: z.string().min(1).max(120),
  valueJson: z.string().min(1).max(20_000),
  ttlSeconds: z.number().int().min(60).max(2_592_000).nullish(),
  operatorId: z.string().min(1).max(120).optional(),
})

export const GetTaskContextSchema = z.object({
  // scope OPCIONAL (revisión R4): sin scope, listado completo del operador.
  scope: z.enum(TASK_SCOPES).optional(),
  projectId: z.string().nullish(),
  keyName: z.string().min(1).max(120).optional(),
  operatorId: z.string().min(1).max(120).optional(),
})

export const ClearTaskContextSchema = z.object({
  scope: z.enum(TASK_SCOPES).optional(),
  projectId: z.string().min(1).max(240).nullish(),
  operatorId: z.string().min(1).max(120).optional(),
})

const COMPRESSION_THRESHOLD_BYTES = 1024
export const FTS_INDEX_TEXT_LIMIT = 20_000
const FORENSIC_MATCH_LIMIT = 25
// Auto-capture: umbrales anti-basura (revision experta 2026-09-13). Sin esto
// L3 se llena de `npm i -D tsx` y snippets de 3 lineas que degradan el FTS.
const AUTOCAP_MIN_CHARS = 120
const AUTOCAP_MIN_LINES = 8
const CODE_STRUCTURE_PATTERN =
  /(function\s+\w+|class\s+\w+|=>|\{[^}]*\}|SELECT\s+\w+\s+FROM|Error\s*:|\s+at\s+\S+\s+\(|import\s+.*from|from\s+\S+\s+import|def\s+\w+\s*\(|Traceback|Exception|interface\s+\w+|const\s+\w+\s*=)/i

/**
 * Decide si un texto merece snapshot forense. Estructura verificable:
 * tamano minimo + (fences markdown O estructura de codigo/stack).
 * El pegado plano se detecta por PATRON (stack trace, SQL, definiciones),
 * no por densidad: la puntuacion espanola normal ya da densidad alta y un
 * stack corto da densidad baja (~0.05). El patron manda, la densidad no.
 */
export function shouldAutoCapture(text: string): boolean {
  if (!text || text.length < AUTOCAP_MIN_CHARS) return false
  const lines = text.split('\n').length
  if (/```[\s\S]*?```/.test(text)) {
    const fences = text.match(/```[\s\S]*?```/g) ?? []
    const biggest = Math.max(...fences.map((f) => f.length))
    if (biggest >= AUTOCAP_MIN_CHARS || lines >= AUTOCAP_MIN_LINES) return true
    if (CODE_STRUCTURE_PATTERN.test(text)) return true
    return false
  }
  // Pegado plano sin fences: basta estructura reconocible + 3 lineas.
  return CODE_STRUCTURE_PATTERN.test(text) && lines >= 3
}

/** Extrae lo citable: fences si hay, si no el bloque plano completo. */
export function extractCitable(text: string): string {
  const fences = text.match(/```[\s\S]*?```/g)
  if (fences && fences.length > 0) return fences.join('\n\n').slice(0, 50_000)
  return text.slice(0, 50_000)
}

export const LogEpisodicMemorySchema = z.object({
  scope: z.enum(['workspace', 'personal', 'research']).default('personal'),
  projectId: z.string().nullish(),
  sessionId: z.string().nullish(),
  author: z.enum(['user', 'agent', 'system']).default('agent'),
  category: z.enum(EPISODIC_CATEGORIES),
  summary: z.string().min(1),
  rationale: z.string().nullish(),
  supersedesId: z.string().nullish(),
  semanticSupersede: z.boolean().optional(),
  subjectType: z.enum(['CREATOR', 'OPERATOR']).optional(),
  operatorId: z.string().min(1).max(120).optional(),
  privacyTier: z.enum(['PUBLIC_LEGACY', 'FAMILY_ONLY', 'CONFIDENTIAL_VAULT']).optional(),
  isImmutable: z.boolean().optional(),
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
  category: z.enum(EPISODIC_CATEGORIES).optional(),
  limit: z.number().int().min(1).max(20).default(8),
  activeOperator: z.string().min(1).max(120).optional(),
  interlocutorName: z.string().min(1).max(120).nullish(),
})

export const SearchForensicStoreSchema = z.object({
  // query OPCIONAL (revisión R5): sin query, listado de los últimos
  // artefactos respetando el gate de tenant (scope <> 'personal').
  query: z.string().min(1).optional(),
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
    integrity: 'verified' | 'hash_mismatch' | 'corrupt_payload'
    ok: boolean
    data: string | null
    truncated: boolean
    content: string
  }>
}

export interface TaskContextItem {
  scope: string
  projectId: string | null
  keyName: string
  valueJson: string
  updatedAt: string
  operatorId: string
  /** ISO de expiración (purga oportunista previa) — nulo si el registro no caduca. */
  expiresAt: string | null
}

/**
 * L1 — mediano plazo: estado vivo de la tarea por (scope=modo, proyecto).
 * Clave-valor con TTL: el agente recuerda en que iba cada modo sin mezclar
 * dominios (una entrevista no contamina una revision de codigo). Expira solo
 * para no acumular basura; lo importante vive en L2/L3.
 */

function vecToBlob(vec: Float32Array): Buffer {
  return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength)
}

export class MemoryTools {
  private readonly db: SqliteDb
  private readonly embedder: EmbeddingEngine
  private readonly retriever: HybridRetriever
  private tenant: MemoryTenantConfig

  constructor(
    db: SqliteDb,
    embedder: EmbeddingEngine,
    retriever: HybridRetriever,
    tenant: Partial<MemoryTenantConfig> = DEFAULT_MEMORY_TENANT_CONFIG,
  ) {
    this.db = db
    this.embedder = embedder
    this.retriever = retriever
    this.tenant = normalizeMemoryTenantConfig(tenant)
  }

  setTenantContext(tenant: Partial<MemoryTenantConfig>): void {
    this.tenant = normalizeMemoryTenantConfig(tenant)
  }

  tenantContext(): MemoryTenantConfig {
    return { ...this.tenant }
  }

  async logEpisodicMemory(raw: unknown): Promise<LoggedMemory> {
    const input = LogEpisodicMemorySchema.parse(raw)
    const activeOperator = this.tenant.active_operator
    const requestedSubject = input.subjectType ?? (activeOperator === 'owner' ? 'CREATOR' : 'OPERATOR')
    // A secondary operator can never impersonate the creator in a write payload.
    const subjectType = activeOperator === 'owner' ? requestedSubject : 'OPERATOR'
    const operatorId = subjectType === 'CREATOR'
      ? 'owner'
      : (activeOperator === 'owner' ? (input.operatorId ?? 'owner') : activeOperator)
    // Un operador secundario nunca hereda PUBLIC_LEGACY (sería visible para
    // cualquier otro operador): su memoria nace CONFIDENTIAL_VAULT.
    const privacyTier = activeOperator === 'owner'
      ? (input.privacyTier ?? 'PUBLIC_LEGACY')
      : 'CONFIDENTIAL_VAULT'
    const isImmutable = activeOperator === 'owner' && input.isImmutable === true ? 1 : 0
    const id = randomUUID()
    const embeddingText = input.rationale ? `${input.summary}\n${input.rationale}` : input.summary
    const embedding = await this.embedder.embed(embeddingText)
    let supersededTarget = false
    // Supersede semántico opt-in: si semanticSupersede es true, busca el
    // episodio activo de la misma categoría con mayor similitud coseno.
    // El UPDATE ocurre dentro de la transacción (FK requiere que el nuevo exista).
    let semanticSupersedeTargetId: string | null = null
    if (input.semanticSupersede === true) {
      const candidates = await this.retriever.search(embeddingText, {
        limit: 3,
        activeOperator,
      })
      // La comparación es summary-a-summary: el vector de almacenamiento usa
      // summary+rationale y contra un prior solo-summary bajaría la similitud
      // artificialmente (fallo real detectado por la regresión de consolidación).
      const summaryVector = await this.embedder.embed(input.summary)
      for (const hit of candidates) {
        if (hit.category !== input.category) continue
        if (hit.status !== 'active') continue
        if (hit.subject_type === 'OPERATOR' && hit.operator_id !== activeOperator) continue
        if (hit.subject_type === 'CREATOR' && activeOperator !== 'owner') continue
        // similitud coseno directa con el embedder (funciona con filas legadas sin embedding vectorial)
        const priorVector = await this.embedder.embed(hit.summary)
        let dot = 0
        let normA = 0
        let normB = 0
        const len = Math.min(summaryVector.length, priorVector.length)
        for (let i = 0; i < len; i += 1) {
          dot += summaryVector[i] * priorVector[i]
          normA += summaryVector[i] * summaryVector[i]
          normB += priorVector[i] * priorVector[i]
        }
        const similarity = dot / (Math.sqrt(normA) * Math.sqrt(normB) || 1)
        if (similarity > 0.85) {
          semanticSupersedeTargetId = hit.id
          break
        }
      }
    }
    const insert = this.db.transaction(() => {
      if (input.supersedesId && activeOperator !== 'owner') {
        const target = this.db.prepare(
          'SELECT subject_type, is_immutable, operator_id FROM episodic_memory WHERE id = ?',
        ).get(input.supersedesId) as { subject_type: string; is_immutable: number; operator_id: string } | undefined
        if (!target) throw new Error(`supersedes_id target not found: ${String(input.supersedesId)}`)
        if (target.is_immutable === 1 || target.subject_type === 'CREATOR') {
          throw new Error(`immutable creator memory cannot be superseded by operator ${activeOperator}`)
        }
        // aislamiento entre operadores: bob no puede supersedear memorias de alice
        if (target.subject_type === 'OPERATOR' && target.operator_id !== activeOperator) {
          throw new Error(`operator ${activeOperator} cannot supersede memory belonging to ${target.operator_id}`)
        }
      }
      this.db
        .prepare(
          `INSERT INTO episodic_memory
             (id, scope, project_id, session_id, author, category, summary, rationale,
              supersedes_id, subject_type, operator_id, privacy_tier, is_immutable)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          subjectType,
          operatorId,
          privacyTier,
          isImmutable,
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
      if (semanticSupersedeTargetId) {
        this.db
          .prepare("UPDATE episodic_memory SET status = 'superseded', invalidated_by = ? WHERE id = ? AND status = 'active'")
          .run(id, semanticSupersedeTargetId)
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
    if (this.tenant.active_operator !== 'owner') {
      throw new Error(`creator profile is immutable for secondary operator ${this.tenant.active_operator}`)
    }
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
    const activeOperator = this.tenant.active_operator === 'owner'
      ? (input.activeOperator ?? 'owner')
      : this.tenant.active_operator
    return this.retriever.search(input.query, {
      scope: input.scope,
      projectId: input.projectId ?? null,
      category: input.category,
      limit: input.limit,
      activeOperator,
      interlocutorName: input.interlocutorName ?? null,
    })
  }

  setTaskContext(raw: unknown): TaskContextItem {
    const input = SetTaskContextSchema.parse(raw)
    // Default por modo, nunca eterno: sin ttl explicito se usa el del modo.
    const effectiveTtl = input.ttlSeconds ?? TASK_TTL_SECONDS[input.scope] ?? 604800
    const operatorId = this.tenant.active_operator === 'owner'
      ? (input.operatorId ?? 'owner')
      : this.tenant.active_operator
    const expiresAt = `strftime('%Y-%m-%dT%H:%M:%fZ','now','+${effectiveTtl} seconds')`
    const conflictTarget = input.projectId == null
      ? '(scope, operator_id, key_name) WHERE project_id IS NULL'
      : '(scope, project_id, operator_id, key_name)'
    this.db
      .prepare(
        `INSERT INTO task_context (id, scope, project_id, operator_id, key_name, value_json, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ${expiresAt})
         ON CONFLICT ${conflictTarget} DO UPDATE SET
           value_json = excluded.value_json,
           expires_at = excluded.expires_at,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
      )
      .run(randomUUID(), input.scope, input.projectId ?? null, operatorId, input.keyName, input.valueJson)
    const row = this.db
      .prepare(
        `SELECT scope, project_id, operator_id, key_name, value_json, updated_at, expires_at FROM task_context
         WHERE scope = ? AND operator_id = ? AND ((? IS NULL AND project_id IS NULL) OR project_id = ?) AND key_name = ?`,
      )
      .get(input.scope, operatorId, input.projectId ?? null, input.projectId ?? null, input.keyName) as {
      scope: string
      project_id: string | null
      operator_id: string
      key_name: string
      value_json: string
      updated_at: string
      expires_at: string | null
    }
    return {
      scope: row.scope,
      projectId: row.project_id,
      keyName: row.key_name,
      valueJson: row.value_json,
      updatedAt: row.updated_at,
      operatorId: row.operator_id,
      expiresAt: row.expires_at ?? null,
    }
  }

  clearTaskContext(raw: unknown): { deleted: number; operatorId: string } {
    const input = ClearTaskContextSchema.parse(raw)
    const operatorId = this.tenant.active_operator === 'owner'
      ? (input.operatorId ?? 'owner')
      : this.tenant.active_operator
    const clauses = ['operator_id = ?']
    const params: unknown[] = [operatorId]

    if (input.scope) {
      clauses.push('scope = ?')
      params.push(input.scope)
    }
    if (input.projectId != null) {
      clauses.push('project_id = ?')
      params.push(input.projectId)
    }

    const result = this.db
      .prepare(`DELETE FROM task_context WHERE ${clauses.join(' AND ')}`)
      .run(...params)
    return { deleted: Number(result.changes), operatorId }
  }

  getTaskContext(raw: unknown): TaskContextItem[] {
    const input = GetTaskContextSchema.parse(raw)
    // Purga oportunista: lo vencido no se devuelve ni se acumula.
    this.db.prepare(`DELETE FROM task_context WHERE expires_at IS NOT NULL AND expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now')`).run()
    const operatorId = this.tenant.active_operator === 'owner'
      ? (input.operatorId ?? 'owner')
      : this.tenant.active_operator
    // scope OPCIONAL (revisión R4): sin scope, TODAS las tareas vigentes del
    // operador activo (el workbench lista el conjunto completo).
    const rows = (
      input.scope === undefined || input.scope === null
        ? this.db
            .prepare(
              `SELECT scope, project_id, operator_id, key_name, value_json, updated_at, expires_at FROM task_context
               WHERE operator_id = ?
               ORDER BY updated_at DESC LIMIT 100`,
            )
            .all(operatorId)
        : this.db
            .prepare(
              `SELECT scope, project_id, operator_id, key_name, value_json, updated_at, expires_at FROM task_context
               WHERE scope = ? AND operator_id = ? AND ((? IS NULL AND project_id IS NULL) OR project_id = ?)
                 AND (? IS NULL OR key_name = ?)
               ORDER BY updated_at DESC LIMIT 100`,
            )
            .all(input.scope, operatorId, input.projectId ?? null, input.projectId ?? null, input.keyName ?? null, input.keyName ?? null)
    ) as Array<{
      scope: string
      project_id: string | null
      operator_id: string
      key_name: string
      value_json: string
      updated_at: string
      expires_at: string | null
    }>
    return rows.map((row) => ({
      scope: row.scope,
      projectId: row.project_id,
      keyName: row.key_name,
      valueJson: row.value_json,
      updatedAt: row.updated_at,
      operatorId: row.operator_id,
      expiresAt: row.expires_at ?? null,
    }))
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
    // Dedup determinista (revision experta 2026-09-13): mismo contenido no se
    // duplica; se devuelve el artefacto existente. L3 no se llena de basura.
    // Gate tenant: sin esto, un operador confirma por hash la existencia de un
    // artefacto personal del dueño (oraculo) y hereda su id. Mismo criterio
    // que searchForensicStore: los artefactos personales solo alcanzan al owner.
    const dedupSql = this.tenant.active_operator === 'owner'
      ? 'SELECT id, sha256_hash, compressed, LENGTH(raw_payload) AS bytes FROM cold_forensic_store WHERE sha256_hash = ? LIMIT 1'
      : "SELECT id, sha256_hash, compressed, LENGTH(raw_payload) AS bytes FROM cold_forensic_store WHERE sha256_hash = ? AND scope <> 'personal' LIMIT 1"
    const existing = this.db
      .prepare(dedupSql)
      .get(sha256) as { id: string; sha256_hash: string; compressed: number; bytes: number } | undefined
    if (existing) {
      return { id: existing.id, sha256: existing.sha256_hash, compressed: existing.compressed === 1, bytes: existing.bytes }
    }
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
    // Gate tenant: los artefactos personales (scope='personal') del archivo
    // frio solo son alcanzables por el owner. El resto de operadores reciben
    // exclusivamente scope workspace/research.
    if (this.tenant.active_operator !== 'owner') {
      conditions.push("c.scope <> 'personal'")
    }
    if (input.query !== undefined) {
      const match = buildFtsQuery(input.query)
      if (match) {
        conditions.push('c.id IN (SELECT m.artifact_id FROM forensic_fts f JOIN forensic_fts_map m ON m.fts_rowid = f.rowid WHERE forensic_fts MATCH ?)')
        params.push(match)
      } else {
        conditions.push('c.compressed = 0 AND instr(CAST(c.raw_payload AS TEXT), ?) > 0')
        params.push(input.query)
      }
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
         ${conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''}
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
        const metadata = {
          id: row.id,
          timestamp: row.timestamp,
          eventType: row.event_type,
          sessionId: row.session_id,
          filePath: row.file_path,
        }
        let payload: Buffer
        try {
          payload = row.compressed === 1 ? brotliDecompressSync(row.raw_payload) : row.raw_payload
        } catch {
          return {
            ...metadata,
            integrity: 'corrupt_payload' as const,
            ok: false,
            data: null,
            truncated: false,
            content: `[corrupt payload: decompression failed; forensic id ${row.id}]`,
          }
        }
        const actualHash = createHash('sha256').update(payload).digest('hex')
        // Never decode or return unverified text, even when Brotli succeeded.
        if (actualHash !== row.sha256_hash) {
          return {
            ...metadata,
            integrity: 'hash_mismatch' as const,
            ok: false,
            data: null,
            truncated: false,
            content: `[hash mismatch: payload withheld; forensic id ${row.id}]`,
          }
        }
        const fullText = payload.toString('utf8')
        const truncated = fullText.length > input.maxChars
        const content = truncated
          ? `${fullText.slice(0, input.maxChars)}\n...[truncated; forensic id ${row.id}]`
          : fullText
        return {
          ...metadata,
          integrity: 'verified' as const,
          ok: true,
          data: content,
          truncated,
          content,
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
      case 'set_task_context':
        return this.setTaskContext(args)
      case 'get_task_context':
        return this.getTaskContext(args)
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
          subjectType: { type: 'string', enum: ['CREATOR', 'OPERATOR'] },
          operatorId: { type: 'string', description: 'Tenant owner for OPERATOR memories' },
          privacyTier: { type: 'string', enum: ['PUBLIC_LEGACY', 'FAMILY_ONLY', 'CONFIDENTIAL_VAULT'] },
          isImmutable: { type: 'boolean' },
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
          category: { type: 'string', enum: EPISODIC_CATEGORIES },
          limit: { type: 'integer', minimum: 1, maximum: 20 },
          activeOperator: { type: 'string' },
          interlocutorName: { type: 'string' },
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
  {
    type: 'function',
    function: {
      name: 'set_task_context',
      description:
        'Save live task state for the current mode (L1 medium-term). Survives restarts, expires by TTL. Never use for permanent facts (use update_user_preference) or decisions (use log_episodic_memory).',
      parameters: {
        type: 'object',
        properties: {
          scope: { type: 'string', enum: ['interview', 'english', 'meeting', 'code', 'debug', 'writing', 'general'] },
          projectId: { type: 'string', description: 'Project identifier when relevant' },
          keyName: { type: 'string', description: 'Stable key, e.g. current_topic, open_question, last_file' },
          valueJson: { type: 'string', description: 'JSON-encoded value' },
          ttlSeconds: { type: 'integer', minimum: 60, description: 'Time to live; default 7 days when omitted' },
          operatorId: { type: 'string', description: 'Tenant operator; defaults to the active tenant' },
        },
        required: ['scope', 'keyName', 'valueJson'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_task_context',
      description:
        'Read live task state for the current mode (L1 medium-term). Expired entries are purged automatically.',
      parameters: {
        type: 'object',
        properties: {
          scope: { type: 'string', enum: ['interview', 'english', 'meeting', 'code', 'debug', 'writing', 'general'] },
          projectId: { type: 'string' },
          keyName: { type: 'string' },
          operatorId: { type: 'string' },
        },
        required: ['scope'],
      },
    },
  },
]
