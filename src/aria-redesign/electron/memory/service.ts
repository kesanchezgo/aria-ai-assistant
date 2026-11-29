import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { brotliDecompressSync } from 'node:zlib'
import path from 'node:path'
import { factoryResetMemory, openDatabase, resolveDbPath } from './db'
import type { FactoryResetReport, SqliteDb } from './db'
import { createDefaultEmbedder } from './embeddings'
import type { EmbeddingEngine } from './embeddings'
import { HybridRetriever, RRF_K } from './retrieval'
import type { MemoryScope, MemoryStatus, ScoredMemory } from './retrieval'
import { FTS_INDEX_TEXT_LIMIT, MemoryTools } from './tools'
import type { ForensicArtifact, ForensicSearchResult, LoggedMemory } from './tools'
import { heuristicConsolidationCandidate } from './orchestrator'
import { loadIdentityKernel } from './identity'
import type { TaskContextItem } from './tools'
import { AspirationsLedger, detectRegisterDomain, directiveFor, policyFor, registerDirective, SocialGraph, StylometryEngine } from './stylometry'
import type { Aspiration, Interlocutor } from './stylometry'
import { DEFAULT_MEMORY_TENANT_CONFIG, normalizeMemoryTenantConfig } from './tenant'
import type { MemoryTenantConfig } from './tenant'
import { detectStyleCorrection, normalizeStyleTerm, styleConstraintBlock } from './styleRules'
import type { StyleCorrection } from './styleRules'
export { detectStyleCorrection } from './styleRules'


export interface MemoryEngineStatus {
  dbPath: string
  modelId: string
  dimensions: number
  onnx: boolean
  episodicActive: number
  profileFacts: number
  forensicArtifacts: number
  taskEntries: number
  taskByMode: Record<string, number>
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
  task: TaskContextItem[]
  voice: string
  styleConstraints: string
  register: string
  interlocutor: Interlocutor | null
  aspirations: Aspiration[]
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
  /** Tenant/privacidad expuestos para el inspector (chips + SELLADA). */
  privacy_tier?: string
  is_immutable?: number
  subject_type?: string
  operator_id?: string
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
  readonly stylo: StylometryEngine
  readonly social: SocialGraph
  readonly aspirations: AspirationsLedger
  readonly dbPath: string
  private correctionQueue: Promise<void> = Promise.resolve()
  private correctionFailure: unknown
  private tenant: MemoryTenantConfig

  private constructor(
    db: SqliteDb,
    embedder: EmbeddingEngine,
    retriever: HybridRetriever,
    dbPath: string,
    tenant: Partial<MemoryTenantConfig> = DEFAULT_MEMORY_TENANT_CONFIG,
  ) {
    this.db = db
    this.embedder = embedder
    this.retriever = retriever
    this.dbPath = dbPath
    this.tenant = normalizeMemoryTenantConfig(tenant)
    this.tools = new MemoryTools(db, embedder, retriever, this.tenant)
    this.stylo = new StylometryEngine(db, this.tenant)
    this.social = new SocialGraph(db)
    this.aspirations = new AspirationsLedger(db)
  }

  static async create(
    dbPath?: string,
    tenant: Partial<MemoryTenantConfig> = DEFAULT_MEMORY_TENANT_CONFIG,
  ): Promise<MemoryService> {
    const resolvedPath = resolveDbPath(dbPath)
    const db = openDatabase({ path: resolvedPath })
    const embedder = await createDefaultEmbedder(true)
    const retriever = new HybridRetriever(db, embedder, RRF_K, true)
    return new MemoryService(db, embedder, retriever, resolvedPath, tenant)
  }

  setTenantContext(tenant: Partial<MemoryTenantConfig>): void {
    // Parcial SOBRE lo vigente: un { active_operator } aislado NO puede
    // resetear freeze_owner_stylometry a false (revisión A3 — el toggle
    // FREEZE OWNER STYLOMETRY dejaba de surtir efecto tras un cambio de
    // operador). Los parciales viejos que venían completos siguen funcionando.
    this.tenant = normalizeMemoryTenantConfig({ ...this.tenant, ...tenant })
    this.tools.setTenantContext(this.tenant)
    this.stylo.setTenantContext(this.tenant)
  }

  tenantContext(): MemoryTenantConfig {
    return { ...this.tenant }
  }

  async close(): Promise<void> {
    await this.correctionQueue
    if (this.db.open) this.db.close()
    if (this.correctionFailure) throw this.correctionFailure
  }

  factoryReset(): FactoryResetReport {
    if (this.tenant.active_operator !== 'owner') {
      throw new Error(`factory reset is owner-only; active operator is ${this.tenant.active_operator}`)
    }
    return factoryResetMemory(this.db)
  }

  status(): MemoryEngineStatus {
    const count = (sql: string): number =>
      Number((this.db.prepare(sql).get() as { total: number }).total)
    const scopeCounts = this.db
      .prepare(`SELECT scope, COUNT(*) AS total FROM task_context GROUP BY scope`)
      .all() as Array<{ scope: string; total: number }>
    return {
      dbPath: this.dbPath,
      modelId: this.embedder.modelId,
      dimensions: this.embedder.dimensions,
      onnx: this.embedder.modelId !== 'feature-hashing-v1',
      episodicActive: count("SELECT COUNT(*) AS total FROM episodic_memory WHERE status = 'active'"),
      profileFacts: count('SELECT COUNT(*) AS total FROM user_core_profile'),
      forensicArtifacts: count('SELECT COUNT(*) AS total FROM cold_forensic_store'),
      taskEntries: count("SELECT COUNT(*) AS total FROM task_context WHERE expires_at IS NULL OR expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')"),
      taskByMode: Object.fromEntries(scopeCounts.map((row) => [row.scope, row.total])),
    }
  }

  kernel(): string {
    try {
      return loadIdentityKernel(resolveIdentityPath())
    } catch {
      return ''
    }
  }

  /**
   * Perfil con degradacion a relevancia (revision experta punto 5): set
   * pequeno (<50) = inyeccion directa por recencia; set grande = retrieval
   * hibrido top-N por query para no comer miles de tokens basales.
   */
  facts(limit = 24, query?: string): MemoryFact[] {
    const total = Number(
      (this.db.prepare('SELECT COUNT(*) AS total FROM user_core_profile').get() as { total: number }).total,
    )
    if (query && total > 50) {
      return this.factsRelevant(query, limit)
    }
    const rows = this.db
      .prepare('SELECT category, key_name, fact_value, confidence FROM user_core_profile ORDER BY updated_at DESC, rowid DESC LIMIT ?')
      .all(limit) as ProfileFactRow[]
    return rows.map((row) => ({
      category: row.category,
      keyName: row.key_name,
      factValue: row.fact_value,
      confidence: row.confidence,
    }))
  }

  /** Retrieval de perfil por relevancia: BM25 sobre key+valor + recencia. */
  factsRelevant(query: string, limit = 8): MemoryFact[] {
    const terms = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 2)
    if (terms.length === 0) return this.facts(limit)
    const like = terms.slice(0, 6).map(() => `(LOWER(key_name) LIKE ? OR LOWER(fact_value) LIKE ? OR LOWER(category) LIKE ?)`).join(' OR ')
    const params: unknown[] = []
    for (const term of terms.slice(0, 6)) params.push(`%${term}%`, `%${term}%`, `%${term}%`)
    const rows = this.db
      .prepare(`SELECT category, key_name, fact_value, confidence FROM user_core_profile WHERE ${like} ORDER BY updated_at DESC, rowid DESC LIMIT ?`)
      .all(...params, limit) as ProfileFactRow[]
    if (rows.length === 0) return this.facts(Math.min(8, limit))
    return rows.map((row) => ({
      category: row.category,
      keyName: row.key_name,
      factValue: row.fact_value,
      confidence: row.confidence,
    }))
  }

  async search(
    query: string,
    limit = 5,
    options: {
      interlocutorName?: string | null
      minVectorRelevance?: number
      minRelevanceFloor?: number
      adaptive?: boolean
    } = {},
  ): Promise<ScoredMemory[]> {
    return this.retriever.search(query, {
      limit,
      activeOperator: this.tenant.active_operator,
      interlocutorName: options.interlocutorName ?? null,
      minVectorRelevance: options.minVectorRelevance,
      minRelevanceFloor: options.minRelevanceFloor,
      adaptive: options.adaptive,
    })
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
    // Gate dual-tenant: un operador no ve los compromisos del dueño — solo
    // los suyos (mismo patrón que privacyAccess en retrieval).
    const commitmentSql = this.tenant.active_operator === 'owner'
      ? `SELECT id, timestamp, summary FROM episodic_memory
         WHERE category = 'commitment' AND status = 'active'
           AND ((subject_type = 'CREATOR') OR (subject_type = 'OPERATOR' AND operator_id = 'owner'))
         ORDER BY timestamp DESC LIMIT 5`
      : `SELECT id, timestamp, summary FROM episodic_memory
         WHERE category = 'commitment' AND status = 'active'
           AND subject_type = 'OPERATOR' AND operator_id = ?
         ORDER BY timestamp DESC LIMIT 5`
    const commitmentParams = this.tenant.active_operator === 'owner' ? [] : [this.tenant.active_operator]
    const commitments = this.db
      .prepare(commitmentSql)
      .all(...commitmentParams) as CommitmentRow[]
    return {
      kernel: this.kernel(),
      facts: this.tenant.active_operator === 'owner' ? this.facts(12) : [],
      commitments,
    }
  }

  async context(query: string, limit = 5, taskScope?: string, projectId?: string | null, interlocutorName?: string | null): Promise<MemoryContext> {
    const effectiveInterlocutorName = interlocutorName ?? (this.tenant.active_operator === 'owner' ? null : this.tenant.active_operator)
    const memories = await this.search(query, limit, { interlocutorName: effectiveInterlocutorName })
    const task = this.taskContext(taskScope, projectId ?? null)
    // Fase A2: voz vigente + registro por dominio + interlocutor + aspiraciones.
    // Todo falla suave a vacio: la identidad del kernel nunca se rompe.
    let voice = ''
    let register = ''
    let interlocutor: Interlocutor | null = null
    let aspirations: Aspiration[] = []
    try {
      voice = this.stylo.dynamicFewShot()
    } catch {
      voice = ''
    }
    try {
      // Read the directive independently of query-selected profile facts. Chit-chat
      // must not undo an explicit preference; a new correction can replace it.
      const saved = this.db.prepare("SELECT fact_value FROM user_core_profile WHERE key_name = 'style_correction'").get() as { fact_value: string } | undefined
      const correction = detectStyleCorrection(query)
      const directive = correction?.action === 'directive' ? correction.factValue : saved?.fact_value
      const preferred = directive && !/^evitar\s/i.test(directive) ? detectRegisterDomain(directive) : 'neutral'
      const domain = preferred === 'neutral' ? detectRegisterDomain(query) : preferred
      register = registerDirective(domain)
    } catch {
      register = ''
    }
    try {
      // Check 2 auditoría final: desconocido = stranger 0.0 -> formal-brief.
      // Nunca null blando: el default es estricto por construcción.
      if (effectiveInterlocutorName) {
        interlocutor = this.social.get(effectiveInterlocutorName)
        // La directriz legible se resuelve aquí para que el prompt la cite.
        if (interlocutor) {
          interlocutor = { ...interlocutor, interactionPolicy: `${policyFor(interlocutor.relationType, interlocutor.trustScore)}: ${directiveFor(interlocutor.relationType, interlocutor.trustScore)}` }
        } else {
          interlocutor = {
            id: 'unknown', name: effectiveInterlocutorName, contextTag: null, relationType: 'stranger', trustScore: 0.0,
            interactionPolicy: `formal-brief: ${directiveFor('stranger', 0.0)}`,
            frictionHistory: [], notes: null,
          }
        }
      }
    } catch {
      interlocutor = null
    }
    try {
      aspirations = this.aspirations.resonant(query, 2)
    } catch {
      aspirations = []
    }
    return { kernel: this.kernel(), facts: this.facts(24, query), memories, task, voice, styleConstraints: styleConstraintBlock(this.db), register, interlocutor, aspirations }
  }

  /** L1: estado vivo de la tarea. SIN scope: TODAS las tareas vigentes del
   *  operador activo (listado completo del workbench, revisión R4). */
  taskContext(scope?: string, projectId?: string | null, operatorId?: string): TaskContextItem[] {
    try {
      return this.tools.getTaskContext({
        scope,
        projectId: projectId ?? null,
        operatorId: operatorId ?? this.tenant.active_operator,
      })
    } catch {
      return []
    }
  }

  setTaskContext(raw: unknown): TaskContextItem {
    return this.tools.setTaskContext(raw)
  }

  clearTaskContext(raw: unknown): { deleted: number; operatorId: string } {
    return this.tools.clearTaskContext(raw)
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
      const results = await this.retriever.search(query, {
        limit,
        activeOperator: this.tenant.active_operator,
      })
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
        privacy_tier: memory.privacy_tier,
        is_immutable: memory.is_immutable,
        subject_type: memory.subject_type,
        operator_id: memory.operator_id,
      }))
    }
    const rows = this.db
      .prepare(
        `SELECT id, timestamp, scope, project_id, session_id, author, category, summary, rationale, status,
                privacy_tier, is_immutable, subject_type, operator_id
         FROM episodic_memory
         WHERE (subject_type = 'CREATOR' AND privacy_tier IN ('PUBLIC_LEGACY', 'FAMILY_ONLY', 'CONFIDENTIAL_VAULT')
                AND ? = 'owner')
            OR (subject_type = 'OPERATOR' AND operator_id = ?)
            OR (subject_type = 'CREATOR' AND privacy_tier = 'PUBLIC_LEGACY' AND ? <> 'owner')
         ORDER BY timestamp DESC LIMIT ?`,
      )
      .all(this.tenant.active_operator, this.tenant.active_operator, this.tenant.active_operator, limit) as Array<Record<string, unknown>>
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
      privacy_tier: (row['privacy_tier'] as string | undefined) ?? undefined,
      is_immutable: (row['is_immutable'] as number | undefined) ?? undefined,
      subject_type: (row['subject_type'] as string | undefined) ?? undefined,
      operator_id: (row['operator_id'] as string | undefined) ?? undefined,
    }))
  }

  /** Listado COMPLETO del ledger de aspiraciones — SOLO owner (revisión R6):
   *  active, evolving y achieved, ordenadas por updated_at DESC. */
  listAspirations(limit = 50): Array<{ id: string; category: string; statement: string; status: string; notes: string | null }> {
    if (this.tenant.active_operator !== 'owner') {
      throw new Error(`aspirations ledger is owner-only for operator ${this.tenant.active_operator}`)
    }
    return this.aspirations.list(limit)
  }

  listProfile(limit = 100): ProfileListItem[] {
    // El perfil core es del dueño: un operador secundario no lo lee.
    if (this.tenant.active_operator !== 'owner') return []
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

  searchForensicSync(raw: unknown): ForensicSearchResult {
    return this.tools.searchForensicStore(raw)
  }

  async searchForensic(raw: unknown): Promise<ForensicSearchResult> {
    const result = this.tools.searchForensicStore(raw)
    // Alerta Kiva (revision experta caso 56): corrupcion forense no es un
    // aviso generico. Se registra y se ofrece reconstruccion desde L2.
    const corrupted = result.results.filter((hit) => hit.integrity !== 'verified')
    if (corrupted.length > 0) {
      try {
        this.logForensic({
          eventType: 'raw_log',
          scope: 'workspace',
          sessionId: 'integrity-monitor',
          payload: `[integrity-alert] ${corrupted.length} artefacto(s) con integridad fallida: ${corrupted.map((hit) => `${hit.id} (${hit.integrity})`).join(', ')}. Reconstruir desde L2 con search_episodic_memory.`,
        })
      } catch {
        // el monitor nunca rompe la busqueda
      }
    }
    return result
  }

  private assertTenantMayMutateMemory(id: string): void {
    if (this.tenant.active_operator === 'owner') return
    const row = this.db.prepare(
      'SELECT subject_type, is_immutable, operator_id FROM episodic_memory WHERE id = ?',
    ).get(id) as { subject_type: string; is_immutable: number; operator_id: string } | undefined
    if (!row) return

    if (row.is_immutable === 1 || row.subject_type === 'CREATOR') {
      throw new Error(`creator memory ${id} is immutable for secondary operator ${this.tenant.active_operator}`)
    }
    // aislamiento entre operadores: bob no puede invalidar/borrar memorias de alice
    if (row.subject_type === 'OPERATOR' && row.operator_id !== this.tenant.active_operator) {
      throw new Error(`operator ${this.tenant.active_operator} cannot mutate memory belonging to ${row.operator_id}`)
    }
  }

  /** Manual invalidation: the ledger is append-only, nothing is deleted. */
  invalidateEpisodic(id: string): { invalidated: boolean } {
    this.assertTenantMayMutateMemory(id)
    const result = this.db
      .prepare(`UPDATE episodic_memory SET status = 'deprecated' WHERE id = ? AND status = 'active'`)
      .run(id)
    return { invalidated: result.changes > 0 }
  }

  /**
   * Derecho al olvido (revision experta 2026-09-13, GDPR Art. 17): tombstone
   * criptografico + borrado logico en cascada. NO es DELETE fisico silencioso:
   * revoca el vector, purga el FTS, y deja registro de purga auditable.
   * L3 forense requiere purgeForensic explicito (zero-fill opt-in).
   */
  eraseEpisodic(id: string, reason = 'user-request'): { erased: boolean } {
    const existing = this.db
      .prepare('SELECT id, status, subject_type, is_immutable FROM episodic_memory WHERE id = ?')
      .get(id) as { id: string; status: string; subject_type: string; is_immutable: number } | undefined
    if (!existing) return { erased: false }
    this.assertTenantMayMutateMemory(id)
    const erase = this.db.transaction(() => {
      // 1. Revocar vector: sin embedding no hay recall semantico.
      const map = this.db
        .prepare('SELECT vec_rowid FROM vec_episodic_map WHERE memory_id = ?')
        .get(id) as { vec_rowid: number } | undefined
      if (map) {
        this.db.prepare('DELETE FROM vec_episodic WHERE rowid = ?').run(map.vec_rowid)
        this.db.prepare('DELETE FROM vec_episodic_map WHERE memory_id = ?').run(id)
      }
      // 2. Purga FTS: sin indice lexico no hay recall por keyword.
      // External-content FTS5: el DELETE se propaga via trigger AU/AD solo
      // ante UPDATE/DELETE en la tabla base. Como el tombstone es UPDATE de
      // summary, el trigger trg_episodic_au ya reindexa (delete+insert del
      // texto purgado). No se toca episodic_fts a mano: el INSERT 'delete'
      // manual con columnas incorrectas corrompe el indice
      // (SQLITE_CORRUPT_VTAB verificado en tests). El trigger hace el trabajo.
      // 3. Tombstone: el texto se reemplaza, el evento de purga queda.
      this.db.prepare(`UPDATE episodic_memory SET summary = '[purged]', rationale = NULL, status = 'deprecated', invalidated_by = NULL WHERE id = ?`).run(id)
      // 4. Auditoria etica: quien, cuando, por que. Append-only.
      this.logForensic({
        eventType: 'raw_log',
        scope: 'personal',
        sessionId: 'privacy-ledger',
        payload: `[privacy-purge] episodic ${id} reason=${reason}`,
      })
    })
    erase()
    return { erased: true }
  }

  /**
   * Purga forense explicita (opt-in): zero-fill del payload + purga FTS.
   * Rompe el SHA original a proposito: el artefacto queda marcado como
   * purgado y el ledger conserva el evento. Solo via comando explicito.
   */
  purgeForensic(id: string, reason = 'user-request'): { purged: boolean } {
    if (this.tenant.active_operator !== 'owner') {
      throw new Error(`forensic creator ledger is immutable for secondary operator ${this.tenant.active_operator}`)
    }
    const purge = this.db.transaction(() => {
      const existing = this.db
        .prepare('SELECT scope, file_path, sha256_hash, compressed, CAST(raw_payload AS BLOB) AS raw_payload, metadata_json FROM cold_forensic_store WHERE id = ?')
        .get(id) as {
        scope: MemoryScope
        file_path: string | null
        sha256_hash: string
        compressed: number
        raw_payload: Buffer
        metadata_json: string | null
      } | undefined
      if (!existing) return { purged: false }
      const map = this.db.prepare('SELECT fts_rowid FROM forensic_fts_map WHERE artifact_id = ?').get(id) as { fts_rowid: number } | undefined
      const tombstoneHash = createHash('sha256').update('').digest('hex')
      if (!map && existing.compressed === 0 && existing.raw_payload.length === 0 &&
          existing.sha256_hash === tombstoneHash && existing.file_path === null && existing.metadata_json === null) {
        return { purged: false }
      }
      if (map) {
        let payload: Buffer
        try {
          payload = existing.compressed === 1 ? brotliDecompressSync(existing.raw_payload) : existing.raw_payload
        } catch {
          throw new Error(`Cannot purge forensic ${id}: corrupt_payload; contentless FTS requires the original indexed text. Restore a verified payload before retrying; no changes made.`)
        }
        if (createHash('sha256').update(payload).digest('hex') !== existing.sha256_hash) {
          throw new Error(`Cannot purge forensic ${id}: hash_mismatch; contentless FTS requires the original indexed text. Restore a verified payload before retrying; no changes made.`)
        }
        // Contentless FTS delete must replay the original columns, including
        // the historical UTF-8 BYTE cutoff, not a character-based slice.
        this.db.prepare(`INSERT INTO forensic_fts(forensic_fts, rowid, id, file_path, payload_text) VALUES ('delete', ?, ?, ?, ?)`)
          .run(map.fts_rowid, id, existing.file_path ?? '', payload.toString('utf8', 0, FTS_INDEX_TEXT_LIMIT))
        this.db.prepare('DELETE FROM forensic_fts_map WHERE artifact_id = ?').run(id)
      }
      // The empty blob and its hash are verifiable independently of the audit.
      this.db.prepare(`UPDATE cold_forensic_store SET raw_payload = zeroblob(0), compressed = 0, sha256_hash = ?, file_path = NULL, metadata_json = NULL WHERE id = ?`)
        .run(tombstoneHash, id)
      this.logForensic({
        eventType: 'raw_log',
        scope: existing.scope,
        sessionId: 'privacy-ledger',
        payload: JSON.stringify({
          action: 'purge_forensic',
          artifactId: id,
          reason,
          previousSha256: existing.sha256_hash,
          tombstoneSha256: tombstoneHash,
        }),
      })
      return { purged: true }
    })
    return purge()
  }

  deleteProfile(keyName: string): { deleted: boolean } {
    if (this.tenant.active_operator !== 'owner') {
      throw new Error(`creator profile is immutable for secondary operator ${this.tenant.active_operator}`)
    }
    const result = this.db.prepare('DELETE FROM user_core_profile WHERE key_name = ?').run(keyName)
    return { deleted: result.changes > 0 }
  }

  async consolidate(prompt: string, reply: string): Promise<{ logged: boolean; memory?: LoggedMemory }> {
    // Auto-capture renderer path: reply con codigo/diff verificable queda en
    // L3 sin que el usuario pida nada (umbral + estructura + dedup por hash).
    // Va ANTES del gate heuristico: el snapshot forense no depende de que el
    // turno califique como memoria episodica.
    try {
      const { shouldAutoCapture, extractCitable } = await import('./tools')
      if (shouldAutoCapture(reply)) {
        this.tools.logForensicArtifact({
          eventType: 'code_snapshot',
          scope: 'workspace',
          sessionId: 'chat',
          payload: extractCitable(reply),
        })
      }
    } catch {
      // auto-capture never breaks consolidation
    }
    const correction = detectStyleCorrection(prompt)
    if (correction) {
      await this.applyStyleCorrection(correction)
    } else {
      this.stylo.observe(prompt)
    }
    const candidate = heuristicConsolidationCandidate(prompt, reply)
    if (!candidate) return { logged: false }
    const memory = await this.tools.logEpisodicMemory({
      scope: 'personal',
      author: 'agent',
      category: candidate.category,
      summary: candidate.summary,
      rationale: candidate.rationale,
      // Dedup semántico de la consolidación: un episodio activo de la misma
      // categoría con similitud coseno >0.85 se marca superseded dentro de la
      // misma transacción (los guards de tenant viven en tools.logEpisodicMemory).
      semanticSupersede: true,
    })
    return { logged: true, memory }
  }

  // -------------------------------------------------------------------------
  // Fase A2: corrección explícita, grafo social, aspiraciones, estilometría.
  // -------------------------------------------------------------------------

  observeStyle(text: string, atIso?: string): void {
    this.stylo.observe(text, atIso)
  }

  voiceBlock(atIso?: string): string {
    try {
      return this.stylo.dynamicFewShot(atIso)
    } catch {
      return ''
    }
  }

  upsertInterlocutor(raw: unknown): Interlocutor {
    // Solo una sesión de OWNER autorizada puede crear/modificar relaciones y
    // niveles de confianza del grafo: sin este gate, un operador secundario
    // se concede trust familiar a sí mismo y escala su acceso (reproducido).
    if (this.tenant.active_operator !== 'owner') {
      throw new Error(`operator ${this.tenant.active_operator} cannot modify the interlocutor trust graph`)
    }
    const saved = this.social.upsert(raw)
    // La policy deriva de relacion+confianza, no de lo que mande el caller.
    const policy = policyFor(saved.relationType, saved.trustScore)
    if (saved.interactionPolicy !== policy) {
      return this.social.upsert({
        name: saved.name,
        contextTag: saved.contextTag,
        relationType: saved.relationType,
        trustScore: saved.trustScore,
        interactionPolicy: policy,
        notes: saved.notes,
      })
    }
    return saved
  }

  getInterlocutor(name: string): Interlocutor | null {
    try {
      return this.social.get(name)
    } catch {
      return null
    }
  }

  getInterlocutorCandidates(name: string, limit = 50): Interlocutor[] {
    try {
      return this.social.getCandidates(name, limit)
    } catch {
      return []
    }
  }

  listInterlocutors(limit = 50): Interlocutor[] {
    try {
      return this.social.list(limit)
    } catch {
      return []
    }
  }

  addAspiration(raw: unknown): Aspiration {
    return this.aspirations.add(raw)
  }

  resonantAspirations(query: string, limit = 3): Aspiration[] {
    try {
      return this.aspirations.resonant(query, limit)
    } catch {
      return []
    }
  }

  /**
   * Aplica una corrección explícita de estilo con prioridad máxima:
   * la preferencia anterior del mismo key se supera con enlace causal
   * (supersedes episódico) y la nueva entra con confidence 1.0.
   * Ver `detectStyleCorrection`.
   */
  applyStyleCorrection(correction: StyleCorrection): Promise<void> {
    if (this.tenant.active_operator !== 'owner') {
      return Promise.reject(new Error(`creator style is immutable for secondary operator ${this.tenant.active_operator}`))
    }
    // Profile changes take effect synchronously, before any embedding work.
    this.db.transaction(() => {
      const previous = this.db.prepare("SELECT fact_value FROM user_core_profile WHERE key_name = 'style_correction'").get() as { fact_value: string } | undefined
      const legacyTerm = previous && /^evitar\s+(.+)$/i.exec(previous.fact_value)?.[1]
      if (legacyTerm && correction.action !== 'allow') {
        const term = normalizeStyleTerm(legacyTerm)
        this.tools.updateUserPreference({ category: 'style', keyName: `style_ban:${term}`, factValue: `evitar ${term}`, confidence: 1, source: 'explicit' })
      }
      if (correction.action === 'allow') {
        this.deleteProfile(correction.keyName)
        const legacy = this.db.prepare("SELECT fact_value FROM user_core_profile WHERE key_name = 'style_correction'").get() as { fact_value: string } | undefined
        if (legacy && normalizeStyleTerm(legacy.fact_value) === `evitar ${correction.term}`) this.deleteProfile('style_correction')
      } else {
        this.tools.updateUserPreference({
          category: 'style', keyName: correction.keyName, factValue: correction.factValue,
          confidence: 1.0, source: 'explicit',
        })
      }
    })()
    // Serialize causal writes so adjacent corrections cannot supersede the same
    // stale node while embeddings are still being computed.
    const pending = this.correctionQueue.then(async () => {
      const prefix = `[correction] ${correction.keyName}: `
      const prior = this.db.prepare(`SELECT id FROM episodic_memory WHERE category = 'preference' AND status = 'active' AND substr(summary, 1, length(?)) = ? ORDER BY timestamp DESC, rowid DESC LIMIT 1`).get(prefix, prefix) as { id: string } | undefined
      await this.tools.logEpisodicMemory({
        scope: 'personal', author: 'user', category: 'preference',
        summary: `${prefix}${correction.factValue}`,
        rationale: `Explicit user correction (override HIGH). Source: ${correction.supersedesSummary}`,
        supersedesId: prior?.id,
      })
    })
    this.correctionQueue = pending.catch((error: unknown) => {
      this.correctionFailure = error
      console.error('[memory] Style profile saved, but causal audit failed:', error)
    })
    return pending
  }
}

let singleton: Promise<MemoryService> | null = null

export function getMemoryService(): Promise<MemoryService> {
  if (!singleton) {
    // Un arranque fallido no queda pegado para siempre: el siguiente caller
    // reintenta. Solo el primer error se propaga a quien lo originó.
    const pending = MemoryService.create()
    const wrapped = pending.catch((error: unknown) => {
      if (singleton === wrapped) singleton = null
      throw error
    })
    singleton = wrapped
  }
  return singleton
}

export function resetMemoryService(): void {
  singleton = null
}
