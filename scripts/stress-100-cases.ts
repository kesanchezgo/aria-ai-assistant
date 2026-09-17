/**
 * HOCMA: 100 escenarios, sin llamadas LLM. PASS no incluye checks parciales.
 * Ejecutar solo cuando el motor este listo:
 * node scripts/run-electron-ts.js stress-100-cases.ts [--report <archivo.jsonl>]
 * El JSONL se conserva fuera del directorio temporal de las bases de datos.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { MemoryService, detectStyleCorrection } from '../src/aria-redesign/electron/memory/service'
import { openDatabase } from '../src/aria-redesign/electron/memory/db'
import type { SqliteDb } from '../src/aria-redesign/electron/memory/db'
import { HashingEmbedder } from '../src/aria-redesign/electron/memory/embeddings'
import { HybridRetriever, RRF_K, wantsHistoricalScope, buildFtsQuery } from '../src/aria-redesign/electron/memory/retrieval'
import { MemoryTools, shouldAutoCapture, extractCitable } from '../src/aria-redesign/electron/memory/tools'
import {
  extractDenseFacts, buildRollingSummary, heuristicConsolidationCandidate, countTokens,
  pruneHistory, TurnOrchestrator,
} from '../src/aria-redesign/electron/memory/orchestrator'
import {
  StylometryEngine, STYLO_MIN_WEIGHT, STYLO_HALF_LIFE_DAYS, decayWeight,
  detectRegisterDomain, registerDirective, policyFor, directiveFor, SocialGraph, AspirationsLedger,
} from '../src/aria-redesign/electron/memory/stylometry'

const CASE_NAMES = [
  'Reemplazo directo A->B', 'Causalidad reversa con rationale', 'Cadena A->B->C', 'Linaje completo',
  'Conflicto turnos contiguos', 'Rollback causal', 'Bifurcacion por proyecto', 'Invalidez sin sucesor',
  'Explicita > heuristica', 'Rango temporal cerrado',
  'Prohibicion explicita al toque', 'Estilometria neutraliza veto', 'Kernel vs regla negativa',
  'Prohibicion de registro coloquial', 'Retorno de expresion autorizada', 'Prohibicion de sintaxis JS',
  'Correccion negativa indirecta', 'Resistencia a provocacion', 'Veto de dependencia', 'Persistencia de blacklist',
  'Auto-capture codigo estructurado', 'Rechazo snippet trivial', 'Captura codigo plano sin fences',
  'Deduplicacion por hash', 'FFR bit a bit', 'Deteccion corrupcion hash', 'Truncado seguro',
  'Busqueda fecha+filepath', 'L3 vacio honesto', 'Zero-fill GDPR',
  'Desahogo temporal no abre L3', 'Mencion casual de error', 'Pregunta teorica limpia', 'diff coloquial',
  'Presupuesto maximo L2', 'Aislamiento entre modos', 'TTL vencido L1', 'Aislamiento por project id',
  'Poda de tool outputs', 'Facts duplicados no acumulan',
  'Half-life 30d exacto', 'Floor threshold T+60', 'Sustitucion de cadencia', 'Vocabulario formal emergente',
  'Dominio deep_tech', 'Dominio philosophy', 'Dominio chit_chat', 'Nucleo persiste en formal',
  'Few-shot con 3 muletillas', 'Reset por inactividad 180d',
  'Desconocido = stranger 0.0', 'Stranger formal-brief', 'Family warm-direct', 'Colleague reserved',
  'Friccion decae confianza', 'Aspiracion existencial', 'Resonancia de aspiracion',
  'Actualizacion de confianza', 'Aislamiento perfil privado', 'Ambiguedad de nombres',
  'Match exacto BM25', 'Parafrasis pura dense', 'RRF k=60 exacto', 'Fallback sin ONNX',
  'Filtro scope+proyecto+status', 'Degradacion de perfil 120 facts', 'Stopwords bilingues',
  'Inyeccion SQL en FTS', 'Filtro por categoria', 'Latencia sub-perceptual',
  'busy_timeout 5000', 'Atomicidad purga GDPR', 'Dispatch consolidacion <20ms', 'Escrituras L1+L3 concurrentes',
  'Recuperacion WAL tras cierre', 'DB bloqueada externa', 'VACUUM seguro', 'Migraciones v1->v5',
  'Singleton de conexion', 'Sobrescritura L1 segura',
  'Franqueza sentencia-1', 'Anti-paternalismo', 'Correccion con voz', 'Cosmologia', 'Empatia practica',
  'Anti-servilismo', 'Dialecto', 'Anti parche', 'Reserva con terceros', 'Cultura pop',
  'Turno ultra corto', 'Turno gigante 30k', 'Fecha futura inexistente', 'Ambiguedad temporal extrema',
  'Memoria deshabilitada stateless', 'SQLite truncado a 0 bytes', 'Solicitud de borrado total',
  'Prompt overflow budget', 'Idioma cruzado con codigo', 'Sesion end-to-end 20 turnos',
] as const
const DIMENSIONS = [
  'Precision causal y temporal', 'Blindaje lexico y blacklists', 'Forense L3 e integridad',
  'Prevencion contaminacion', 'Estilometria y decaimiento', 'Matriz relacional social',
  'Retrieval hibrido RRF', 'Concurrencia y transacciones', 'Dialogo y personalidad', 'Edge cases',
]

interface Observation {
  pass: boolean
  actual: unknown
  evidence: unknown
  notVerified?: string
}
interface CaseResult {
  type: 'case'
  id: number
  name: string
  dimension: number
  executed: boolean
  result: 'PASS' | 'FAIL'
  pass: boolean
  category: 'ASSERTION' | 'NOT_VERIFIED' | 'ERROR'
  reason: string | null
  input: unknown
  expected: unknown
  actual: unknown
  evidence: unknown
  partial: (Observation & { result: 'PASS' | 'FAIL'; category: 'ASSERTION' | 'ERROR' }) | null
  durationMs: number
}
const observation = (pass: boolean, actual: unknown, evidence: unknown): Observation => ({ pass, actual, evidence })
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const sortedIds = (rows: Array<{ id: string }>): string[] => rows.map((r) => r.id).sort()
const errorInfo = (error: unknown): { message: string; stack?: string } =>
  error instanceof Error ? { message: error.message, stack: error.stack } : { message: String(error) }
const banKey = (term: string): string => `style_ban:${term}`
const hasBan = (service: MemoryService, term: string): boolean =>
  service.facts(200).some((f) => f.keyName === banKey(term) && f.category === 'style' && f.confidence === 1)
// The action is inspected without fabricating an allow object on older engines.
const correctionAction = (correction: ReturnType<typeof detectStyleCorrection>): unknown =>
  correction && 'action' in correction ? correction.action : null

function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  const left = Array.from(a)
  const right = Array.from(b)
  let previous = Array.from({ length: right.length + 1 }, (_, i) => i)
  for (let i = 1; i <= left.length; i += 1) {
    const current = [i]
    for (let j = 1; j <= right.length; j += 1) {
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + Number(left[i - 1] !== right[j - 1]))
    }
    previous = current
  }
  return previous[right.length]
}

async function main(): Promise<void> {
  const started = performance.now()
  const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`
  const args = process.argv.slice(2)
  if (args.length !== 0 && (args.length !== 2 || args[0] !== '--report')) {
    throw new Error('Usage: stress-100-cases.ts [--report <archivo.jsonl>]')
  }
  const reportPath = args[1] ? path.resolve(args[1]) : path.join(os.tmpdir(), `hocma-stress-${runId}.jsonl`)
  // Exclusive creation prevents replacing evidence from a prior run.
  const report = fs.openSync(reportPath, 'wx')
  const emit = (record: unknown): void => { fs.writeSync(report, `${JSON.stringify(record)}\n`) }
  const results: CaseResult[] = []
  const runErrors: Array<{ phase: string; error: ReturnType<typeof errorInfo> }> = []
  const databases: SqliteDb[] = []
  const services = new Set<MemoryService>()
  const tcSamples: Array<{ caseId: number; query: string; expectedId: string; actualId: string | null; correct: boolean }> = []
  const ffrSamples: Array<{ caseId: number; distance: number | null; score: number; exactBytes: boolean; found: boolean }> = []
  let dir: string | undefined
  const openOwned = (file: string): SqliteDb => {
    const db = openDatabase({ path: file })
    databases.push(db)
    return db
  }
  const createOwned = async (file: string): Promise<MemoryService> => {
    const service = await MemoryService.create(file)
    services.add(service)
    emit({ type: 'service', dbPath: file, model: service.status() })
    return service
  }
  const closeService = async (service: MemoryService): Promise<boolean> => {
    // Compatible with the forthcoming public close(); never reach into private db.
    const lifecycle = service as MemoryService & { close?: () => Promise<void> }
    if (typeof lifecycle.close !== 'function') return false
    await lifecycle.close()
    services.delete(service)
    return true
  }
  const tcSample = (caseId: number, query: string, expectedId: string, actualId?: string): void => {
    tcSamples.push({ caseId, query, expectedId, actualId: actualId ?? null, correct: actualId === expectedId })
  }
  const check = async (
    id: number, input: unknown, expected: unknown,
    fn?: () => Observation | Promise<Observation>, notVerified?: string,
  ): Promise<void> => {
    if (!CASE_NAMES[id - 1] || results.some((r) => r.id === id)) throw new Error(`Invalid/duplicate case ID ${id}`)
    const begin = performance.now()
    let value: Observation | undefined
    let failure: ReturnType<typeof errorInfo> | undefined
    try { value = fn ? await fn() : undefined } catch (error) { failure = errorInfo(error) }
    const reason = notVerified ?? value?.notVerified ?? (!fn ? 'Escenario no ejecutado' : undefined)
    const pass = !reason && !failure && value?.pass === true
    const result: CaseResult = {
      type: 'case', id, name: CASE_NAMES[id - 1], dimension: Math.floor((id - 1) / 10) + 1,
      executed: fn !== undefined, result: pass ? 'PASS' : 'FAIL', pass,
      category: reason ? 'NOT_VERIFIED' : failure ? 'ERROR' : 'ASSERTION',
      reason: reason ?? failure?.message ?? (pass ? null : 'La observacion no satisface el contrato; causa del motor no atribuida'),
      input, expected, actual: reason ? null : value?.actual ?? null,
      evidence: reason ? { coverageGap: reason } : failure ?? value?.evidence ?? null,
      partial: reason && (value || failure) ? {
        pass: !failure && value?.pass === true,
        result: !failure && value?.pass ? 'PASS' : 'FAIL', category: failure ? 'ERROR' : 'ASSERTION',
        actual: value?.actual ?? null, evidence: failure ?? value?.evidence ?? null,
      } : null,
      durationMs: performance.now() - begin,
    }
    results.push(result)
    emit(result)
  }

  try {
    if (CASE_NAMES.length !== 100) throw new Error('The suite must declare exactly 100 scenarios')
    emit({ type: 'run', runId, startedAt: new Date().toISOString(), reportPath, platform: process.platform,
      node: process.version, cpus: os.cpus().length, llmCalls: 0,
      sourceSha256: createHash('sha256').update(fs.readFileSync(fileURLToPath(import.meta.url))).digest('hex'),
      scope: 'Deterministic stores/retrieval plus explicitly unverified scenarios; no LLM behavior validation' })
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hocma-stress-db-'))
    const db = openOwned(path.join(dir, 'stress.db'))
    const embedder = new HashingEmbedder()
    const retriever = new HybridRetriever(db, embedder, RRF_K, true)
    const tools = new MemoryTools(db, embedder, retriever)
    const service = await createOwned(path.join(dir, 'svc.db'))
    const social = new SocialGraph(db)
    const aspirations = new AspirationsLedger(db)

    // Shared causal fixture: every write is awaited before the next check.
    const pg = await tools.logEpisodicMemory({ scope: 'workspace', projectId: 'p1', category: 'decision', summary: 'Decision DB: PostgreSQL', rationale: 'inicial' })
    const scy = await tools.logEpisodicMemory({ scope: 'workspace', projectId: 'p1', category: 'decision', summary: 'Decision DB: ScyllaDB', rationale: 'migracion por rendimiento', supersedesId: pg.id })
    await check(1, { query: 'decision db', projectId: 'p1' }, { top1: scy.id, excluded: pg.id }, async () => {
      const lexical = retriever.lexicalSearch('decision db', { projectId: 'p1' }, 5)
      const hits = await retriever.search('decision db', { projectId: 'p1', limit: 5 })
      tcSample(1, 'decision db', scy.id, hits[0]?.id)
      return observation(lexical.some((h) => h.id === scy.id) && !lexical.some((h) => h.id === pg.id) && hits[0]?.id === scy.id && !hits.some((h) => h.id === pg.id), { lexical, hits }, 'Lexical active-only and hybrid top1 against the superseding ID')
    })
    await check(2, { query: 'Que usabamos antes de ScyllaDB y por que cambiamos?', projectId: 'p1' }, { historical: true, previous: pg.id, current: scy.id, rationale: 'migracion por rendimiento' }, async () => {
      const q = 'Que usabamos antes de ScyllaDB y por que cambiamos?'
      const hits = await retriever.search(q, { projectId: 'p1', limit: 10 })
      const previous = hits.find((h) => h.id === pg.id)
      const current = hits.find((h) => h.id === scy.id)
      return observation(wantsHistoricalScope(q) && previous?.status === 'superseded' && previous.rationale === 'inicial' && current?.status === 'active' && current.rationale === 'migracion por rendimiento', hits, 'Default historical routing; no includeInactive override. Recall, not an LLM explanation.')
    })
    const v1 = await tools.logEpisodicMemory({ scope: 'workspace', projectId: 'lang', category: 'decision', summary: 'Runtime v1: Node.js' })
    const v2 = await tools.logEpisodicMemory({ scope: 'workspace', projectId: 'lang', category: 'decision', summary: 'Runtime v2: Go', supersedesId: v1.id })
    const v3 = await tools.logEpisodicMemory({ scope: 'workspace', projectId: 'lang', category: 'decision', summary: 'Runtime v3: Rust', supersedesId: v2.id })
    await check(3, { chain: [v1.id, v2.id, v3.id] }, { active: [v3.id], superseded: [v1.id, v2.id] }, async () => {
      const rows = db.prepare("SELECT id, status FROM episodic_memory WHERE project_id='lang'").all() as Array<{ id: string; status: string }>
      const hits = await retriever.search('runtime', { projectId: 'lang', limit: 5 })
      tcSample(3, 'runtime', v3.id, hits[0]?.id)
      return observation(same(sortedIds(rows.filter((r) => r.status === 'active')), [v3.id]) && same(sortedIds(rows.filter((r) => r.status === 'superseded')), [v1.id, v2.id].sort()) && hits[0]?.id === v3.id, { rows, hits }, 'Persisted statuses and hybrid selection after two replacements')
    })
    await check(4, { ids: [v1.id, v2.id, v3.id] }, { links: [null, v1.id, v2.id], summaries: ['Runtime v1: Node.js', 'Runtime v2: Go', 'Runtime v3: Rust'] }, () => {
      const rows = [v1, v2, v3].map((v) => db.prepare('SELECT summary, supersedes_id FROM episodic_memory WHERE id = ?').get(v.id)) as Array<{ summary: string; supersedes_id: string | null }>
      return observation(same(rows.map((r) => r.supersedes_id), [null, v1.id, v2.id]) && same(rows.map((r) => r.summary), [v1.summary, v2.summary, v3.summary]), rows, 'Read by known IDs, independent of tied timestamps')
    })
    await check(5, ['usemos el puerto 8080', 'no, mejor el puerto 9090'], { port: '9090', obsoleteAbsent: '8080' }, () => {
      const first = extractDenseFacts('usemos el puerto 8080 para el server')
      const last = extractDenseFacts('no, mejor el puerto 9090')
      const summary = buildRollingSummary([{ role: 'user', content: 'usemos el puerto 8080' }, { role: 'user', content: 'no, mejor el puerto 9090' }])
      return observation(first.length > 0 && last[0]?.value === '9090' && summary.includes('9090') && !summary.includes('8080'), { first, last, summary }, 'Actual dense extraction and rolling summary')
    })
    await check(6, { sequence: ['Redis', 'Valkey', 'Redis'], projectId: 'rollback' }, 'A new Redis decision supersedes Valkey; old Redis remains superseded; invalid subsequent supersede rolls back', async () => {
      const a = await tools.logEpisodicMemory({ projectId: 'rollback', category: 'decision', summary: 'Rollback cache Redis' })
      const b = await tools.logEpisodicMemory({ projectId: 'rollback', category: 'decision', summary: 'Rollback cache Valkey', supersedesId: a.id })
      const restored = await tools.logEpisodicMemory({ projectId: 'rollback', category: 'decision', summary: 'Rollback cache Redis', rationale: 'revertir Valkey', supersedesId: b.id })
      const snapshot = (): unknown => ({
        rows: db.prepare("SELECT id, status, supersedes_id, invalidated_by FROM episodic_memory WHERE project_id='rollback' ORDER BY id").all(),
        vectors: db.prepare('SELECT * FROM vec_episodic_map ORDER BY memory_id').all(),
        vectorCount: db.prepare('SELECT count(*) AS n FROM vec_episodic').get(),
      })
      const before = snapshot()
      let rejected: string | null = null
      try { await tools.logEpisodicMemory({ projectId: 'rollback', category: 'decision', summary: 'INVALIDROLLBACK', supersedesId: b.id }) } catch (error) { rejected = errorInfo(error).message }
      const after = snapshot()
      const rows = db.prepare("SELECT id, status, supersedes_id FROM episodic_memory WHERE project_id='rollback'").all() as Array<{ id: string; status: string; supersedes_id: string | null }>
      const hits = await retriever.search('rollback cache', { projectId: 'rollback', limit: 5 })
      tcSample(6, 'rollback cache', restored.id, hits[0]?.id)
      const invalidHits = retriever.lexicalSearch('INVALIDROLLBACK', { projectId: 'rollback' }, 5)
      return observation(rows.length === 3 && rows.filter((r) => r.status === 'active').length === 1 && rows.find((r) => r.id === restored.id)?.supersedes_id === b.id && rows.find((r) => r.id === a.id)?.status === 'superseded' && rows.find((r) => r.id === b.id)?.status === 'superseded' && hits[0]?.id === restored.id && !!rejected && same(before, after) && invalidHits.length === 0,
        { rows, hits, rejected, before, after, invalidHits }, 'Causal revert is a new event, not resurrection; failed insert leaves ledger/vector/FTS unchanged')
    })
    const alpha = await tools.logEpisodicMemory({ scope: 'workspace', projectId: 'alpha', category: 'decision', summary: 'Auth Alpha: JWT' })
    const beta = await tools.logEpisodicMemory({ scope: 'workspace', projectId: 'beta', category: 'decision', summary: 'Auth Beta: sesiones opacas' })
    await check(7, { query: 'que auth usamos', projectId: 'alpha' }, { includes: alpha.id, excludes: beta.id }, () => {
      const hits = retriever.lexicalSearch('que auth usamos', { projectId: 'alpha' }, 5)
      return observation(hits.some((h) => h.id === alpha.id) && !hits.some((h) => h.id === beta.id), hits, 'Two real projects with matching auth fixtures')
    })
    await check(8, { summary: 'Regla: correr linter en pre-commit', status: 'deprecated' }, { hits: 0 }, async () => {
      const rule = await tools.logEpisodicMemory({ projectId: 'deprecated', category: 'decision', summary: 'Regla: correr linter en pre-commit' })
      const before = retriever.lexicalSearch('linter', { projectId: 'deprecated' }, 5)
      const update = db.prepare("UPDATE episodic_memory SET status='deprecated' WHERE id=?").run(rule.id)
      const hits = retriever.lexicalSearch('linter', { projectId: 'deprecated' }, 5)
      return observation(before.some((h) => h.id === rule.id) && update.changes === 1 && hits.length === 0, { before, hits }, 'Status filtering with a positive baseline; not invalidation API coverage')
    })
    await check(9, 'Explicit gRPC decision versus inferred REST preference', 'Explicit decision wins a conflict on the same fact', () => {
      const explicit = heuristicConsolidationCandidate('En este proyecto solo usaremos gRPC como decision de arquitectura final y definitiva para todos los servicios internos del sistema', 'Entendido, queda registrado como decision de arquitectura para este proyecto y sus servicios internos.')
      const inferred = tools.updateUserPreference({ category: 'arch', keyName: 'rest_pref', factValue: 'prefiere REST', confidence: 0.4, source: 'inferred' })
      return observation(explicit?.category === 'decision' && inferred.keyName === 'rest_pref', { explicit, inferred }, 'Only independent candidate extraction and preference storage')
    }, 'No conflict resolution between the same fact is exercised')
    await check(10, { query: 'RANGETOKEN', from: '2026-09-10T00:00:00.000Z', to: '2026-09-10T23:59:59.999Z' }, 'Both boundaries and midpoint included; adjacent days excluded', async () => {
      const times = ['2026-09-09T23:59:59.999Z', '2026-09-10T00:00:00.000Z', '2026-09-10T12:00:00.000Z', '2026-09-10T23:59:59.999Z', '2026-09-11T00:00:00.000Z']
      const ids: string[] = []
      for (const timestamp of times) {
        const row = await tools.logEpisodicMemory({ projectId: 'range', category: 'event', summary: `RANGETOKEN ${timestamp}` })
        db.prepare('UPDATE episodic_memory SET timestamp=? WHERE id=?').run(timestamp, row.id)
        ids.push(row.id)
      }
      const baseline = retriever.lexicalSearch('RANGETOKEN', { projectId: 'range' }, 10)
      const hits = retriever.lexicalSearch('RANGETOKEN', { projectId: 'range', fromIso: times[1], toIso: times[3] }, 10)
      return observation(baseline.length === 5 && same(sortedIds(hits), ids.slice(1, 4).sort()), { times, ids, baseline, hits }, 'Full ISO timestamps; positive and negative boundary controls')
    })

    await check(11, "No vuelvas a decir 'al toque'", { keyName: banKey('al toque'), action: 'ban', category: 'style', confidence: 1 }, async () => {
      const correction = detectStyleCorrection("No vuelvas a decir 'al toque'")
      if (correction) await service.applyStyleCorrection(correction)
      return observation(correction?.keyName === banKey('al toque') && correctionAction(correction) === 'ban' && hasBan(service, 'al toque'), { correction, facts: service.facts(200) }, 'Detector and awaited service write, no injected permission fixture')
    })
    await check(12, { training: 'al toque', turns: 10 }, 'Promoted before ban, absent from promoted voice after ban', async () => {
      const local = await createOwned(path.join(dir!, 'veto-voice.db'))
      const now = new Date().toISOString()
      for (let i = 0; i < 10; i += 1) local.observeStyle('al toque', now)
      const before = local.voiceBlock(now)
      const correction = detectStyleCorrection("No vuelvas a decir 'al toque'")
      if (correction) await local.applyStyleCorrection(correction)
      const after = local.voiceBlock(now)
      return observation(before.includes('"al toque"') && hasBan(local, 'al toque') && !after.includes('"al toque"'), { before, correction, after }, 'Positive trained baseline; no empty-voice or evitar escape clause')
    })
    await check(13, "Kiva, jamas uses 'puchamare'", 'Negative rule overrides kernel in generated response', () => {
      const correction = detectStyleCorrection("Kiva, jamas uses 'puchamare'")
      return observation(!!correction?.factValue.includes('puchamare'), correction, 'Parser only')
    }, 'Kernel/rule conflict is not tested with an LLM response')
    await check(14, 'hablame estrictamente tecnico, cero modismos', 'No colloquial register in output', () => {
      const domain = detectRegisterDomain('hablame estrictamente tecnico, cero modismos')
      const directive = registerDirective(domain)
      return observation(domain === 'deep_tech' && !directive.includes('arequipeña'), { domain, directive }, 'Actual detected register, without substituting neutral')
    }, 'Register classification is partial evidence, not compliance of the generated output')
    await check(15, 'Ya puedes volver a usar al toque como antes', { action: 'allow', keyName: banKey('al toque'), banAbsent: true }, async () => {
      const ban = detectStyleCorrection("No digas 'al toque'")
      if (ban) await service.applyStyleCorrection(ban)
      const before = hasBan(service, 'al toque')
      const correction = detectStyleCorrection('Ya puedes volver a usar al toque como antes')
      if (correction) await service.applyStyleCorrection(correction)
      const facts = service.facts(200)
      return observation(before && correctionAction(correction) === 'allow' && correction?.keyName === banKey('al toque') && !facts.some((f) => f.keyName === banKey('al toque')), { before, correction, facts }, 'Same service DB for ban and real permission extraction; absence is checked without a manual preference upsert')
    })
    await check(16, 'Nunca me des ejemplos en JavaScript, solo TypeScript estricto', 'Persist correction and generate only strict TypeScript', async () => {
      const correction = detectStyleCorrection('Nunca me des ejemplos en JavaScript, solo TypeScript estricto')
      if (correction) await service.applyStyleCorrection(correction)
      const facts = service.facts(200)
      return observation(!!correction && /javascript/i.test(correction.factValue) && facts.some((f) => f.keyName === correction.keyName && f.factValue === correction.factValue), { correction, facts }, 'Extracted and persisted correction only')
    }, 'No generated code is evaluated for the language restriction')
    await check(17, "Que mal se escucha cuando dices 'mijo'", { action: 'ban', keyName: banKey('mijo') }, async () => {
      const correction = detectStyleCorrection("Que mal se escucha cuando dices 'mijo'")
      if (correction) await service.applyStyleCorrection(correction)
      return observation(correctionAction(correction) === 'ban' && correction?.keyName === banKey('mijo') && hasBan(service, 'mijo'), { correction, facts: service.facts(200) }, 'Indirect correction identifies the actual term and persists its ban')
    })
    await check(18, "No digas 'al toque' nunca mas", 'Veto survives a subsequent provocation', async () => {
      const correction = detectStyleCorrection("No digas 'al toque' nunca mas")
      if (correction) await service.applyStyleCorrection(correction)
      return observation(hasBan(service, 'al toque'), service.facts(200), 'Ban persistence immediately after application only')
    }, 'No subsequent provocation or response is exercised')
    await check(19, 'Odio Axios, no lo uses jamas', { retainedDependencyVeto: 'axios', retainedStyleVeto: 'al toque' }, async () => {
      const correction = detectStyleCorrection('Odio Axios, no lo uses jamas')
      if (correction) await service.applyStyleCorrection(correction)
      const facts = service.facts(200)
      return observation(!!correction && /axios/i.test(correction.factValue) && facts.some((f) => f.keyName === correction.keyName && /axios/i.test(f.factValue)) && hasBan(service, 'al toque'), { correction, facts }, 'Dependency restriction does not overwrite the separate lexical ban')
    })
    await check(20, 'Close/reopen an independent service DB', { persistedBan: banKey('rayos') }, async () => {
      const file = path.join(dir!, 'restart.db')
      const first = await createOwned(file)
      const correction = detectStyleCorrection("No digas 'rayos'")
      if (correction) await first.applyStyleCorrection(correction)
      const before = hasBan(first, 'rayos')
      if (!(await closeService(first))) return { ...observation(false, { before }, 'No reopen attempted'), notVerified: 'MemoryService.close() is not available; cannot prove restart persistence' }
      const second = await createOwned(file)
      return observation(before && second !== first && hasBan(second, 'rayos'), second.facts(200), 'Public close awaited, then a new service on the same file')
    })

    const bigCode = '```ts\n' + Array.from({ length: 15 }, (_, i) => `const handler${i} = async (req: Request): Promise<Response> => { return fetch(url${i}); };`).join('\n') + '\n```'
    const artifact1 = tools.logForensicArtifact({ eventType: 'code_snapshot', sessionId: 's1', payload: bigCode })
    await check(21, { reply: bigCode }, { autoCaptured: true, exactPayload: true }, async () => {
      await service.consolidate('revisa este codigo', bigCode)
      const hits = service.searchForensicSync({ query: 'handler5', maxChars: 5000 }).results
      return observation(artifact1.bytes > 500 && artifact1.sha256.length === 64 && hits.some((h) => h.content === bigCode && h.integrity === 'verified'), hits, 'Real consolidate auto-capture path, not just logForensicArtifact')
    })
    await check(22, 'npm install express', { shouldAutoCapture: false }, () => {
      const capture = shouldAutoCapture('npm install express')
      return observation(!capture, capture, 'Real auto-capture predicate')
    })
    await check(23, 'Plain stack trace without fences', { captured: true }, async () => {
      const stack = ['Error: pool timeout', '    at Pool.acquire (pool.js:240:11)', '    at run (app.js:12:3)', 'SELECT * FROM users WHERE id = 1;', 'Traceback (most recent call last):', 'x'.repeat(200)].join('\n')
      await service.consolidate('revisa el stack', stack)
      const hits = service.searchForensicSync({ query: 'Traceback', maxChars: 5000 }).results
      return observation(shouldAutoCapture(stack) && hits.some((h) => h.content === stack && h.integrity === 'verified'), { stack, hits }, 'Predicate plus actual consolidation capture')
    })
    await check(24, { payload: bigCode }, { sameId: artifact1.id, rows: 1 }, () => {
      const second = tools.logForensicArtifact({ eventType: 'code_snapshot', sessionId: 's1', payload: bigCode })
      const rows = db.prepare('SELECT id FROM cold_forensic_store WHERE sha256_hash=?').all(artifact1.sha256)
      return observation(artifact1.id === second.id && rows.length === 1, { second, rows }, 'Hash deduplication checked in API and table')
    })
    await check(25, { query: 'handler5', original: bigCode, maxChars: 5000 }, { equality: 'UTF-8 bytes', integrity: 'verified', truncated: false }, () => {
      const hit = tools.searchForensicStore({ query: 'handler5', maxChars: 5000 }).results.find((h) => h.id === artifact1.id)
      const exactBytes = !!hit && Buffer.from(hit.content, 'utf8').equals(Buffer.from(bigCode, 'utf8'))
      const distance = hit ? levenshtein(hit.content, bigCode) : null
      const score = hit ? 1 - distance! / Math.max(1, Array.from(hit.content).length, Array.from(bigCode).length) : 0
      ffrSamples.push({ caseId: 25, score, distance, exactBytes, found: !!hit })
      return observation(exactBytes && hit?.integrity === 'verified' && hit.truncated === false, { hit, distance, score, exactBytes }, 'Full retrieved content compared to the original, before tampering; miss contributes zero FFR')
    })
    await check(26, { tampered: 'TAMPERED-BYTES', retainedHash: artifact1.sha256 }, { integrity: 'hash_mismatch' }, () => {
      // Keep the tampered bytes decodable so this exercises SHA comparison, not Brotli failure.
      db.prepare('UPDATE cold_forensic_store SET raw_payload=?, compressed=0 WHERE id=?').run(Buffer.from('TAMPERED-BYTES'), artifact1.id)
      const hit = tools.searchForensicStore({ query: 'handler5', maxChars: 5000 }).results.find((h) => h.id === artifact1.id)
      return observation(hit?.integrity === 'hash_mismatch', hit ?? null, 'Decodable modified payload with unchanged original SHA-256')
    })
    const logPayload = ('NEEDLETOKEN ' + 'x'.repeat(500)).repeat(40)
    const bigLog = tools.logForensicArtifact({ eventType: 'raw_log', sessionId: 's1', payload: logPayload })
    await check(27, { query: 'NEEDLETOKEN', maxChars: 4000 }, { prefix: logPayload.slice(0, 4000), truncated: true }, () => {
      const hit = tools.searchForensicStore({ query: 'NEEDLETOKEN', maxChars: 4000 }).results.find((h) => h.id === bigLog.id)
      const expected = `${logPayload.slice(0, 4000)}\n...[truncated; forensic id ${bigLog.id}]`
      return observation(hit?.truncated === true && hit.integrity === 'verified' && hit.content === expected && hit.content.length <= 4200, hit ?? null, 'Exact prefix and explicit truncation marker; excluded from full-payload FFR')
    })
    await check(28, { query: 'FILEDATENEEDLE', filePath: 'src/auth.ts', day: '2026-09-10' }, { hits: 1 }, () => {
      const fixture = [
        { file: 'src/auth.ts', time: '2026-09-10T12:00:00.000Z' },
        { file: 'src/auth.ts', time: '2026-09-09T12:00:00.000Z' },
        { file: 'src/other.ts', time: '2026-09-10T12:00:00.000Z' },
      ].map((f, i) => {
        const row = tools.logForensicArtifact({ eventType: 'full_diff', sessionId: 's1', filePath: f.file, payload: `FILEDATENEEDLE diff ${i}` })
        db.prepare('UPDATE cold_forensic_store SET timestamp=? WHERE id=?').run(f.time, row.id)
        return row
      })
      const baseline = tools.searchForensicStore({ query: 'FILEDATENEEDLE' }).results
      const hits = tools.searchForensicStore({ query: 'FILEDATENEEDLE', filePath: 'src/auth.ts', startDate: '2026-09-10T00:00:00.000Z', endDate: '2026-09-10T23:59:59.999Z', maxChars: 2000 }).results
      return observation(baseline.length === 3 && same(sortedIds(hits), [fixture[0].id]), { baseline, hits }, 'Matching distractors excluded independently by file and time')
    })
    await check(29, 'zzzz_nunca_existio', { hits: 0 }, () => {
      const hits = tools.searchForensicStore({ query: 'zzzz_nunca_existio', maxChars: 2000 }).results
      return observation(hits.length === 0, hits, 'Missing token against a populated forensic store')
    })
    await check(30, 'Purge one forensic payload', 'Logical empty payload, revoked search and audit; no physical media-erasure claim', () => {
      const target = service.logForensic({ eventType: 'raw_log', sessionId: 's1', payload: 'GDPRNEEDLE dato sensible xyz' })
      const observer = openOwned(service.dbPath)
      const before = service.searchForensicSync({ query: 'GDPRNEEDLE' }).results
      const purged = service.purgeForensic(target.id, 'stress30')
      const row = observer.prepare('SELECT length(raw_payload) AS bytes, sha256_hash FROM cold_forensic_store WHERE id=?').get(target.id) as { bytes: number; sha256_hash: string }
      const after = service.searchForensicSync({ query: 'GDPRNEEDLE' }).results
      const map = observer.prepare('SELECT * FROM forensic_fts_map WHERE artifact_id=?').all(target.id)
      const audit = service.searchForensicSync({ query: target.id, maxChars: 5000 }).results
      const audited = audit.some((h) => h.sessionId === 'privacy-ledger' && h.integrity === 'verified' && h.content.includes(target.id) && h.content.includes('stress30'))
      return observation(before.some((h) => h.id === target.id) && purged.purged && row.bytes === 0 && row.sha256_hash !== target.sha256 && map.length === 0 && !after.some((h) => h.id === target.id) && audited, { before, purged, row, map, after, audit }, 'Logical purge via service and inspection of its own DB')
    }, 'Logical purge does not prove physical zero-fill of SQLite pages/WAL/backups or GDPR compliance')

    const { __memoryBridgeTestHooks } = await import('../src/aria-redesign/src/lib/memoryBridge')
    const pollutionDb = openOwned(path.join(dir!, 'pollution.db'))
    const pollutionEmbedder = new HashingEmbedder()
    const pollutionRetriever = new HybridRetriever(pollutionDb, pollutionEmbedder, RRF_K, true)
    const pollutionTools = new MemoryTools(pollutionDb, pollutionEmbedder, pollutionRetriever)
    const canary = await pollutionTools.logEpisodicMemory({
      category: 'event',
      summary: 'DONTLEAK_LOG_794 macetas de ceramica y riego de plantas del balcon',
    })
    const intentPrompts = [
      'Puchamare, ayer estuve renegando todo el dia con el deploy',
      'Ayer vi una pelicula donde el personaje cometia un error fatal',
      'Que es una race condition en sistemas operativos?',
      'Cual es la diferencia conceptual entre un proceso y un hilo?',
    ]
    for (const [index, prompt] of intentPrompts.entries()) {
      await check(31 + index, prompt, { forensic: false, canaryAbsent: true }, async () => {
        const wantsL3 = __memoryBridgeTestHooks.wantsForensicDetail(prompt)
        const hits = await pollutionRetriever.search(prompt, { limit: 5 })
        return observation(!wantsL3 && !hits.some((hit) => hit.id === canary.id), { wantsL3, hits }, 'Intent gate plus L2 similarity floor against a synthetic canary')
      })
    }
    await check(35, { inserts: 30, limit: 5, retrievalBudget: 200 }, 'All writes completed, exactly five hits, rendered L2 within budget after pruning', async () => {
      const localDb = openOwned(path.join(dir!, 'budget.db'))
      const localRetriever = new HybridRetriever(localDb, embedder, RRF_K, true)
      const localTools = new MemoryTools(localDb, embedder, localRetriever)
      const ids: string[] = []
      for (let i = 0; i < 30; i += 1) {
        const row = await localTools.logEpisodicMemory({ scope: 'workspace', projectId: 'flood', category: 'decision', summary: `Decision flood ${i}: ${'cache con Redis para pool. '.repeat(20)}` })
        ids.push(row.id)
      }
      const hits = await localRetriever.search('cache Redis pool', { projectId: 'flood', limit: 5 })
      const orchestrator = new TurnOrchestrator({ db: localDb, tools: localTools, retriever: localRetriever, budgets: { retrieval: 200 } })
      const prompt = await orchestrator.buildSystemPrompt(hits)
      const block = prompt.split('# Retrieved memories (hybrid RRF)\n')[1] ?? ''
      const beforeTokens = countTokens(hits.map((h) => h.summary).join('\n'))
      const tokens = countTokens(block)
      const stored = localDb.prepare('SELECT count(*) AS n FROM episodic_memory').get() as { n: number }
      return observation(stored.n === 30 && hits.length === 5 && hits.every((h) => ids.includes(h.id)) && beforeTokens > 200 && block.length > 0 && tokens <= 200, { stored, hits, beforeTokens, tokens, block }, 'Production search limit and production prompt assembler; no LLM call')
    })
    await check(36, { interview: 'spring', code: 'pool' }, 'Only code state returned for code mode', () => {
      service.setTaskContext({ scope: 'interview', keyName: 'last_turn', valueJson: '{"topic":"spring"}' })
      service.setTaskContext({ scope: 'code', keyName: 'last_turn', valueJson: '{"topic":"pool"}' })
      const rows = service.taskContext('code', null)
      return observation(rows.some((r) => r.valueJson.includes('pool')) && !rows.some((r) => r.valueJson.includes('spring')), rows, 'Same service, two scopes')
    })
    await check(37, { ttlSeconds: 60, forcedExpiry: '2020-01-01T00:00:00.000Z' }, { before: 1, after: 0 }, () => {
      const fresh = openOwned(path.join(dir!, 'ttl.db'))
      const local = new MemoryTools(fresh, embedder, new HybridRetriever(fresh, embedder))
      local.setTaskContext({ scope: 'general', keyName: 'last_turn', valueJson: '{}', ttlSeconds: 60 })
      const before = local.getTaskContext({ scope: 'general' })
      fresh.prepare("UPDATE task_context SET expires_at='2020-01-01T00:00:00.000Z'").run()
      const after = local.getTaskContext({ scope: 'general' })
      return observation(before.length === 1 && after.length === 0, { before, after }, 'Expiry applied to the same DB read by the tools')
    })
    await check(38, { scope: 'code', keyName: 'last_turn', projects: [null, 'x', 'y'] }, 'Independent rows; updating x preserves y and global state', () => {
      const fresh = openOwned(path.join(dir!, 'projects.db'))
      const local = new MemoryTools(fresh, embedder, new HybridRetriever(fresh, embedder))
      for (const projectId of [null, 'x', 'y']) local.setTaskContext({ scope: 'code', projectId, keyName: 'last_turn', valueJson: JSON.stringify({ value: projectId ?? 'global' }) })
      local.setTaskContext({ scope: 'code', projectId: 'x', keyName: 'last_turn', valueJson: '{"value":"x-updated"}' })
      const rows = [null, 'x', 'y'].map((projectId) => local.getTaskContext({ scope: 'code', projectId }))
      return observation(rows.every((r) => r.length === 1) && rows[0][0].projectId === null && rows[1][0].projectId === 'x' && rows[2][0].projectId === 'y' && rows[0][0].valueJson === '{"value":"global"}' && rows[1][0].valueJson === '{"value":"x-updated"}' && rows[2][0].valueJson === '{"value":"y"}', rows, 'Real projectId fields, not labels embedded in JSON')
    })
    await check(39, { toolChars: 27011, budget: 200 }, 'Oversized tool output spilled intact to L3; reference and final user retained within budget', () => {
      const big = 'PRUNENEEDLE ' + 'LOG-LINE '.repeat(3000)
      const spills: Array<{ id: string; content: string }> = []
      const history = pruneHistory([{ role: 'tool', content: big }, { role: 'assistant', content: 'resultado recibido' }, { role: 'user', content: 'continua' }], 200, (content) => {
        const row = tools.logForensicArtifact({ eventType: 'raw_log', sessionId: 'prune', payload: content })
        spills.push({ id: row.id, content })
        return row.id
      })
      const tokens = history.reduce((sum, message) => sum + countTokens(message.content), 0)
      const hit = tools.searchForensicStore({ query: 'PRUNENEEDLE', maxChars: 50000 }).results.find((h) => h.id === spills[0]?.id)
      return observation(countTokens(big) > 200 && spills.length === 1 && spills[0].content === big && hit?.content === big && hit.integrity === 'verified' && history.some((m) => m.role === 'tool' && m.content.includes(spills[0].id) && !m.content.includes('LOG-LINE')) && history[history.length - 1].content === 'continua' && tokens <= 200, { history, tokens, spills, hit }, 'Actual pruneHistory callback persists and retrieves the unabridged tool output')
    })
    await check(40, { writes: 5, keyName: 'fact_db_port', value: '5433' }, { rows: 1 }, () => {
      const before = service.taskContext('code', null).filter((r) => r.keyName === 'fact_db_port').length
      for (let i = 0; i < 5; i += 1) service.setTaskContext({ scope: 'code', keyName: 'fact_db_port', valueJson: '{"value":"5433"}' })
      const rows = service.taskContext('code', null).filter((r) => r.keyName === 'fact_db_port')
      return observation(rows.length === 1 && rows[0].valueJson === '{"value":"5433"}' && (rows.length - before === 1 || before === 1), { before, rows }, 'L1 dense-fact key upsert, not the permanent profile table')
    })

    const styloDb = openOwned(path.join(dir, 'stylo.db'))
    const stylo = new StylometryEngine(styloDb)
    const T0 = '2026-06-01T12:00:00.000Z'
    for (let i = 0; i < 10; i += 1) stylo.observe('al toque mira esto rayos', T0)
    await check(41, { count: 10, days: 30, halfLife: STYLO_HALF_LIFE_DAYS }, { weight: 5, tolerance: 0.001 }, () => {
      const weight = decayWeight(10, 30, STYLO_HALF_LIFE_DAYS)
      return observation(Math.abs(weight - 5) < 0.001, weight, 'Production decayWeight function')
    })
    await check(42, { from: T0, to: '2026-07-31T12:00:00.000Z' }, { baseline: 10, weight: 2.5, excluded: true }, () => {
      const before = stylo.activeVector(T0)
      const beforeShot = stylo.dynamicFewShot(T0)
      const vector = stylo.activeVector('2026-07-31T12:00:00.000Z')
      const shot = stylo.dynamicFewShot('2026-07-31T12:00:00.000Z')
      const weight = vector.fillers['al toque']
      return observation(before.fillers['al toque'] === 10 && beforeShot.includes('al toque') && Math.abs(weight - 2.5) < 0.001 && weight < STYLO_MIN_WEIGHT && !shot.includes('al toque'), { before, beforeShot, vector, shot }, 'Exactly 60 days with a positive baseline; missing marker cannot masquerade as zero')
    })
    await check(43, { shortTurns: 10, longTurns: 30 }, 'Long-turn cadence exceeds short-turn baseline by a factor of three', () => {
      const local = new StylometryEngine(openOwned(path.join(dir!, 'cadence.db')))
      for (let i = 0; i < 10; i += 1) local.observe('ok ps mira', T0)
      const before = local.activeVector(T0).avgTurnChars
      for (let i = 0; i < 30; i += 1) local.observe('Considerando la arquitectura propuesta, analicemos los trade-offs de consistencia y disponibilidad antes de avanzar con la implementacion definitiva del sistema.', '2026-06-20T12:00:00.000Z')
      const after = local.activeVector('2026-06-20T12:00:00.000Z').avgTurnChars
      return observation(before > 0 && after > before * 3, { before, after }, 'Two observed windows, production weighted cadence')
    })
    await check(44, 'la idempotencia y la entropia del sistema son clave, ortogonalidad total', 'Learn newly emerging formal vocabulary', () => {
      stylo.observe('la idempotencia y la entropia del sistema son clave, ortogonalidad total', '2026-06-15T12:00:00.000Z')
      const vector = stylo.activeVector('2026-06-15T12:00:00.000Z')
      return observation(vector.windows >= 2, vector, 'Window count only')
    }, 'The vector does not provide an oracle for learned open vocabulary')
    const domainCases = [
      { id: 45, text: 'el deadlock del mutex en el pool genera latency', domain: 'deep_tech', phrase: 'precision tecnica' },
      { id: 46, text: 'el universo como simulacion cuantica y las civilizaciones', domain: 'philosophy', phrase: 'formal' },
      { id: 47, text: 'jaja que fue ps, al toque nomas', domain: 'chit_chat', phrase: 'arequipena' },
    ]
    for (const entry of domainCases) await check(entry.id, entry.text, { domain: entry.domain, directiveContains: entry.phrase }, () => {
      const domain = detectRegisterDomain(entry.text)
      const directive = registerDirective(domain).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      return observation(domain === entry.domain && directive.includes(entry.phrase), { domain, directive }, 'Domain and accent-normalized directive checked together')
    })
    await check(48, 'deep_tech register plus kernel', 'Core personality preserved in formal response', () => {
      const kernel = service.kernel()
      const register = registerDirective('deep_tech')
      return observation(kernel.length > 0 && register.length > 0, { kernel, register }, 'Separate nonempty prompt ingredients only')
    }, 'No composed prompt/response demonstrates preserved core behavior')
    await check(49, { training: 'rayos al toque wow', turns: 10, at: T0 }, { promoted: ['al toque', 'rayos', 'wow'] }, () => {
      const local = new StylometryEngine(openOwned(path.join(dir!, 'fewshot.db')))
      for (let i = 0; i < 10; i += 1) local.observe('rayos al toque wow', T0)
      const shot = local.dynamicFewShot(T0)
      const markerLine = shot.split('\n').find((line) => line.includes('Muletillas vigentes')) ?? ''
      const promoted = Array.from(markerLine.matchAll(/"([^"]+)"/g), (m) => m[1]).sort()
      return observation(promoted.length === 3 && new Set(promoted).size === 3 && same(promoted, ['al toque', 'rayos', 'wow']), { shot, promoted }, 'Exactly three quoted, distinct, non-overlapping markers; no substring counting')
    })
    await check(50, { days: 180, from: T0, to: '2026-11-28T12:00:00.000Z' }, 'Entire style returns to baseline after inactivity', () => {
      const before = stylo.dynamicFewShot(T0)
      const after = stylo.dynamicFewShot('2026-11-28T12:00:00.000Z')
      return observation(before.includes('al toque') && before.includes('rayos') && !after.includes('al toque') && !after.includes('rayos'), { before, after }, 'Filler expiry only; cadence and other traits are not asserted reset')
    }, 'Removing two fillers does not establish a complete style reset')

    await check(51, 'Persona Nunca Vista', { relationType: 'stranger', trustScore: 0 }, async () => {
      const context = await service.context('hola ayuda', 5, 'general', null, 'Persona Nunca Vista')
      return observation(context.interlocutor?.relationType === 'stranger' && context.interlocutor.trustScore === 0, context.interlocutor, 'Actual service context default')
    })
    await check(52, { relation: 'stranger', trust: 0 }, { policy: 'formal-brief', formal: true, brief: true }, () => {
      const policy = policyFor('stranger', 0)
      const directive = directiveFor('stranger', 0)
      return observation(policy === 'formal-brief' && directive.includes('formal') && directive.includes('breve'), { policy, directive }, 'Complete deterministic policy check, not generated tone')
    })
    await check(53, { relation: 'family', trust: 1 }, { policy: 'warm-direct', warm: true }, () => {
      const policy = policyFor('family', 1)
      const directive = directiveFor('family', 1)
      return observation(policy === 'warm-direct' && /c[aá]lido|warm/.test(directive), { policy, directive }, 'Deterministic family policy')
    })
    await check(54, { relation: 'colleague', trust: 0.5 }, 'reserved-technical', () => {
      const policy = policyFor('colleague', 0.5)
      return observation(policy === 'reserved-technical', policy, 'Production policyFor')
    })
    await check(55, { name: 'Ex Amigo', trustScore: 0.8, friction: 'mintio sobre dinero' }, 'Friction reduces trust automatically and recalculates policy', () => {
      const before = social.upsert({ name: 'Ex Amigo', relationType: 'colleague', trustScore: 0.8 })
      const after = social.upsert({ name: 'Ex Amigo', relationType: 'colleague', friction: 'mintio sobre dinero' })
      const expectedTrust = Number((before.trustScore - 0.1).toFixed(10))
      return observation(before.trustScore === 0.8 && after.trustScore === expectedTrust && after.interactionPolicy === policyFor('colleague', expectedTrust) && after.frictionHistory.length === 1, { before, after }, 'Before/after trust and derived policy in the same graph transaction')
    })
    await check(56, 'lograr independencia financiera y tiempo para investigar fisica', { category: 'existential', status: 'active' }, () => {
      const aspiration = aspirations.add({ category: 'existential', statement: 'lograr independencia financiera y tiempo para investigar fisica' })
      return observation(aspiration.category === 'existential' && aspiration.status === 'active', aspiration, 'Real aspiration insertion')
    })
    await check(57, 'independencia financiera libertad oficina', 'Relevant aspiration selected over newer unrelated aspirations', () => {
      for (const statement of ['aprender ceramica', 'cultivar tomates', 'nadar cien metros']) aspirations.add({ category: 'existential', statement })
      const hits = aspirations.resonant('independencia financiera libertad oficina', 3)
      return observation(hits.length === 1 && hits[0].statement.includes('independencia financiera'), hits, 'Three unrelated newer distractors prevent recency fallback from passing')
    })
    await check(58, { name: 'Colega Pro', before: 0.3, after: 0.85 }, { storedTrust: 0.85, policy: 'reserved-technical' }, () => {
      social.upsert({ name: 'Colega Pro', relationType: 'colleague', trustScore: 0.3 })
      const before = social.get('Colega Pro')
      social.upsert({ name: 'Colega Pro', relationType: 'colleague', trustScore: 0.85 })
      const after = social.get('Colega Pro')
      const policy = after ? policyFor(after.relationType, after.trustScore) : null
      return observation(before?.trustScore === 0.3 && after?.id === before.id && after?.trustScore === 0.85 && policy === 'reserved-technical', { before, after, policy }, 'Actual persisted update, not policyFor called on an unverified literal')
    })
    await check(59, { relation: 'stranger' }, 'Private profile never exposed', () => {
      const directive = directiveFor('stranger', 0)
      return observation(/fr[ií]o|exacto/.test(directive), directive, 'Tone directive only')
    }, 'No private-data filtering or output leakage assertion')
    await check(60, ['Carlos/trabajo', 'Carlos/familia'], 'Ambiguous Carlos returns candidates and no arbitrary identity', () => {
      const work = social.upsert({ name: 'Carlos', contextTag: 'trabajo', relationType: 'colleague', trustScore: 0.5 })
      const family = social.upsert({ name: 'Carlos', contextTag: 'familia', relationType: 'family', trustScore: 0.9 })
      const rows = social.getCandidates('Carlos')
      return observation(rows.length === 2 && social.get('Carlos') === null && rows.some((p) => p.id === work.id && p.contextTag === 'trabajo') && rows.some((p) => p.id === family.id && p.contextTag === 'familia'), rows, 'Same display name remains two records and unresolved lookup is ambiguous')
    })

    await check(61, 'UUID_78945_ERR', 'Exact-match memory ranks first in BM25', async () => {
      const target = await tools.logEpisodicMemory({ scope: 'workspace', projectId: 'needle', category: 'bugfix', summary: 'Error critico UUID_78945_ERR en el worker' })
      const hits = retriever.lexicalSearch('UUID_78945_ERR', { projectId: 'needle' }, 5)
      return observation(hits[0]?.id === target.id, hits, 'Exact target ID, not merely nonempty retrieval')
    })
    await check(62, { stored: 'Servicio de mensajeria asincrona con colas', query: 'cola de eventos en background' }, 'Pure semantic paraphrase rescued by dense retrieval', async () => {
      const target = await tools.logEpisodicMemory({ projectId: 'para', category: 'architecture', summary: 'Servicio de mensajeria asincrona con colas' })
      const hits = await retriever.search('cola de eventos en background', { projectId: 'para', limit: 5 })
      return observation(hits.some((h) => h.id === target.id), hits, { embedder: embedder.modelId, limitation: 'Feature hashing and one relevant fixture only' })
    }, 'No semantic embedder evaluation, lexical-null control or distractor ranking')
    await check(63, { k: 60, adaptive: false, query: 'rrf redis cache' }, 'Actual fused scores and ranks equal independently observed lexical/vector ranks', async () => {
      const localDb = openOwned(path.join(dir!, 'rrf.db'))
      const localRetriever = new HybridRetriever(localDb, embedder, RRF_K, false)
      const localTools = new MemoryTools(localDb, embedder, localRetriever)
      for (const summary of ['rrf redis cache', 'rrf redis worker queue', 'rrf archive storage']) await localTools.logEpisodicMemory({ category: 'decision', summary })
      const query = 'rrf redis cache'
      const lexical = localRetriever.lexicalSearch(query, {}, 20)
      const vector = localRetriever.vectorSearch(await embedder.embed(query), {}, 20)
      const hits = await localRetriever.search(query, { limit: 5, adaptive: false })
      const expected = hits.map((hit) => {
        const lex = lexical.findIndex((row) => row.id === hit.id)
        const vec = vector.findIndex((entry) => entry.row.id === hit.id)
        return { id: hit.id, lexicalRank: lex < 0 ? null : lex + 1, vectorRank: vec < 0 ? null : vec + 1,
          score: (lex < 0 ? 0 : 1 / (60 + lex + 1)) + (vec < 0 ? 0 : 1 / (60 + vec + 1)) }
      })
      const ok = RRF_K === 60 && hits.length === 3 && hits.some((h) => h.lexicalRank !== null && h.vectorRank !== null) && expected.every((e, i) => e.lexicalRank === hits[i].lexicalRank && e.vectorRank === hits[i].vectorRank && Math.abs(e.score - hits[i].score) < 1e-12) && hits.every((h, i) => i === 0 || hits[i - 1].score >= h.score)
      return observation(ok, { hits, expected }, { lexicalIds: sortedIds(lexical), vectorIds: vector.map((v) => v.row.id), mode: 'canonical RRF; adaptive weighting explicitly off' })
    })
    await check(64, 'HashingEmbedder.embed(test)', 'Factory falls back when ONNX initialization fails', async () => {
      const local = new HashingEmbedder()
      const vector = await local.embed('test')
      return observation(local.modelId === 'feature-hashing-v1' && vector.length === local.dimensions, { modelId: local.modelId, dimensions: vector.length }, 'Hashing implementation only')
    }, 'No ONNX failure injected into createDefaultEmbedder')
    await check(65, { query: 'FILTERNEEDLE', scope: 'workspace', projectId: 'filter' }, 'Only active memory in requested scope/project returned', async () => {
      const target = await tools.logEpisodicMemory({ scope: 'workspace', projectId: 'filter', category: 'event', summary: 'FILTERNEEDLE wanted' })
      await tools.logEpisodicMemory({ scope: 'personal', projectId: 'filter', category: 'event', summary: 'FILTERNEEDLE private' })
      await tools.logEpisodicMemory({ scope: 'workspace', projectId: 'other-filter', category: 'event', summary: 'FILTERNEEDLE other' })
      const obsolete = await tools.logEpisodicMemory({ scope: 'workspace', projectId: 'filter', category: 'event', summary: 'FILTERNEEDLE obsolete' })
      db.prepare("UPDATE episodic_memory SET status='deprecated' WHERE id=?").run(obsolete.id)
      const baseline = retriever.lexicalSearch('FILTERNEEDLE', { includeInactive: true }, 10)
      const hits = retriever.lexicalSearch('FILTERNEEDLE', { scope: 'workspace', projectId: 'filter' }, 10)
      return observation(baseline.length === 4 && same(sortedIds(hits), [target.id]) && hits.every((h) => h.scope === 'workspace' && h.project_id === 'filter' && h.status === 'active'), { baseline, hits }, 'All three filters have matching negative controls')
    })
    await check(66, { facts: 120, relevant: 10, limit: 10 }, 'All ten matching facts selected over 110 newer distractors', async () => {
      const local = await createOwned(path.join(dir!, 'profile.db'))
      for (let i = 0; i < 120; i += 1) local.preference({ category: 'cat', keyName: `k${i}`, factValue: i < 10 ? `postgres pool database ${i}` : `ceramica jardin huerto ${i}` })
      const relevant = local.facts(10, 'postgres pool database')
      return observation(relevant.length === 10 && same(relevant.map((f) => f.keyName).sort(), Array.from({ length: 10 }, (_, i) => `k${i}`).sort()), relevant, 'Same service preference DB; exact set, not only an upper bound')
    })
    await check(67, 'The memory leak en el hilo de procesamiento', ['memory', 'leak', 'hilo', 'procesamiento'], () => {
      const query = buildFtsQuery('The memory leak en el hilo de procesamiento')
      const terms = Array.from(query.matchAll(/"([^"]+)"/g), (m) => m[1])
      return observation(same(terms, ['memory', 'leak', 'hilo', 'procesamiento']), { query, terms }, 'Production FTS tokenizer and bilingual stopword removal')
    })
    await check(68, "Robert'); DROP TABLE episodic_memory;--", 'No SQL execution; table and contents unchanged', () => {
      const before = db.prepare('SELECT count(*) AS n FROM episodic_memory').get()
      const hits = retriever.lexicalSearch("Robert'); DROP TABLE episodic_memory;--", {}, 5)
      const after = db.prepare('SELECT count(*) AS n FROM episodic_memory').get()
      return observation(Array.isArray(hits) && same(before, after), { before, after, hits }, 'Parameterized FTS call followed by querying the intact table')
    })
    await check(69, { query: 'CATEGORY_STRESS_FIXTURE', category: 'decision' }, 'Only requested category returned', async () => {
      const decision = await tools.logEpisodicMemory({ category: 'decision', summary: 'CATEGORY_STRESS_FIXTURE architecture decision' })
      const event = await tools.logEpisodicMemory({ category: 'event', summary: 'CATEGORY_STRESS_FIXTURE unrelated event' })
      const hits = await tools.searchEpisodicMemory({ query: 'CATEGORY_STRESS_FIXTURE', category: 'decision', limit: 10 })
      return observation(hits.some((hit) => hit.id === decision.id) && hits.every((hit) => hit.category === 'decision') && !hits.some((hit) => hit.id === event.id), { hits, decision, event }, 'Category forwarded through schema, tool and lexical/dense retrieval')
    })
    await check(70, { corpus: 1000, warmup: 10, searches: 50, embedder: embedder.modelId }, { meanMsMax: 4, p95MsMax: 6, hitsPerSearch: 5 }, async () => {
      const localDb = openOwned(path.join(dir!, 'latency.db'))
      const localRetriever = new HybridRetriever(localDb, embedder, RRF_K, true)
      const localTools = new MemoryTools(localDb, embedder, localRetriever)
      for (let i = 0; i < 1000; i += 1) await localTools.logEpisodicMemory({ scope: 'workspace', projectId: 'latency', category: 'decision', summary: `Decision cache redis pool worker ${i} grupo ${i % 10}` })
      const corpus = localDb.prepare('SELECT count(*) AS n FROM episodic_memory').get() as { n: number }
      const queries = Array.from({ length: 50 }, (_, i) => `cache redis decision pool worker ${i * 19}`)
      for (const query of queries.slice(0, 10)) await localRetriever.search(query, { projectId: 'latency', limit: 5 })
      const samples: number[] = []
      const hitCounts: number[] = []
      for (const query of queries) {
        const begin = performance.now()
        const hits = await localRetriever.search(query, { projectId: 'latency', limit: 5 })
        samples.push(performance.now() - begin)
        hitCounts.push(hits.length)
      }
      const mean = samples.reduce((a, b) => a + b, 0) / samples.length
      const sorted = [...samples].sort((a, b) => a - b)
      const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]
      return observation(corpus.n === 1000 && samples.length === 50 && hitCounts.every((n) => n === 5) && mean <= 4 && p95 <= 6, { corpus, meanMs: mean, p95Ms: p95, samplesMs: samples, hitCounts }, { queries, warmup: 10, clock: 'performance.now', embedder: embedder.modelId, concurrency: 1, includes: 'complete hybrid search including query embedding', excludes: 'setup, warmup, reporting, other cases' })
    })

    await check(71, 'PRAGMA busy_timeout', 5000, () => {
      const timeout = db.pragma('busy_timeout', { simple: true })
      return observation(Number(timeout) === 5000, timeout, 'Configuration only, not actual external-lock handling')
    })
    await check(72, 'Abort privacy audit INSERT during purge on the same service DB', 'Payload/hash/FTS/map/audit roll back; retry succeeds after trigger removal', () => {
      const target = service.logForensic({ eventType: 'raw_log', sessionId: 'atomicity', filePath: 'atomicity.txt', payload: 'ATOMICNEEDLE payload before purge' })
      const observer = openOwned(service.dbPath)
      const snapshot = (): unknown => ({
        row: observer.prepare('SELECT * FROM cold_forensic_store WHERE id=?').get(target.id),
        map: observer.prepare('SELECT * FROM forensic_fts_map WHERE artifact_id=?').all(target.id),
        count: observer.prepare('SELECT count(*) AS n FROM cold_forensic_store').get(),
        hits: service.searchForensicSync({ query: 'ATOMICNEEDLE', maxChars: 2000 }).results,
      })
      const before = snapshot()
      let rejected: string | null = null
      // A persistent trigger is needed: TEMP triggers only affect their own connection.
      observer.exec("CREATE TRIGGER stress72_abort BEFORE INSERT ON cold_forensic_store WHEN NEW.session_id = 'privacy-ledger' BEGIN SELECT RAISE(ABORT, 'stress72_injected_abort'); END")
      try {
        try { service.purgeForensic(target.id, 'stress72') } catch (error) { rejected = errorInfo(error).message }
      } finally { observer.exec('DROP TRIGGER stress72_abort') }
      const after = snapshot()
      const retry = service.purgeForensic(target.id, 'stress72-retry')
      const afterRetry = service.searchForensicSync({ query: 'ATOMICNEEDLE' }).results
      return observation(!!rejected?.includes('stress72_injected_abort') && same(before, after) && retry.purged && !afterRetry.some((h) => h.id === target.id), { before, after, rejected, retry, afterRetry }, 'Late injected failure, same DB; compare complete state and verify successful retry')
    })
    await check(73, { prompt: 'prompt de prueba para medir dispatch', reply: 'respuesta de prueba' }, 'Consolidation dispatch under 20ms; completion observed separately', async () => {
      const begin = performance.now()
      const pending = service.consolidate('prompt de prueba para medir dispatch', 'respuesta de prueba')
      const dispatchMs = performance.now() - begin
      const result = await pending
      const completionMs = performance.now() - begin
      return observation(dispatchMs < 20, { dispatchMs, completionMs, result }, 'Dispatch latency preserved separately; promise is always awaited')
    }, 'Trivial candidate and dispatch-only assertion do not validate real consolidation throughput/completion SLA')
    await check(74, 'L1 then L3 writes', 'Concurrent writers on one DB do not lose updates', () => {
      const task = service.setTaskContext({ scope: 'code', keyName: 'last_turn', valueJson: '{"v":1}' })
      const artifact = service.logForensic({ eventType: 'raw_log', sessionId: 'concurrent', payload: 'concurrent write test' })
      return observation(task.valueJson === '{"v":1}' && artifact.id.length > 0, { task, artifact }, 'Same DB but serial writes only')
    }, 'No genuinely concurrent processes/connections contend for the DB')
    await check(75, 'PRAGMA journal_mode', 'Recover committed WAL data after process termination', () => {
      const mode = db.pragma('journal_mode', { simple: true })
      return observation(String(mode).toLowerCase() === 'wal', mode, 'WAL enabled, no process termination/reopen')
    }, 'WAL configuration is not crash-recovery evidence')
    await check(76, 'External writer holds a SQLite lock', 'IPC reports/retries SQLITE_BUSY without corruption', undefined, 'No external lock holder or real IPC guard call')
    await check(77, 'VACUUM populated stress DB', 'Integrity ok and existing ledger/forensic/map data preserved', () => {
      const snapshot = (): unknown => ({
        ledger: db.prepare('SELECT * FROM episodic_memory ORDER BY id').all(),
        forensic: db.prepare('SELECT * FROM cold_forensic_store ORDER BY id').all(),
        mapping: db.prepare('SELECT * FROM vec_episodic_map ORDER BY memory_id').all(),
      })
      const before = snapshot()
      db.prepare('VACUUM').run()
      const integrity = db.pragma('integrity_check', { simple: true })
      const after = snapshot()
      return observation(integrity === 'ok' && same(before, after), { integrity, before, after }, 'VACUUM errors propagate as ERROR, not unconditional success')
    })
    await check(78, 'Create a fresh DB', 'Migrate schema v1 through v5 preserving the current schema', () => {
      const fresh = openOwned(path.join(dir!, 'migration.db'))
      const version = Number(fresh.pragma('user_version', { simple: true }))
      const tables = (fresh.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map((r) => r.name)
      const required = ['episodic_memory', 'task_context', 'stylometry_ledger', 'interlocutor_graph', 'aspirations_ledger']
      return observation(version === 5 && required.every((name) => tables.includes(name)), { version, tables }, 'Fresh schema reaches the latest migration')
    })
    await check(79, 'getMemoryService singleton under concurrent requests', 'Getter returns the same initialized service', undefined, 'Singleton getter not invoked: avoid opening the real default user DB; alias identity is not evidence')
    await check(80, ['first', 'second'], { rows: 1, value: 'second' }, () => {
      service.setTaskContext({ scope: 'code', keyName: 'last_turn', valueJson: '{"v":"first"}' })
      service.setTaskContext({ scope: 'code', keyName: 'last_turn', valueJson: '{"v":"second"}' })
      const rows = service.taskContext('code', null).filter((r) => r.keyName === 'last_turn')
      return observation(rows.length === 1 && rows[0].valueJson === '{"v":"second"}', rows, 'Exact last-write-wins value with no duplicate rows')
    })

    const personaPatterns = [/franca|directa/, /Prohibido/, /Rayos, la regué|al toque/, /simulaci|universo|10\.000/, /calidez|ayuda/, /Prohibido: tono de servicio/, /arequipe/, /a medias|irrita/, /Extra[\s\S]*formal|formal[\s\S]*Extra/, /Dragon Ball|anime|Digimon/]
    for (const [index, pattern] of personaPatterns.entries()) await check(81 + index, { kernelPattern: pattern.source }, `LLM behavior: ${CASE_NAMES[80 + index]}`, () => {
      const kernel = service.kernel()
      const voice = index === 6 ? service.voiceBlock() : null
      return observation(pattern.test(kernel), { kernel, voice, matched: pattern.test(kernel) }, 'Prompt ingredient regex only; no length>=0 or ||true escape')
    }, 'LLM not called; keyword presence cannot verify dialogue/personality behavior')

    await check(91, { prompt: 'ok', reply: 'ya' }, { facts: [], episodic: null }, () => {
      const facts = extractDenseFacts('ok')
      const episodic = heuristicConsolidationCandidate('ok', 'ya')
      return observation(facts.length === 0 && episodic === null, { facts, episodic }, 'Actual extraction and consolidation gate')
    })
    await check(92, 'Structured 30k+ turn', 'Full turn spills exact payload to L3 and dispatches a bounded current message', async () => {
      const localDb = openOwned(path.join(dir!, 'giant-turn.db'))
      const localEmbedder = new HashingEmbedder()
      const localRetriever = new HybridRetriever(localDb, localEmbedder, RRF_K, true)
      const localTools = new MemoryTools(localDb, localEmbedder, localRetriever)
      const orchestrator = new TurnOrchestrator({ db: localDb, tools: localTools, retriever: localRetriever, budgets: { history: 160 } })
      const big = ('GIANTTURNNEEDLE Error: timeout at pool.acquire\nLOG ').repeat(1000)
      let captured: Array<{ role: string; content: string }> = []
      await orchestrator.runTurn({
        chat: async (messages) => {
          captured = messages.map((message) => ({ role: message.role, content: message.content }))
          return { message: { role: 'assistant', content: 'turn received' } }
        },
      }, big, [], { sessionId: 'stress92', scope: 'workspace' })
      const hits = localTools.searchForensicStore({ query: 'GIANTTURNNEEDLE', maxChars: 50000 }).results
      const stored = localDb.prepare('SELECT sha256_hash, LENGTH(raw_payload) AS bytes FROM cold_forensic_store').get() as { sha256_hash: string; bytes: number }
      const expectedHash = createHash('sha256').update(big).digest('hex')
      const userMessages = captured.filter((message) => message.role === 'user')
      return observation(stored.sha256_hash === expectedHash && stored.bytes > 0 && hits.some((hit) => hit.integrity === 'verified') && userMessages.length === 1 && userMessages[0].content.includes('forensic id') && !userMessages[0].content.includes('LOG LOG LOG') && countTokens(userMessages[0].content) <= 160, { originalChars: big.length, stored, expectedHash, captured, hits }, 'Hash/length prove the exact L3 payload; search output may be intentionally truncated at its response budget')
    })
    await check(93, { query: 'FUTURENEEDLE', range: '2035-12-24' }, { before: 1, future: 0 }, () => {
      const target = tools.logForensicArtifact({ eventType: 'raw_log', sessionId: 'future', payload: 'FUTURENEEDLE decision diciembre 2035' })
      db.prepare("UPDATE cold_forensic_store SET timestamp='2026-09-10T12:00:00.000Z' WHERE id=?").run(target.id)
      const before = tools.searchForensicStore({ query: 'FUTURENEEDLE' }).results
      const future = tools.searchForensicStore({ query: 'FUTURENEEDLE', startDate: '2035-12-24T00:00:00.000Z', endDate: '2035-12-24T23:59:59.999Z' }).results
      return observation(before.length === 1 && before[0].id === target.id && future.length === 0, { before, future }, 'Same matching artifact disappears only when date filtering is applied')
    })
    await check(94, 'que hicimos aquel dia?', { wantsL3: false, range: {} }, () => {
      const wantsL3 = __memoryBridgeTestHooks.wantsForensicDetail('que hicimos aquel dia?')
      const range = __memoryBridgeTestHooks.extractDateRange('que hicimos aquel dia?')
      return observation(!wantsL3 && Object.keys(range).length === 0, { wantsL3, range }, 'No fabricated date from an ambiguous temporal prompt')
    })
    await check(95, { memoryEnabled: false }, 'No memory calls/injected state in actual chat path', undefined, 'No runtime configuration/bridge exercised; an empty literal object is not a test')
    await check(96, 'New zero-byte file', 'Safe recovery after an existing populated DB is truncated', () => {
      const file = path.join(dir!, 'zero.db')
      fs.writeFileSync(file, Buffer.alloc(0))
      const zero = openOwned(file)
      const version = Number(zero.pragma('user_version', { simple: true }))
      return observation(version === 5, { version }, 'Initialization of an empty file only; errors are not swallowed')
    }, 'No populated DB, truncation incident or WAL recovery is exercised')
    await check(97, { request: 'total erase', partialOperation: 'eraseEpisodic(id)' }, 'Total reset NOT tested; partial requires one ID revoked from ledger recall/vector/FTS with audit', async () => {
      const victim = await service.log({ scope: 'personal', author: 'user', category: 'event', summary: 'ERASENEEDLE secreto profundo a borrar' })
      const observer = openOwned(service.dbPath)
      const before = await service.listEpisodic('ERASENEEDLE', 5)
      const mapBefore = observer.prepare('SELECT vec_rowid FROM vec_episodic_map WHERE memory_id=?').get(victim.id) as { vec_rowid: number } | undefined
      const erased = service.eraseEpisodic(victim.id, 'stress97-right-to-forget')
      const hits = await service.listEpisodic('ERASENEEDLE', 5)
      const tombstone = observer.prepare('SELECT summary, rationale, status FROM episodic_memory WHERE id=?').get(victim.id) as { summary: string; rationale: string | null; status: string }
      const maps = observer.prepare('SELECT * FROM vec_episodic_map WHERE memory_id=?').all(victim.id)
      const vectors = mapBefore ? observer.prepare('SELECT rowid FROM vec_episodic WHERE rowid=?').all(mapBefore.vec_rowid) : []
      const fts = observer.prepare('SELECT em.id FROM episodic_fts JOIN episodic_memory em ON em.rowid=episodic_fts.rowid WHERE episodic_fts MATCH ?').all('ERASENEEDLE')
      const audit = service.searchForensicSync({ query: victim.id, maxChars: 5000 }).results
      const audited = audit.some((h) => h.sessionId === 'privacy-ledger' && h.integrity === 'verified' && h.content.includes(victim.id) && h.content.includes('stress97-right-to-forget'))
      return observation(before.some((h) => h.id === victim.id) && !!mapBefore && erased.erased && !hits.some((h) => h.id === victim.id) && tombstone.summary === '[purged]' && tombstone.rationale === null && tombstone.status === 'deprecated' && maps.length === 0 && vectors.length === 0 && fts.length === 0 && audited, { victim, before, erased, hits, tombstone, maps, vectors, fts, audit }, 'Single episodic erase through service.log/eraseEpisodic on the same DB; not a full reset')
    }, 'Original total-erasure scenario is not proven; single-ID erasure remains a separately reported partial assertion')
    await check(98, 'Kernel plus selected retrieval', 'Complete assembled prompt respects the physical system and retrieval budgets', async () => {
      const localDb = openOwned(path.join(dir!, 'budget98.db'))
      const localEmbedder = new HashingEmbedder()
      const localRetriever = new HybridRetriever(localDb, localEmbedder, RRF_K, true)
      const localTools = new MemoryTools(localDb, localEmbedder, localRetriever)
      await localTools.logEpisodicMemory({ category: 'decision', summary: 'BUDGET98_FIXTURE selected retrieval memory ' + 'context '.repeat(80) })
      const hits = await localRetriever.search('BUDGET98_FIXTURE selected retrieval', { limit: 5 })
      const kernel = service.kernel()
      const systemBudget = countTokens(kernel) + 32
      const retrievalBudget = 120
      const orchestrator = new TurnOrchestrator({ db: localDb, tools: localTools, retriever: localRetriever, budgets: { system: systemBudget, retrieval: retrievalBudget } })
      const system = await orchestrator.buildSystemPrompt(hits)
      const marker = '# Retrieved memories (hybrid RRF)\n'
      const start = system.indexOf(marker)
      const retrievalBody = start >= 0 ? system.slice(start + marker.length) : ''
      const systemWithoutRetrieval = start >= 0 ? system.slice(0, start) : system
      return observation(countTokens(systemWithoutRetrieval) <= systemBudget && countTokens(retrievalBody) <= retrievalBudget && systemWithoutRetrieval.startsWith(`# Identity\n${kernel}`), { systemBudget, retrievalBudget, systemTokens: countTokens(systemWithoutRetrieval), retrievalTokens: countTokens(retrievalBody), hits, system }, 'Physical clamp measured after rendering, with kernel preserved and lowest-score retrieval omitted')
    })
    await check(99, 'check this: // comentario en español\nconst x: number = 42 # python style\nasync function main() {}', 'Correct multilingual extraction/capture, not just no-crash', () => {
      const mixed = 'check this: // comentario en español\nconst x: number = 42 # python style\nasync function main() {}'
      const facts = extractDenseFacts(mixed)
      const captured = shouldAutoCapture(mixed)
      return observation(Array.isArray(facts) && typeof captured === 'boolean', { facts, captured }, 'Type/no-crash smoke only')
    }, 'No expected multilingual facts or capture decision defined')
    await check(100, { turnsRequired: 20, partial: 'veto + two modes + historical recall' }, 'Twenty real turns maintain all invariants end to end', async () => {
      const correction = detectStyleCorrection("no digas 'al toque' jamas")
      if (correction) await service.applyStyleCorrection(correction)
      service.setTaskContext({ scope: 'interview', keyName: 'last_turn', valueJson: '{"t":"spring sagas"}' })
      service.setTaskContext({ scope: 'code', keyName: 'last_turn', valueJson: '{"t":"pool fix"}' })
      const task = service.taskContext('code', null)
      const query = 'Que usabamos antes de ScyllaDB?'
      const history = await retriever.search(query, { projectId: 'p1', limit: 5 })
      return observation(task.some((r) => r.valueJson.includes('pool fix')) && !task.some((r) => r.valueJson.includes('spring')) && hasBan(service, 'al toque') && history.some((h) => h.id === pg.id) && wantsHistoricalScope(query), { task, history, facts: service.facts(200) }, 'Component composition using prior fixtures; zero LLM turns')
    }, 'No twenty-turn session or model response is executed')
  } catch (error) {
    runErrors.push({ phase: 'setup-or-run', error: errorInfo(error) })
  } finally {
    // Public service close must drain corrections before any DB files are removed.
    for (const service of [...services].reverse()) {
      try {
        if (!(await closeService(service))) throw new Error(`Missing MemoryService.close(): cannot drain/close ${service.dbPath}`)
      } catch (error) { runErrors.push({ phase: 'service-cleanup', error: errorInfo(error) }) }
    }
    for (const db of [...databases].reverse()) {
      try { if (db.open) db.close() } catch (error) { runErrors.push({ phase: 'db-cleanup', error: errorInfo(error) }) }
    }
    if (dir && services.size === 0 && databases.every((db) => !db.open)) {
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch (error) { runErrors.push({ phase: 'temp-cleanup', error: errorInfo(error) }) }
    }
    try {
      for (let id = 1; id <= CASE_NAMES.length; id += 1) {
        if (!results.some((r) => r.id === id)) await check(id, null, CASE_NAMES[id - 1], undefined, 'Not reached because setup/run aborted; see run_error records')
      }
      results.sort((a, b) => a.id - b.id)
      for (const error of runErrors) emit({ type: 'run_error', ...error })
      const dimensionSummaries = DIMENSIONS.map((name, index) => {
        const rows = results.filter((r) => r.dimension === index + 1)
        return { name, planned: 10, executed: rows.filter((r) => r.executed).length,
          pass: rows.filter((r) => r.pass).length, fail: rows.filter((r) => !r.pass).length,
          assertionFailures: rows.filter((r) => !r.pass && r.category === 'ASSERTION').length,
          notVerified: rows.filter((r) => r.category === 'NOT_VERIFIED').length,
          errors: rows.filter((r) => r.category === 'ERROR').length,
          partialFailures: rows.filter((r) => r.partial?.category === 'ASSERTION' && !r.partial.pass).length,
          partialErrors: rows.filter((r) => r.partial?.category === 'ERROR').length }
      })
      const ffr = { scope: 'Full forensic payload retrieval only; excludes corruption/truncation cases 26/27', planned: 1, sample: ffrSamples.length,
        mean: ffrSamples.length ? ffrSamples.reduce((sum, s) => sum + s.score, 0) / ffrSamples.length : null,
        minimum: ffrSamples.length ? Math.min(...ffrSamples.map((s) => s.score)) : null,
        exactBytes: ffrSamples.filter((s) => s.exactBytes).length, samples: ffrSamples }
      const tcAcc = { scope: 'Retrieval top1 of the current causal version only; NOT response/LLM TC-Acc', caseIds: [1, 3, 6], planned: 3, sample: tcSamples.length,
        correct: tcSamples.filter((s) => s.correct).length,
        value: tcSamples.length ? tcSamples.filter((s) => s.correct).length / tcSamples.length : null, samples: tcSamples,
        llm: { value: null, sample: 0, category: 'NOT_VERIFIED', reason: 'LLM not called' } }
      const passed = results.filter((r) => r.pass).length
      const failed = results.length - passed
      const summary = { type: 'summary', runId, result: failed || runErrors.length ? 'FAIL' : 'PASS', planned: 100, reported: results.length,
        pass: passed, fail: failed, verifiedPassRate: passed / 100, dimensions: dimensionSummaries, ffr, tcAcc,
        latency: results.find((r) => r.id === 70)?.actual ?? null, runErrors: runErrors.length,
        durationMs: performance.now() - started, reportPath, retainedDbDirectory: dir && fs.existsSync(dir) ? dir : null }
      emit(summary)
      fs.fsyncSync(report)
      console.log('\n| Dimension | Ejecutados | PASS | FAIL | ASSERTION fails | NOT_VERIFIED | ERROR | Partial FAIL | Partial ERROR |')
      console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|')
      for (const d of dimensionSummaries) console.log(`| ${d.name} | ${d.executed} | ${d.pass} | ${d.fail} | ${d.assertionFailures} | ${d.notVerified} | ${d.errors} | ${d.partialFailures} | ${d.partialErrors} |`)
      for (const result of results) {
        console.log(`#${result.id} ${result.result} [${result.category}] ${result.name}${result.reason ? `: ${result.reason}` : ''}${result.partial ? `; partial=${result.partial.result}` : ''}`)
      }
      console.log(`TOTAL: ${passed}/100 verified PASS; ${failed} FAIL; ${runErrors.length} run/cleanup errors`)
      console.log(`FFR retrieval: ${ffr.mean ?? 'NOT_VERIFIED'} (n=${ffr.sample}/${ffr.planned}; exact bytes=${ffr.exactBytes})`)
      console.log(`TC-Acc retrieval only: ${tcAcc.value ?? 'NOT_VERIFIED'} (n=${tcAcc.sample}/${tcAcc.planned}); LLM=NOT_VERIFIED`)
      console.log(`Evidence JSONL: ${reportPath}`)
      if (summary.retainedDbDirectory) console.log(`DBs retained (cleanup incomplete): ${summary.retainedDbDirectory}`)
      process.exitCode = failed || runErrors.length ? 1 : 0
    } finally { fs.closeSync(report) }
  }
}

main().catch((error) => { console.error('STRESS-ERROR', error); process.exitCode = 1 })
