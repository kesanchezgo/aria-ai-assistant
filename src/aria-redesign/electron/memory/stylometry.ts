import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { SqliteDb } from './db'
import { detectStyleCorrection, readBannedStyleTerms } from './styleRules'
import { DEFAULT_MEMORY_TENANT_CONFIG, normalizeMemoryTenantConfig } from './tenant'
import type { MemoryTenantConfig } from './tenant'

/**
 * Fase A2 — motor de estilometría adaptativa con decaimiento temporal.
 *
 * Cada turno del USUARIO se mide (muletillas, longitud, preguntas, código) y
 * se agrega por ventana semanal en `stylometry_ledger`. El peso vigente de
 * cada rasgo decae exponencialmente con half-life configurable (default 30
 * días): lo que dejas de usar pierde peso, lo nuevo escala. El generador de
 * `dynamic_few_shot` elige 2-3 ejemplos coherentes con los rasgos vigentes y
 * el bloque se inyecta en el system prompt junto al kernel inmutable.
 *
 * Referencias: Yang 2026 (SCOPUS_ID:105047685812, persona pragmática), Ding
 * 2026 (SCOPUS_ID:105048481746, persona emocional), Liu 2026
 * (SCOPUS_ID:105039967900, kernel evidenciado vs personas sintéticas).
 */

export const STYLO_HALF_LIFE_DAYS = 30

/**
 * Umbral de corte (check 1 auditoría final): un rasgo bajo este peso vigente
 * muere del few-shot aunque no haya reemplazo. Sin floor, una muletilla en
 * 2.5 sobreviviría indefinidamente en periodos de poco uso por simple
 * ORDER BY DESC LIMIT 3. Calibración: 3.0 ≈ 3 usos recientes o ~12 usos con
 * un half-life de antigüedad.
 */
export const STYLO_MIN_WEIGHT = 3.0

/** Muletillas del kernel KIVA v2 auditado (identity-kernel.es.md, sección Voz). */
export const FILLER_MARKERS = [
  'fue ps',
  'ya fue',
  'al toque',
  'rayos',
  'enserio',
  ':c',
  'xd',
  'qué maleado',
  'que maleado',
  'wow',
  'interesante',
  'a ver',
  'dime',
] as const

export interface StyloFeatures {
  fillerHits: Record<string, number>
  turnChars: number
  isQuestion: boolean
  hasCode: boolean
}

export function extractStyloFeatures(text: string): StyloFeatures {
  const lower = text.toLowerCase()
  const fillerHits: Record<string, number> = {}
  for (const marker of FILLER_MARKERS) {
    const count = lower.split(marker).length - 1
    if (count > 0) fillerHits[marker] = count
  }
  return {
    fillerHits,
    turnChars: text.length,
    isQuestion: /\?\s*$/.test(text.trim()) || /^(qué|que|cuál|cual|cómo|como|por qué|porque|cuándo|cuando|dónde|donde)\b/.test(lower.trim()),
    hasCode: /```[\s\S]*?```/.test(text) || /(function\s+\w+|const\s+\w+\s*=|SELECT\s+\w+\s+FROM|Error\s*:)/i.test(text),
  }
}

/** Peso vigente con decaimiento exponencial half-life. */
export function decayWeight(count: number, ageDays: number, halfLifeDays = STYLO_HALF_LIFE_DAYS): number {
  if (count <= 0) return 0
  return count * Math.pow(2, -ageDays / halfLifeDays)
}

export interface StyloVector {
  fillers: Record<string, number>
  avgTurnChars: number
  questionRatio: number
  codeRatio: number
  windows: number
}

interface StyloRow {
  window_end: string
  turns: number
  filler_hits: string
  avg_turn_chars: number
  question_ratio: number
  code_ratio: number
}

const daysBetween = (fromIso: string, toIso: string): number =>
  Math.max(0, (Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000)

export class StylometryEngine {
  private readonly db: SqliteDb
  private tenant: MemoryTenantConfig

  constructor(db: SqliteDb, tenant: Partial<MemoryTenantConfig> = DEFAULT_MEMORY_TENANT_CONFIG) {
    this.db = db
    this.tenant = normalizeMemoryTenantConfig(tenant)
  }

  setTenantContext(tenant: Partial<MemoryTenantConfig>): void {
    this.tenant = normalizeMemoryTenantConfig(tenant)
  }

  /** Registra un turno del usuario en la ventana semanal vigente. */
  observe(text: string, atIso?: string): void {
    if (this.tenant.freeze_owner_stylometry || this.tenant.active_operator !== 'owner') return
    if (!text.trim() || detectStyleCorrection(text)) return
    const now = atIso ?? new Date().toISOString()
    const weekStart = new Date(Date.parse(now))
    weekStart.setUTCDate(weekStart.getUTCDate() - weekStart.getUTCDay())
    weekStart.setUTCHours(0, 0, 0, 0)
    const startIso = weekStart.toISOString()
    const feat = extractStyloFeatures(text)
    const banned = readBannedStyleTerms(this.db)
    for (const marker of Object.keys(feat.fillerHits)) {
      if (banned.some((term) => marker.includes(term))) delete feat.fillerHits[marker]
    }
    const existing = this.db
      .prepare('SELECT id, turns, filler_hits, avg_turn_chars, question_ratio, code_ratio FROM stylometry_ledger WHERE window_start = ?')
      .get(startIso) as
      | { id: string; turns: number; filler_hits: string; avg_turn_chars: number; question_ratio: number; code_ratio: number }
      | undefined
    if (!existing) {
      this.db
        .prepare(
          `INSERT INTO stylometry_ledger (id, window_start, window_end, turns, filler_hits, avg_turn_chars, question_ratio, code_ratio)
           VALUES (?, ?, ?, 1, ?, ?, ?, ?)`,
        )
        .run(
          randomUUID(), startIso, now, JSON.stringify(feat.fillerHits),
          feat.turnChars, feat.isQuestion ? 1 : 0, feat.hasCode ? 1 : 0,
        )
      return
    }
    const merged: Record<string, number> = JSON.parse(existing.filler_hits) as Record<string, number>
    for (const [marker, count] of Object.entries(feat.fillerHits)) merged[marker] = (merged[marker] ?? 0) + count
    const turns = existing.turns + 1
    this.db
      .prepare(
        `UPDATE stylometry_ledger SET window_end = ?, turns = ?,
         filler_hits = ?,
         avg_turn_chars = (avg_turn_chars * ? + ?) / ?,
         question_ratio = (question_ratio * ? + ?) / ?,
         code_ratio = (code_ratio * ? + ?) / ? WHERE id = ?`,
      )
      .run(
        now, turns, JSON.stringify(merged),
        existing.turns, feat.turnChars, turns,
        existing.turns, feat.isQuestion ? 1 : 0, turns,
        existing.turns, feat.hasCode ? 1 : 0, turns,
        existing.id,
      )
  }

  /** Vector de estilo vigente con decaimiento por ventana. */
  activeVector(atIso?: string, halfLifeDays = STYLO_HALF_LIFE_DAYS): StyloVector {
    const now = atIso ?? new Date().toISOString()
    const rows = this.db
      .prepare('SELECT window_end, turns, filler_hits, avg_turn_chars, question_ratio, code_ratio FROM stylometry_ledger ORDER BY window_end DESC LIMIT 26')
      .all() as StyloRow[]
    const fillers: Record<string, number> = {}
    let charsAcc = 0
    let qAcc = 0
    let cAcc = 0
    let wAcc = 0
    for (const row of rows) {
      const age = daysBetween(row.window_end, now)
      const weight = Math.pow(2, -age / halfLifeDays)
      if (weight < 0.01) continue
      wAcc += weight * row.turns
      charsAcc += row.avg_turn_chars * row.turns * weight
      qAcc += row.question_ratio * row.turns * weight
      cAcc += row.code_ratio * row.turns * weight
      const hits = JSON.parse(row.filler_hits) as Record<string, number>
      for (const [marker, count] of Object.entries(hits)) {
        fillers[marker] = (fillers[marker] ?? 0) + decayWeight(count, age, halfLifeDays)
      }
    }
    const banned = readBannedStyleTerms(this.db)
    for (const marker of Object.keys(fillers)) {
      if (banned.some((term) => marker.includes(term))) fillers[marker] = 0
    }
    const turns = Math.max(1, wAcc)
    return {
      fillers,
      avgTurnChars: charsAcc / turns,
      questionRatio: qAcc / turns,
      codeRatio: cAcc / turns,
      windows: rows.length,
    }
  }

  /**
   * Bloque few-shot dinámico: 2-3 ejemplos coherentes con los rasgos
   * vigentes. Sin historial suficiente, devuelve el bloque estático del
   * kernel (sin inventar voz).
   */
  dynamicFewShot(atIso?: string): string {
    const vector = this.activeVector(atIso)
    if (vector.windows === 0) return ''
    // Floor: bajo STYLO_MIN_WEIGHT el rasgo muere aunque lidere el ranking.
    const top = Object.entries(vector.fillers)
      .filter(([, weight]) => weight >= STYLO_MIN_WEIGHT)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
    const lines: string[] = []
    if (top.length > 0) {
      const markers = top.map(([marker]) => `"${marker}"`).join(', ')
      lines.push(`- Muletillas vigentes (half-life 30d): ${markers}. Úsalas con moderación, nunca forzadas.`)
    }
    if (vector.avgTurnChars > 0) {
      const pace = vector.avgTurnChars < 120 ? 'frases cortas y directas' : vector.avgTurnChars < 300 ? 'ritmo medio, 1-3 frases' : 'desarrollo pausado con detalle'
      lines.push(`- Cadencia vigente: ${pace} (media ${Math.round(vector.avgTurnChars)} chars/turno).`)
    }
    if (vector.questionRatio > 0.4) lines.push('- Rasgo vigente: interlocutor pregunton; responde y devuelve una pregunta precisa.')
    if (vector.codeRatio > 0.3) lines.push('- Rasgo vigente: contexto técnico denso; rigor en inglés de industria, sin rodeos.')
    if (lines.length === 0) return ''
    return `# Dynamic voice (estilometría vigente)\n${lines.join('\n')}`
  }
}

export const LogInterlocutorSchema = z.object({
  name: z.string().min(1).max(120),
  contextTag: z.string().max(120).nullish(),
  relationType: z.enum(['family', 'friend', 'colleague', 'stranger', 'other']).default('stranger'),
  trustScore: z.number().min(0).max(1).default(0.3),
  interactionPolicy: z.string().min(1).max(120).default('formal-brief'),
  friction: z.string().max(500).nullish(),
  notes: z.string().max(2000).nullish(),
})

export const LogAspirationSchema = z.object({
  category: z.enum(['existential', 'career', 'curiosity', 'creative']).default('curiosity'),
  statement: z.string().min(1).max(1000),
  status: z.enum(['active', 'evolving', 'achieved']).default('active'),
  notes: z.string().max(2000).nullish(),
})

export const FRICTION_PENALTY = 0.1

export interface Interlocutor {
  id: string
  name: string
  contextTag: string | null
  relationType: string
  trustScore: number
  interactionPolicy: string
  frictionHistory: string[]
  notes: string | null
}

export interface Aspiration {
  id: string
  category: string
  statement: string
  status: string
  notes: string | null
}

export function policyFor(relationType: string, trustScore: number): string {
  if (relationType === 'family' || (relationType === 'friend' && trustScore >= 0.7)) {
    return 'warm-direct'
  }
  if (relationType === 'colleague' || relationType === 'friend') {
    return 'reserved-technical'
  }
  return 'formal-brief'
}

export const INTERACTION_DIRECTIVES: Record<string, string> = {
  'warm-direct': 'cálido, humor espontáneo, ayuda total, voz arequipeña plena',
  'reserved-technical': 'amable pero reservado, hechos y arquitectura, sin excesos',
  'formal-brief': 'educado, formal, breve; si invade terreno, preguntas precisas, frío y exacto',
}

/** Directriz legible de tono según interlocutor (filtro social del kernel, operativo). */
export function directiveFor(relationType: string, trustScore: number): string {
  return INTERACTION_DIRECTIVES[policyFor(relationType, trustScore)] ?? INTERACTION_DIRECTIVES['formal-brief']
}

interface InterlocutorRow {
  id: string
  name: string
  context_tag: string | null
  relation_type: string
  trust_score: number
  interaction_policy: string
  friction_history: string
  notes: string | null
}

function frictionHistory(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function toInterlocutor(row: InterlocutorRow): Interlocutor {
  return {
    id: row.id,
    name: row.name,
    contextTag: row.context_tag,
    relationType: row.relation_type,
    trustScore: row.trust_score,
    interactionPolicy: row.interaction_policy,
    frictionHistory: frictionHistory(row.friction_history),
    notes: row.notes,
  }
}

const INTERLOCUTOR_COLUMNS = 'id, name, context_tag, relation_type, trust_score, interaction_policy, friction_history, notes'

export class SocialGraph {
  private readonly db: SqliteDb
  constructor(db: SqliteDb) { this.db = db }

  upsert(raw: unknown): Interlocutor {
    const input = LogInterlocutorSchema.parse(raw)
    const rawRecord = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : null
    const hasExplicitContextTag = input.contextTag !== undefined && input.contextTag !== null
    const hasExplicitRelation = rawRecord !== null && Object.prototype.hasOwnProperty.call(rawRecord, 'relationType')
    const hasFriction = input.friction !== undefined && input.friction !== null
    const contextTag = input.contextTag ?? null

    return this.db.transaction(() => {
      const existingRows = this.db.prepare(
        hasExplicitContextTag
          ? `SELECT ${INTERLOCUTOR_COLUMNS} FROM interlocutor_graph WHERE name = ? AND context_tag = ?`
          : `SELECT ${INTERLOCUTOR_COLUMNS} FROM interlocutor_graph WHERE name = ? AND context_tag IS NULL`,
      ).all(...(hasExplicitContextTag ? [input.name, input.contextTag] : [input.name])) as InterlocutorRow[]
      if (existingRows.length > 1) {
        throw new Error(`Ambiguous interlocutor identity for ${input.name}; contextTag must identify one row`)
      }

      const existing = existingRows[0]
      const id = existing?.id ?? randomUUID()
      const relationType = hasFriction && existing && !hasExplicitRelation ? existing.relation_type : input.relationType
      const trustScore = hasFriction
        ? Math.max(0, Number(((existing?.trust_score ?? input.trustScore) - FRICTION_PENALTY).toFixed(10)))
        : input.trustScore
      const interactionPolicy = hasFriction ? policyFor(relationType, trustScore) : input.interactionPolicy
      const friction = existing ? frictionHistory(existing.friction_history) : []
      if (input.friction !== undefined && input.friction !== null) friction.push(input.friction)
      const notes = input.notes ?? existing?.notes ?? null

      if (existing) {
        this.db
          .prepare(
            `UPDATE interlocutor_graph SET relation_type = ?, trust_score = ?, interaction_policy = ?,
             friction_history = ?, notes = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
          )
          .run(relationType, trustScore, interactionPolicy, JSON.stringify(friction.slice(-20)), notes, id)
      } else {
        this.db
          .prepare(
            `INSERT INTO interlocutor_graph (id, name, context_tag, relation_type, trust_score, interaction_policy, friction_history, notes)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(id, input.name, contextTag, relationType, trustScore, interactionPolicy, JSON.stringify(friction.slice(-20)), notes)
      }

      return toInterlocutor({
        id,
        name: existing?.name ?? input.name,
        context_tag: existing?.context_tag ?? contextTag,
        relation_type: relationType,
        trust_score: trustScore,
        interaction_policy: interactionPolicy,
        friction_history: JSON.stringify(friction.slice(-20)),
        notes,
      })
    })()
  }

  get(name: string, contextTag?: string | null): Interlocutor | null {
    const rows = contextTag === undefined
      ? this.db.prepare(`SELECT ${INTERLOCUTOR_COLUMNS} FROM interlocutor_graph WHERE name = ?`).all(name) as InterlocutorRow[]
      : contextTag === null
        ? this.db.prepare(`SELECT ${INTERLOCUTOR_COLUMNS} FROM interlocutor_graph WHERE name = ? AND context_tag IS NULL`).all(name) as InterlocutorRow[]
        : this.db.prepare(`SELECT ${INTERLOCUTOR_COLUMNS} FROM interlocutor_graph WHERE name = ? AND context_tag = ?`).all(name, contextTag) as InterlocutorRow[]
    return rows.length === 1 ? toInterlocutor(rows[0]) : null
  }

  getCandidates(name: string, limit = 50): Interlocutor[] {
    const rows = this.db
      .prepare(`SELECT ${INTERLOCUTOR_COLUMNS} FROM interlocutor_graph WHERE name = ? ORDER BY updated_at DESC, rowid DESC LIMIT ?`)
      .all(name, limit) as InterlocutorRow[]
    return rows.map(toInterlocutor)
  }

  list(limit = 50): Interlocutor[] {
    const rows = this.db
      .prepare(`SELECT ${INTERLOCUTOR_COLUMNS} FROM interlocutor_graph ORDER BY updated_at DESC, rowid DESC LIMIT ?`)
      .all(limit) as InterlocutorRow[]
    return rows.map(toInterlocutor)
  }
}

export class AspirationsLedger {
  private readonly db: SqliteDb
  constructor(db: SqliteDb) { this.db = db }

  add(raw: unknown): Aspiration {
    const input = LogAspirationSchema.parse(raw)
    const id = randomUUID()
    this.db
      .prepare(`INSERT INTO aspirations_ledger (id, category, statement, status, notes) VALUES (?, ?, ?, ?, ?)`)
      .run(id, input.category, input.statement, input.status, input.notes ?? null)
    return this.get(id) as Aspiration
  }

  get(id: string): Aspiration | null {
    const row = this.db.prepare('SELECT id, category, statement, status, notes FROM aspirations_ledger WHERE id = ?').get(id) as
      | { id: string; category: string; statement: string; status: string; notes: string | null }
      | undefined
    if (!row) return null
    return { id: row.id, category: row.category, statement: row.statement, status: row.status, notes: row.notes }
  }

  /** Listado COMPLETO del ledger (workbench, revisión R6): todas las filas
   *  — active, evolving Y achieved — ordenadas por updated_at DESC. */
  list(limit = 50): Aspiration[] {
    return (this.db.prepare(`SELECT id, category, statement, status, notes FROM aspirations_ledger ORDER BY updated_at DESC LIMIT ?`).all(limit) as Array<{
      id: string; category: string; statement: string; status: string; notes: string | null
    }>).map((r) => ({ id: r.id, category: r.category, statement: r.statement, status: r.status, notes: r.notes }))
  }

  /** Aspiraciones activas por resonancia temática (keyword) para el turno. */
  resonant(query: string, limit = 3): Aspiration[] {
    const terms = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 3).slice(0, 6)
    if (terms.length === 0) {
      return (this.db.prepare(`SELECT id, category, statement, status, notes FROM aspirations_ledger WHERE status IN ('active','evolving') ORDER BY updated_at DESC LIMIT ?`).all(limit) as Array<{
        id: string; category: string; statement: string; status: string; notes: string | null
      }>).map((r) => ({ id: r.id, category: r.category, statement: r.statement, status: r.status, notes: r.notes }))
    }
    const like = terms.map(() => `(LOWER(statement) LIKE ? OR LOWER(notes) LIKE ?)`).join(' OR ')
    const params: unknown[] = []
    for (const term of terms) params.push(`%${term}%`, `%${term}%`)
    const rows = this.db.prepare(
      `SELECT id, category, statement, status, notes FROM aspirations_ledger
       WHERE status IN ('active','evolving') AND (${like}) ORDER BY updated_at DESC LIMIT ?`,
    ).all(...params, limit) as Array<{ id: string; category: string; statement: string; status: string; notes: string | null }>
    if (rows.length > 0) return rows.map((r) => ({ id: r.id, category: r.category, statement: r.statement, status: r.status, notes: r.notes }))
    return (this.db.prepare(`SELECT id, category, statement, status, notes FROM aspirations_ledger WHERE status IN ('active','evolving') ORDER BY updated_at DESC LIMIT ?`).all(Math.min(2, limit)) as Array<{
      id: string; category: string; statement: string; status: string; notes: string | null
    }>).map((r) => ({ id: r.id, category: r.category, statement: r.statement, status: r.status, notes: r.notes }))
  }
}

/**
 * Modulador de registro por dominio (Fase A2 §4): ante tópicos abstractos el
 * ensamblador prioriza rigor analítico; en charla cotidiana, cadencia
 * arequipeña. Determinista, sin LLM.
 */
export type RegisterDomain = 'deep_tech' | 'philosophy' | 'chit_chat' | 'neutral'

export function detectRegisterDomain(text: string): RegisterDomain {
  const lower = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ')
  // Explicit register requests outrank topic and casual vocabulary in the same turn.
  if (/\b(?:hablame|responde(?:me)?|contesta(?:me)?)\s+(?:(?:estrictamente|solo|solamente|de forma|de manera|en (?:un )?(?:tono|registro|lenguaje))\s+)*(?:tecnic[oa]|formal)\b/.test(lower) ||
      /\b(?:prefiero|quiero|usa|utiliza)\s+(?:un\s+)?(?:registro|tono|lenguaje)\s+(?:(?:estrictamente|mas)\s+)?(?:formal|tecnico)\b/.test(lower) ||
      /\b(?:cero|sin)\s+(?:modismos|jerga)\b/.test(lower)) {
    return 'deep_tech'
  }
  if (/(entrop[ií]a|cu[aá]ntic|relatividad|agujero negro|simulaci[oó]n|universo|arqueolog|filosof|conciencia|existencia|cosmos|fusi[oó]n|part[ií]cula)/.test(lower)) {
    return 'philosophy'
  }
  if (/(deadlock|race condition|thread pool|payload|latency|arquitectura|microservicios|kernel|compilador|bypass|upsert|pool de conexiones|deploy|infraestructura)/.test(lower)) {
    return 'deep_tech'
  }
  if (/(jaja|xd|qué maleado|que maleado|fue ps|ya fue|al toque|oe |causa|chevere|chvr)/.test(lower)) {
    return 'chit_chat'
  }
  return 'neutral'
}

export function registerDirective(domain: RegisterDomain): string {
  if (domain === 'philosophy') {
    return 'Registro: rigor analítico y léxico formal con acento sutil. Jerga callejera al mínimo; la profundidad manda.'
  }
  if (domain === 'deep_tech') {
    return 'Registro: precisión técnica, inglés de industria exacto, cero rodeos. Crítica directa si el diseño es mediocre.'
  }
  if (domain === 'chit_chat') {
    return 'Registro: cadencia arequipeña informal plena, calidez selectiva, humor espontáneo.'
  }
  return ''
}
