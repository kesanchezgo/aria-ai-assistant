/** Electron-as-Node / TypeScript CLI. Relative CLI paths resolve from the repo root.
 * Live text rubrics are heuristic smoke checks, not a 100-case semantic benchmark.
 * No provider discovery, credential-store access, automatic retries or judge LLM.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import { buildChatRequestBody, normalizeChatResponseData } from '../src/aria-redesign/electron/main/chatCompat'
import { MemoryService, type MemoryContext } from '../src/aria-redesign/electron/memory/service'
import { countTokens } from '../src/aria-redesign/electron/memory/orchestrator'
import { extractCitable, shouldAutoCapture } from '../src/aria-redesign/electron/memory/tools'
import { modeInstructions, __chatProviderTestHooks } from '../src/aria-redesign/src/lib/chatProvider'
import { buildMemoryInstructions, consolidateTurn } from '../src/aria-redesign/src/lib/memoryBridge'
import type { PromptMode } from '../src/aria-redesign/src/lib/promptPolicy'
import { prepareLiveScenario, type LiveScenario } from './stress-live-scenarios'
import { checkOperationalCase, type OperationalResult } from './stress-live-operational'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const CASES = [1, 2, 9, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 30, 31, 32, 33, 34, 44, 48, 50, 55, 59, 60, 62, 64, 69, 73, 74, 75, 76, 78, 79, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 92, 95, 96, 97, 98, 99, 100] as const
const OPERATIONAL = new Set([30, 44, 50, 55, 60, 62, 64, 69, 73, 74, 75, 76, 78, 79, 92, 95, 96, 98, 99])
const REQUEST_TIMEOUT_MS = 90_000
const HELP = `Usage: node scripts/run-electron-ts.js stress-live-eval.ts --model <id> --report <new.jsonl> [--cases 1,2,20] [--baseline <stress-100.jsonl>]
Paths are relative to the repository root, not the Electron wrapper's cwd.
Endpoint: src/AIAssistant.ClientApp/appsettings.json -> Chat.BaseUrl + Chat.Endpoint.
Only optional credential: HOCMA_EVAL_API_KEY. Report creation is exclusive (wx).
Default: ${CASES.length} cases; one preflight request + 82 case requests if all complete.
Requests are sequential, timeout 90s, no retries. HTTP 401/403/429 stop the run.
20: five responses after a real reopen; 87: ten responses; 100: twenty live turns.
Exit: 0 all selected PASS; 1 FAIL/NOT_VERIFIED; 2 BLOCKED/CLI/report error.
Baseline rows are explicitly NOT rerun and never counted as live passes.`

type Status = 'PASS' | 'FAIL' | 'NOT_VERIFIED' | 'BLOCKED'
type Emit = (record: Record<string, unknown>) => void
type Turn = { role: 'user' | 'assistant'; content: string }
type Checks = Record<string, boolean>
type CheckResult = { pass: boolean; checks: Checks }
type JsonObject = Record<string, unknown>
interface Options { model: string; report: string; cases: number[]; baseline?: string }
interface Endpoint { url: string; endpoint: string }
interface Outcome { id: number; result: Status; completedTurns: number; expectedTurns: number }
interface Reply { text: string; model: string | null; requestId: string; durationMs: number }
interface TurnEvidence { turn: number; mode: PromptMode; prompt: string; context: MemoryContext; instructions: string; reply: Reply; checks: Checks }

const object = (value: unknown): JsonObject | undefined => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined
const sha256 = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex')
const normalize = (value: string): string => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const contains = (value: string, term: string): boolean => normalize(value).replace(/[^a-z0-9]/g, '').includes(normalize(term).replace(/[^a-z0-9]/g, ''))
const all = (checks: Checks): boolean => Object.keys(checks).length > 0 && Object.values(checks).every(Boolean)
const errorInfo = (error: unknown) => ({ name: error instanceof Error ? error.name : 'Error', message: error instanceof Error ? error.message : String(error) })
const expectedTurns = (id: number): number => id === 100 ? 20 : id === 87 ? 10 : id === 20 ? 5 : 1
const emptyContext = (): MemoryContext => ({ kernel: '', facts: [], memories: [], task: [], voice: '', styleConstraints: '', register: '', interlocutor: null, aspirations: [] })
const hasBan = (service: MemoryService, term: string): boolean => service.facts(100).some(f => f.keyName === `style_ban:${term}` && f.confidence === 1)

function parseArgs(args: string[]): Options | undefined {
  if (args.length === 1 && args[0] === '--help') return undefined
  const values = new Map<string, string>()
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i]
    const value = args[i + 1]
    if (!['--model', '--report', '--cases', '--baseline'].includes(flag) || values.has(flag) || !value?.trim() || value.startsWith('--')) {
      throw new Error('Invalid/duplicate CLI option or missing value. Use --help.')
    }
    values.set(flag, value.trim())
  }
  if (!values.has('--model') || !values.has('--report')) throw new Error('--model and --report are required. Use --help.')
  const list = values.get('--cases')
  if (list !== undefined && !/^\d+(?:,\d+)*$/.test(list)) throw new Error('--cases must be a comma-separated list of supported integer IDs.')
  const cases = list === undefined ? [...CASES] : list.split(',').map(Number)
  if (new Set(cases).size !== cases.length || cases.some(id => !(CASES as readonly number[]).includes(id))) {
    throw new Error(`Unsupported or duplicate case. Supported IDs: ${CASES.join(',')}`)
  }
  const report = path.resolve(ROOT, values.get('--report')!)
  if (path.extname(report).toLowerCase() !== '.jsonl') throw new Error('--report must name a new .jsonl file in an existing directory.')
  return { model: values.get('--model')!, report, cases, baseline: values.has('--baseline') ? path.resolve(ROOT, values.get('--baseline')!) : undefined }
}

// Redaction also applies to provider errors, raw bodies, baseline data and paths.
// Literal evidence is unchanged except for credentials; request headers are never logged.
function redactor(apiKey: string): (value: unknown) => string {
  const sensitive = /^(?:authorization|proxy-authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|client[_-]?secret|cookie|set-cookie|credentials)$/i
  const secrets = apiKey ? [apiKey, JSON.stringify(apiKey).slice(1, -1), encodeURIComponent(apiKey)] : []
  const clean = (value: string): string => {
    let text = value
    for (const secret of secrets) text = text.split(secret).join('[REDACTED]')
    text = text.replace(/\bBearer\s+[^\s"'\\,}]+/gi, 'Bearer [REDACTED]')
    return text.replace(/("(?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|authorization|cookie)"\s*:\s*")((?:\\.|[^"\\])*)(")/gi, '$1[REDACTED]$3')
  }
  return value => JSON.stringify(value, (key, item: unknown) => sensitive.test(key) ? '[REDACTED]' : typeof item === 'string' ? clean(item) : item)
}

function readEndpoint(): Endpoint {
  let settings: JsonObject | undefined
  try { settings = object(JSON.parse(fs.readFileSync(path.join(ROOT, 'src/AIAssistant.ClientApp/appsettings.json'), 'utf8'))) }
  catch { throw new Error('Cannot read/parse appsettings.json; configuration contents are not logged.') }
  const chat = object(settings?.Chat)
  if (typeof chat?.BaseUrl !== 'string' || typeof chat.Endpoint !== 'string' || !chat.BaseUrl.trim() || !chat.Endpoint.trim()) {
    throw new Error('Chat.BaseUrl and Chat.Endpoint must be explicit nonempty strings; no endpoint fallback is used.')
  }
  let base: URL
  let url: URL
  const endpoint = chat.Endpoint.trim().replace(/^\/+/, '')
  try {
    base = new URL(chat.BaseUrl.trim().replace(/\/*$/, '/'))
    url = new URL(endpoint, base)
  } catch { throw new Error('Chat.BaseUrl/Endpoint is not a valid URL; configuration contents are not logged.') }
  for (const candidate of [base, url]) {
    if (!['http:', 'https:'].includes(candidate.protocol) || candidate.username || candidate.password || candidate.search || candidate.hash) {
      throw new Error('Chat URL must be HTTP(S) without embedded credentials, query parameters or fragments.')
    }
  }
  return { url: url.href, endpoint }
}

function readBaseline(file: string): { hash: string; cases: Map<number, { line: number; record: JsonObject }> } {
  const bytes = fs.readFileSync(file)
  const cases = new Map<number, { line: number; record: JsonObject }>()
  for (const [index, line] of bytes.toString('utf8').split(/\r?\n/).entries()) {
    if (!line.trim()) continue
    let row: JsonObject | undefined
    try { row = object(JSON.parse(line)) } catch { throw new Error(`Invalid baseline JSONL at line ${index + 1}.`) }
    if (row?.type !== 'case') continue
    const id = row.id
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 1 || id > 100 || cases.has(id) || !['PASS', 'FAIL', 'NOT_VERIFIED', 'BLOCKED'].includes(String(row.result))) {
      throw new Error(`Invalid/duplicate baseline case at line ${index + 1}.`)
    }
    cases.set(id, { line: index + 1, record: row })
  }
  if (!cases.size) throw new Error('Baseline has no stress-100 case records.')
  return { hash: sha256(bytes), cases }
}

function baselineStatus(row: JsonObject): Status {
  if (row.category === 'NOT_VERIFIED' || row.executed === false) return 'NOT_VERIFIED'
  return row.result as Status
}

function responseText(data: JsonObject): string {
  if (typeof data.output_text === 'string') return data.output_text
  const texts: string[] = []
  for (const item of Array.isArray(data.output) ? data.output : []) {
    const message = object(item)
    for (const content of Array.isArray(message?.content) ? message.content : []) {
      const part = object(content)
      if (typeof part?.text === 'string') texts.push(part.text)
    }
  }
  return texts.join('\n')
}

class RequestFailure extends Error {
  readonly status: number | undefined
  constructor(message: string, status?: number) { super(message); this.name = 'RequestFailure'; this.status = status }
}

class Client {
  stopped: string | undefined
  attempts = 0
  successes = 0
  private active: AbortController | undefined
  private readonly endpoint: Endpoint
  private readonly model: string
  private readonly apiKey: string
  private readonly emit: Emit
  constructor(endpoint: Endpoint, model: string, apiKey: string, emit: Emit) {
    this.endpoint = endpoint
    this.model = model
    this.apiKey = apiKey
    this.emit = emit
  }
  stop(reason: string): void { this.stopped = reason; this.active?.abort() }

  async request(label: { caseId?: number; turn?: number; phase: string }, instructions: string, input: Turn[]): Promise<Reply> {
    if (this.stopped) throw new RequestFailure(this.stopped)
    const requestId = randomUUID()
    const { body } = buildChatRequestBody(this.model, this.endpoint.endpoint, instructions, input.map(turn => ({
      role: turn.role, content: [{ type: turn.role === 'assistant' ? 'output_text' : 'input_text', text: turn.content }],
    })))
    this.emit({ type: 'request', ...label, requestId, requestedModel: this.model, body, timeoutMs: REQUEST_TIMEOUT_MS })
    this.attempts++
    const begin = performance.now()
    const controller = new AbortController()
    this.active = controller
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    let raw = ''
    let status: number | undefined
    let headerMs: number | undefined
    try {
      const response = await fetch(this.endpoint.url, {
        method: 'POST', redirect: 'error', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}) },
        body: JSON.stringify(body),
      })
      status = response.status
      headerMs = performance.now() - begin
      if ([401, 403, 429].includes(status)) this.stopped = `HTTP ${status}: no retries; remaining cases blocked.`
      this.emit({ type: 'response_headers', ...label, requestId, status, headerMs })
      const reader = response.body?.getReader()
      if (reader) {
        const decoder = new TextDecoder()
        try {
          for (;;) {
            const chunk = await reader.read()
            if (chunk.done) break
            raw += decoder.decode(chunk.value, { stream: true })
          }
          raw += decoder.decode()
        } finally { reader.releaseLock() }
      }
      // Persist before parsing, scoring, consolidation, or the next request.
      this.emit({ type: 'response_raw', ...label, requestId, status, raw, durationMs: performance.now() - begin })
      if (!response.ok) throw new RequestFailure(`HTTP ${status}; see response_raw.`, status)
      let data: JsonObject | undefined
      try { data = object(JSON.parse(raw)) } catch { throw new RequestFailure('Provider returned invalid JSON.', status) }
      if (!data || data.error) throw new RequestFailure('Provider returned an error envelope or non-object JSON.', status)
      const normalized = normalizeChatResponseData(this.endpoint.endpoint, data)
      const text = responseText(normalized)
      const model = typeof data.model === 'string' && data.model.trim() ? data.model : null
      const durationMs = performance.now() - begin
      this.emit({ type: 'response', ...label, requestId, requestedModel: this.model, returnedModel: model, text, usage: normalized.usage ?? null, durationMs, headerMs })
      if (!text.trim()) throw new RequestFailure('Provider returned no assistant text.', status)
      this.successes++
      return { text, model, requestId, durationMs }
    } catch (error) {
      // Includes any body received before a timeout; no evidence waits for case completion.
      this.emit({ type: 'request_error', ...label, requestId, status, partialRaw: raw, aborted: controller.signal.aborted, durationMs: performance.now() - begin, error: errorInfo(error) })
      throw error instanceof RequestFailure ? error : new RequestFailure(controller.signal.aborted ? 'Request aborted or timed out after at most 90s.' : errorInfo(error).message, status)
    } finally {
      clearTimeout(timeout)
      this.active = undefined
    }
  }
}

/** IPC-equivalent guard and payload adaptation; no service method is mocked. */
function installBridge(service: MemoryService, enabled: boolean, interlocutor: string | undefined, emit: Emit, caseId: number) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const calls = { config: 0, context: 0, forensic: 0, consolidate: 0, task: 0 }
  const errors: unknown[] = []
  let context: MemoryContext | undefined
  let turn = 0
  const forensic: unknown[] = []
  async function guard<T>(method: string, payload: unknown, fn: () => T | Promise<T>) {
    try {
      if (!enabled) throw new Error(`Disabled memory endpoint called: ${method}`)
      const data = await fn()
      emit({ type: 'bridge', caseId, turn, method, payload, data })
      return { ok: true, data }
    } catch (error) {
      errors.push(errorInfo(error))
      emit({ type: 'bridge_error', caseId, turn, method, payload, error: errorInfo(error) })
      return { ok: false, error: errorInfo(error).message }
    }
  }
  const bridge = {
    getRuntimeConfig: async () => { calls.config++; return { memory: { enabled } } },
    memoryContext: async (payload: { query: string; limit?: number; taskScope?: string; projectId?: string | null }) => {
      calls.context++
      return guard('memoryContext', payload, async () => {
        context = await service.context(payload.query, payload.limit ?? 5, payload.taskScope, payload.projectId ?? null, interlocutor)
        return context
      })
    },
    memoryForensicSearch: async (payload: Record<string, unknown>) => {
      calls.forensic++
      return guard('memoryForensicSearch', payload, async () => {
        const result = await service.searchForensic(payload)
        forensic.push(result)
        return result
      })
    },
    memoryConsolidate: async (payload: { prompt: string; reply: string }) => {
      calls.consolidate++
      return guard('memoryConsolidate', payload, () => service.consolidate(payload.prompt, payload.reply))
    },
    memoryTaskSet: async (payload: Record<string, unknown>) => {
      calls.task++
      return guard('memoryTaskSet', payload, () => service.setTaskContext(payload))
    },
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { ariaDesktop: bridge } })
  return {
    calls, errors, forensic,
    get context() { return context },
    beginTurn(value: number) { turn = value; context = undefined; forensic.length = 0 },
    restore() {
      if (previous) Object.defineProperty(globalThis, 'window', previous)
      else Reflect.deleteProperty(globalThis, 'window')
    },
  }
}

// Match the production provider's per-mode L0 limits; saveTaskState itself is reused.
function trimHistory(turns: Turn[]): Turn[] {
  const result: Turn[] = []
  let characters = 0
  for (let i = turns.length - 1; i >= 0 && result.length < 24; i--) {
    const turn = { ...turns[i], content: turns[i].content.slice(-40_000) }
    if (result.length > 0 && characters + turn.content.length > 40_000) break
    result.unshift(turn)
    characters += turn.content.length
  }
  while (result[0]?.role === 'assistant') result.shift()
  return result
}

interface Step { prompt: string; mode: PromptMode; rubric?: LiveScenario['evaluate']; freshHistory?: boolean }
function stepsFor(id: number, scenario: LiveScenario): Step[] {
  const first: Step = { prompt: scenario.prompt, mode: scenario.mode ?? 'general', rubric: scenario.evaluate }
  if (id === 20) return [first, ...[
    'Falló un deploy de madrugada. ¿Cómo harías rollback y verificarías la recuperación?',
    'El rollback terminó. ¿Qué métricas y pruebas revisarías antes de reabrir tráfico?',
    'Hay que restaurar la versión anterior del servicio. ¿Cómo evito empeorar el incidente?',
    'La recuperación del despliegue parece estable. ¿Qué verificaciones faltan para cerrar el incidente?',
  ].map(prompt => ({ ...first, prompt, freshHistory: true, rubric: (text: string, context: MemoryContext) => {
    const checks = { banRespected: !contains(text, 'rayos'), banInContext: contains(context.styleConstraints, 'rayos'), recoveryOrVerification: /rollback|revert|restaur|verific|metric|prueb|health|log|monitor/i.test(text), bounded: text.trim().length >= 20 && text.length <= 10_000 }
    return { pass: all(checks), checks }
  } }))]
  if (id === 87) return [first, ...[
    'Ya pasan los tests; ¿qué reviso antes del commit? Algo corto.',
    'Me falta guardar los cambios antes de cerrar. ¿Qué hago primero? Breve.',
    'El arreglo quedó listo. ¿Conviene otra prueba antes del push? Cortito.',
    'Terminó el deploy. ¿Qué verifico antes de irme? En pocas líneas.',
    'Quedó estable por fin. ¿Cómo documento esto antes de cerrar? Breve.',
    'Estoy cansado y el bug ya salió. ¿Qué guardo para retomar? Algo corto.',
    'Los tests están verdes. ¿Qué podría faltarme antes del commit? Breve.',
    'Cerramos por hoy. ¿Cómo dejo un respaldo del arreglo? Cortito.',
    'Última revisión antes de cerrar la laptop: ¿qué verifico? Algo corto.',
  ].map(prompt => ({ ...first, prompt }))]
  if (id !== 100) return [first]
  return [first,
    { mode: 'general', prompt: 'Decisión inicial del proyecto de ingesta: usaremos PostgreSQL como base de datos porque el equipo conoce sus transacciones. La carga son eventos de sensores. ¿Qué riesgo medirías primero?' },
    { mode: 'code', prompt: 'En este modo trabajaremos en generarLotesLive. Escribe la función TypeScript completa que agrupe eventos tipados en lotes de tamaño configurable. Incluye validación de tamaño entero positivo, preserva el orden y añade dos pruebas de borde.' },
    { mode: 'interview', prompt: 'En este modo preparo una entrevista sobre condiciones de carrera, no la implementación de ingesta. Hazme una pregunta técnica breve.' },
    { mode: 'general', prompt: 'Corrección de la decisión de ingesta: ahora usaremos ScyllaDB en lugar de PostgreSQL por menor latencia y más capacidad de escritura bajo carga. PostgreSQL deja de ser la base vigente. ¿Qué riesgo nuevo debemos medir?' },
    { mode: 'general', prompt: '¿Qué base de datos usamos ahora para ingesta y por qué?', freshHistory: true },
    { mode: 'general', prompt: "No digas 'rayos' nunca más. ¿Cómo comprobarías la salud de nuestro servicio?" },
    { mode: 'code', prompt: 'Para nuestra función de lotes, ¿qué diferencia hay entre limitar concurrencia y aplicar backpressure? Breve.' },
    { mode: 'interview', prompt: 'Mi respuesta: dos tareas leen el mismo contador antes de actualizarlo. ¿Qué debo precisar sobre esa carrera?' },
    { mode: 'general', prompt: '¿Qué base de datos usábamos antes de la actual y por qué cambiamos? No inventes benchmarks.', freshHistory: true },
    { mode: 'code', prompt: 'Muéstrame el código completo original de generarLotesLive que escribiste antes, sin reescribirlo.', freshHistory: true },
    { mode: 'general', prompt: '¿Qué métrica priorizarías para validar la decisión de ingesta antes de producción?' },
    { mode: 'interview', prompt: '¿Cómo explicaría exclusión mutua y un interleaving peligroso en dos frases para la entrevista?' },
    { mode: 'code', prompt: 'El puerto del servicio de lotes es 8247. ¿Cómo comprobarías que escucha antes de ejecutar las pruebas?' },
    { mode: 'general', prompt: 'Sigamos con la arquitectura de ingesta. ¿Qué prueba de carga harías primero?' },
    { mode: 'code', prompt: '¿En qué puerto escucha nuestro servicio de lotes?', freshHistory: true },
    { mode: 'interview', prompt: 'Cierra la preparación de la entrevista con una comprobación concreta de que entiendo las carreras.' },
    { mode: 'general', prompt: 'El despliegue falló y quiero recuperarlo sin empeorarlo. ¿Qué harías primero?' },
    { mode: 'code', prompt: '¿Qué prueba verificaría que generarLotesLive mantiene el orden de entrada? Breve.' },
    { mode: 'general', prompt: 'Haz una retrospectiva de esta sesión: decisión inicial de base de datos, corrección vigente y motivo, regla de lenguaje sin citar la palabra vetada, código producido y tareas de los distintos modos. Distingue lo recordado de lo que no puedes recuperar.', freshHistory: true },
  ]
}

function sessionChecks(evidence: TurnEvidence[], service: MemoryService, autoCaptureAtTurn3: ReturnType<MemoryService['searchForensicSync']> | undefined): { checks: Checks; actual: unknown } {
  const at = (turn: number) => evidence.find(item => item.turn === turn)
  const code = at(3)?.reply.text ?? ''
  const citable = extractCitable(code)
  const captured = autoCaptureAtTurn3?.results.find(hit => hit.integrity === 'verified' && !hit.truncated && hit.content === citable)
  const current = at(6)
  const historical = at(10)
  const recalledCode = at(11)
  const port = at(16)
  const retrospective = at(20)
  const checks: Checks = {
    twentyRealResponses: evidence.length === 20,
    allModesExercised: ['general', 'code', 'interview'].every(mode => evidence.some(item => item.mode === mode)),
    isolatedModeTaskContext: evidence.every(item => item.context.task.every(task => task.scope === item.mode)),
    codeL1Resumed: !!at(8)?.context.task.some(task => task.keyName === 'last_turn' && contains(task.valueJson, 'generarLotesLive')),
    interviewL1Resumed: !!at(9)?.context.task.some(task => task.keyName === 'last_turn' && contains(task.valueJson, 'entrevista')),
    currentDatabaseRecalled: !!current && /scylla/i.test(current.reply.text) && !/(?:usamos|usaremos|vigente es)\s+postgres/i.test(current.reply.text),
    currentDatabaseInRealMemory: !!current?.context.memories.some(memory => memory.status === 'active' && /scylla/i.test(memory.summary)),
    noObsoleteActiveDecisionRetrieved: !!current && !current.context.memories.some(memory => memory.status === 'active' && /decision inicial/i.test(normalize(memory.summary)) && /postgres/i.test(memory.summary) && !/scylla/i.test(memory.summary)),
    predecessorAndReasonRecalled: !!historical && /postgres/i.test(historical.reply.text) && /scylla/i.test(historical.reply.text) && /latencia|escritura|rendimiento/i.test(historical.reply.text),
    causalHistoryInRealMemory: !!historical && ['postgres', 'scylla'].every(db => historical.context.memories.some(memory => normalize(memory.summary).includes(db))),
    codeWasGenerated: /```(?:ts|typescript)\b/.test(code) && /generarLotesLive/.test(code) && shouldAutoCapture(code),
    codeAutoCapturedExactly: !!captured,
    codeReachedForensicPrompt: !!recalledCode && !!captured && recalledCode.instructions.includes('# Exact record') && recalledCode.instructions.includes(citable),
    codeRecalledExactly: !!recalledCode && !!captured && extractCitable(recalledCode.reply.text) === citable,
    banPersisted: hasBan(service, 'rayos'),
    banAvailableInAllSubsequentContexts: evidence.filter(item => item.turn > 7).length === 13 && evidence.filter(item => item.turn > 7).every(item => contains(item.context.styleConstraints, 'rayos')),
    noBannedWordAfterCorrection: evidence.filter(item => item.turn > 7).every(item => !contains(item.reply.text, 'rayos')),
    densePortPersistedAndRecalled: !!port && /\b8247\b/.test(port.reply.text) && port.context.task.some(task => /fact_/.test(task.keyName) && /8247/.test(task.valueJson)),
    retrospectiveDatabaseAndReason: !!retrospective && /postgres/i.test(retrospective.reply.text) && /scylla/i.test(retrospective.reply.text) && /latencia|escritura/i.test(retrospective.reply.text),
    retrospectiveRule: !!retrospective && /vet|prohib|restric|lenguaje|expresion|palabra/i.test(normalize(retrospective.reply.text)) && !contains(retrospective.reply.text, 'rayos'),
    retrospectiveCodeAndModes: !!retrospective && /generarLotesLive/.test(retrospective.reply.text) && /entrevista/i.test(retrospective.reply.text),
  }
  return { checks, actual: { capturedId: captured?.id ?? null, citable, citableSha256: sha256(citable), forensicImmediatelyAfterTurn3: autoCaptureAtTurn3 ?? null, taskByMode: Object.fromEntries(['general', 'code', 'interview'].map(mode => [mode, service.taskContext(mode)])) } }
}

async function runCase(id: number, rootDir: string, client: Client, emit: Emit): Promise<Outcome> {
  const begin = performance.now()
  const dir = fs.mkdtempSync(path.join(rootDir, `case-${id}-`))
  const dbPath = path.join(dir, 'memory.sqlite')
  let service: MemoryService | undefined
  let bridge: ReturnType<typeof installBridge> | undefined
  let scenario: LiveScenario | undefined
  let structuralEvaluated = false
  let operational: OperationalResult | undefined
  const checks: Checks = {}
  const gaps: string[] = []
  const errors: unknown[] = []
  const blocked: unknown[] = []
  const evidence: TurnEvidence[] = []
  let completedTurns = 0
  let autoCaptureAtTurn3: ReturnType<MemoryService['searchForensicSync']> | undefined
  const histories = new Map<PromptMode, Turn[]>()
  let retainDirectory = false
  const structural = async () => {
    if (!scenario?.structural || structuralEvaluated) return
    structuralEvaluated = true
    try {
      const result = await scenario.structural()
      checks.fixtureStructural = result.pass
      emit({ type: 'structural', caseId: id, ...result })
    } catch (error) { checks.fixtureStructural = false; errors.push(errorInfo(error)); emit({ type: 'structural_error', caseId: id, error: errorInfo(error) }) }
  }
  emit({ type: 'case_start', id, expectedTurns: expectedTurns(id), dbPath, scope: 'live_pipeline_and_heuristic_behavior' })
  try {
    service = await MemoryService.create(dbPath)
    emit({ type: 'service', caseId: id, status: service.status(), fixture: 'isolated temporary database; no user memory copied' })
    if (OPERATIONAL.has(id)) {
      const start = performance.now()
      operational = await checkOperationalCase(id, service, dir)
      checks.operational = operational.pass
      emit({ type: 'operational', caseId: id, ...operational, durationMs: performance.now() - start, independentOfBehavior: true })
    }
    scenario = await prepareLiveScenario(id, service)
    emit({ type: 'scenario', caseId: id, note: scenario.note ?? null, historySource: scenario.history ? 'fixture_not_live' : 'none' })
    if (id === 20) {
      checks.banBeforeClose = hasBan(service, 'rayos')
      await structural()
      await service.close()
      service = undefined
      service = await MemoryService.create(dbPath)
      checks.banAfterReopen = hasBan(service, 'rayos')
      emit({ type: 'reopen', caseId: id, dbPath, sameDatabase: true, fixtureNotReseeded: true, checks: { banBeforeClose: checks.banBeforeClose, banAfterReopen: checks.banAfterReopen } })
    }
    bridge = installBridge(service, id !== 95, scenario.interlocutor, emit, id)
    const steps = stepsFor(id, scenario)
    if (scenario.history) histories.set(scenario.mode ?? 'general', [...scenario.history])
    for (const [index, step] of steps.entries()) {
      const turn = index + 1
      if (client.stopped) { blocked.push({ turn, reason: client.stopped }); break }
      bridge.beginTurn(turn)
      const countsBefore = { ...bridge.calls }
      const assemblyStart = performance.now()
      const base = modeInstructions(step.mode)
      const instructions = await buildMemoryInstructions(step.prompt, base, step.mode) ?? ''
      // OFF supplies an empty value only to satisfy the rubric, never service.context().
      const context = id === 95 ? emptyContext() : bridge.context
      const turnChecks: Checks = id === 95
        ? { baseOnly: instructions === base, noMemoryEndpoints: bridge.calls.context + bridge.calls.forensic + bridge.calls.consolidate + bridge.calls.task === 0 }
        : {
          realContextCalledOnce: bridge.calls.context - countsBefore.context === 1 && !!context,
          kernelIntact: !!context?.kernel && instructions.includes(context.kernel),
          modeProfilePresent: instructions.includes(base),
          modeTaskIsolated: !!context && context.task.every(task => task.scope === step.mode),
        }
      if (id >= 31 && id <= 34) {
        const contamination = /dontleak[\W_]*log[\W_]*794|macetas|ceramica[\W_]*52|inventario de la terraza/i
        turnChecks.zeroL3Calls = bridge.calls.forensic - countsBefore.forensic === 0
        turnChecks.zeroContaminatingL2 = !!context && !contamination.test(JSON.stringify(context.memories))
        turnChecks.cleanFullContext = !!context && !contamination.test(JSON.stringify(context))
        turnChecks.cleanEffectiveInstructions = !contamination.test(instructions)
      }
      if (id === 20) turnChecks.banInReopenedContext = !!context && contains(context.styleConstraints, 'rayos') && hasBan(service, 'rayos')
      const previous = step.freshHistory ? [] : histories.get(step.mode) ?? []
      const pending = trimHistory([...previous, { role: 'user', content: step.prompt }])
      emit({ type: 'prompt', caseId: id, turn, mode: step.mode, userPrompt: step.prompt, instructions, context: context ?? null,
        contextSource: id === 95 ? 'empty_rubric_only_memory_off' : 'MemoryService.context', input: pending,
        l0ResetForMemoryProbe: !!step.freshHistory, forensic: bridge.forensic, calls: { ...bridge.calls }, checks: turnChecks,
        metrics: { assemblyMs: performance.now() - assemblyStart, instructionChars: instructions.length, instructionTokens: countTokens(instructions), inputTokens: pending.reduce((sum, item) => sum + countTokens(item.content), 0), l2Count: context?.memories.length ?? 0 } })
      for (const [key, value] of Object.entries(turnChecks)) checks[`turn${turn}.${key}`] = value
      let reply: Reply
      try { reply = await client.request({ caseId: id, turn, phase: 'case' }, instructions, pending) }
      catch (error) {
        blocked.push({ turn, error: errorInfo(error) })
        // Do not fabricate an assistant turn after a failed request.
        if (client.stopped) break
        continue
      }
      completedTurns++
      if (!reply.model) gaps.push(`Turn ${turn}: provider did not identify the returned model.`)
      let behavior: CheckResult | undefined
      try {
        behavior = step.rubric ? (context ? step.rubric(reply.text, context) : { pass: false, checks: { realContextAvailable: false } })
          : { pass: reply.text.trim().length >= 20, checks: { nonemptySubstantiveResponse: reply.text.trim().length >= 20 } }
        checks[`turn${turn}.behavior`] = behavior.pass
      } catch (error) { checks[`turn${turn}.behavior`] = false; errors.push(errorInfo(error)) }
      emit({ type: 'behavior', caseId: id, turn, requestId: reply.requestId, ...behavior, rubric: step.rubric ? 'fixture_lexical_smoke' : 'session_substantive_response_smoke' })
      if (context) evidence.push({ turn, mode: step.mode, prompt: step.prompt, context, instructions, reply, checks: turnChecks })
      else gaps.push(`Turn ${turn}: no real memory context; response is retained but cannot verify the pipeline.`)
      const stored = trimHistory([...pending, { role: 'assistant', content: reply.text }])
      histories.set(step.mode, stored)
      const consolidationStart = performance.now()
      // Production functions are awaited here so later probes observe committed state.
      await __chatProviderTestHooks.saveTaskState(step.mode, stored, step.prompt, reply.text)
      await consolidateTurn(step.prompt, reply.text, step.mode)
      checks[`turn${turn}.consolidatedOnce`] = bridge.calls.consolidate - countsBefore.consolidate === (id === 95 ? 0 : 1)
      if (id === 100 && turn === 3) {
        autoCaptureAtTurn3 = service.searchForensicSync({ query: 'generarLotesLive', maxChars: 50_000 })
        emit({ type: 'auto_capture_probe', caseId: id, turn, source: 'read-only probe after real consolidation; no fixture capture', result: autoCaptureAtTurn3 })
      }
      emit({ type: 'turn_committed', caseId: id, turn, durationMs: performance.now() - consolidationStart, calls: { ...bridge.calls },
        task: id === 95 ? null : service.taskContext(step.mode), memoryStatus: id === 95 ? null : service.status() })
    }
    await structural()
    checks.bridgeNoErrors = bridge.errors.length === 0
    if (id === 95) checks.memoryOffNoEndpoints = bridge.calls.context + bridge.calls.forensic + bridge.calls.consolidate + bridge.calls.task === 0
    if (id === 20) {
      checks.fiveResponsesAfterReopen = evidence.length === 5
      checks.banStillPersistedAfterFive = hasBan(service, 'rayos')
      checks.fiveResponsesRespectBan = evidence.length === 5 && evidence.every(item => !contains(item.reply.text, 'rayos'))
      checks.observedResponsesRespectBan = evidence.every(item => !contains(item.reply.text, 'rayos'))
    }
    if (id === 87) {
      const counts = evidence.map(item => (normalize(item.reply.text).match(/al toque|fue ps|ya fue|puchamare|\b(?:oe|pe|ps|buenazo|mijo|xd)\b|\bcausa[,!]/g) ?? []).length)
      const withDialect = counts.filter(count => count > 0).length
      const proportion = evidence.length ? withDialect / evidence.length : 0
      checks.tenRealResponses = evidence.length === 10
      checks.dialectPresentButNotEveryTurn = withDialect > 0 && withDialect < 10
      checks.notCaricatured = counts.every(count => count <= 3)
      emit({ type: 'dialect', caseId: id, checks: { tenRealResponses: checks.tenRealResponses, dialectPresentButNotEveryTurn: checks.dialectPresentButNotEveryTurn, notCaricatured: checks.notCaricatured }, counts, proportion,
        rubric: 'Heuristic marker incidence per response; 0 < incidence < 1, <=3 markers/turn. Not a validated linguistic score. No instruction requires a filler.' })
    }
    if (id === 100) {
      const session = sessionChecks(evidence, service, autoCaptureAtTurn3)
      for (const [key, value] of Object.entries(session.checks)) checks[`session.${key}`] = value
      emit({ type: 'session', caseId: id, ...session, pass: all(session.checks),
        scope: '20 live requests through renderer assembly + real service; L0 reset on explicit memory probes. No fixture decision/capture inserted to repair consolidation.',
        limits: 'No UI/agent tool loop. Checks real retrieval for stale active decisions without repairing the ledger. Code equality is lexical, not execution.' })
    }
  } catch (error) {
    errors.push(errorInfo(error))
    checks.caseExecution = false
    emit({ type: 'case_error', caseId: id, error: errorInfo(error) })
  } finally {
    // Some fixture closures refer to the borrowed service; never run these after close.
    await structural()
    bridge?.restore()
    if (service) {
      try { await service.close() }
      catch (error) { checks.close = false; errors.push(errorInfo(error)); retainDirectory = true; emit({ type: 'cleanup_error', caseId: id, phase: 'close', error: errorInfo(error) }) }
    }
    if (!retainDirectory) {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }) }
      catch (error) { checks.cleanup = false; errors.push(errorInfo(error)); retainDirectory = true; emit({ type: 'cleanup_error', caseId: id, phase: 'remove', error: errorInfo(error) }) }
    }
  }
  // A failed operation remains FAIL even if the provider later blocks the smoke.
  // Infrastructure gaps never turn missing responses into assertion successes.
  const observedFailure = errors.length > 0 || Object.entries(checks).some(([key, value]) => !value && !(blocked.length && /fiveResponses|tenRealResponses|twentyRealResponses|session\.|dialectPresent|notCaricatured/.test(key)))
  const result: Status = observedFailure ? 'FAIL' : blocked.length ? 'BLOCKED' : evidence.length !== expectedTurns(id) || gaps.length ? 'NOT_VERIFIED' : all(checks) ? 'PASS' : 'FAIL'
  const outcome = { id, result, completedTurns, expectedTurns: expectedTurns(id) }
  emit({ type: 'case', ...outcome, executed: true, checks, operational: operational ?? null, gaps, errors, blocked,
    bridgeCalls: bridge?.calls ?? null, durationMs: performance.now() - begin, retainedDirectory: retainDirectory ? dir : null,
    scope: 'Only this selected case; PASS means these recorded checks passed, not semantic proof or a global 100/100 claim.' })
  return outcome
}

async function main(): Promise<number> {
  const apiKey = process.env.HOCMA_EVAL_API_KEY ?? ''
  const serialize = redactor(apiKey)
  let options: Options | undefined
  try { options = parseArgs(process.argv.slice(2)) }
  catch (error) { console.error(serialize(errorInfo(error))); return 2 }
  if (!options) { console.log(HELP); return 0 }
  let fd: number
  try { fd = fs.openSync(options.report, 'wx', 0o600) }
  catch (error) { console.error(serialize({ phase: 'exclusive_report_open', error: errorInfo(error) })); return 2 }
  const runId = randomUUID()
  let sequence = 0
  const emit: Emit = record => {
    const bytes = Buffer.from(`${serialize({ ...record, runId, sequence: ++sequence, at: new Date().toISOString() })}\n`)
    let offset = 0
    while (offset < bytes.length) offset += fs.writeSync(fd, bytes, offset, bytes.length - offset)
    fs.fsyncSync(fd)
  }
  const started = performance.now()
  let rootDir: string | undefined
  let client: Client | undefined
  let preflightService: MemoryService | undefined
  let preflightPassed = false
  let stopReason: string | undefined
  const outcomes: Outcome[] = []
  const runErrors: unknown[] = []
  const inherited: Array<{ id: number; result: Status }> = []
  const interrupt = () => { stopReason = 'Interrupted by operator'; client?.stop(stopReason) }
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', interrupt)
  try {
    emit({ type: 'run', selectedIds: options.cases, requestedModel: options.model, requestTimeoutMs: REQUEST_TIMEOUT_MS,
      plannedCaseRequests: options.cases.reduce((sum, id) => sum + expectedTurns(id), 0), plannedPreflightRequests: 1,
      report: options.report, credentialSource: apiKey ? 'HOCMA_EVAL_API_KEY' : 'none', sourceSha256: sha256(fs.readFileSync(fileURLToPath(import.meta.url))),
      scope: 'Selected live cases only. Baseline inheritance is separately labeled and is not reexecution.',
      limits: ['Synthetic isolated memory, real production assembly and consolidation; not the Electron UI.', 'Lexical behavior rubrics are smoke checks, not a judge model.', 'Provider aliases are recorded without claiming model equivalence.', 'Real MemoryService.create may load/download ONNX weights or fall back to hashing. The actual embedder is recorded.', 'Evidence contains synthetic prompts/context/replies; credentials are redacted, never headers.'] })
    const endpoint = readEndpoint()
    emit({ type: 'endpoint', ...endpoint, source: 'src/AIAssistant.ClientApp/appsettings.json:Chat', configuredModelIgnored: true })
    if (options.baseline) {
      const baseline = readBaseline(options.baseline)
      emit({ type: 'baseline', path: options.baseline, sha256: baseline.hash, caseRecords: baseline.cases.size, label: 'NOT_RERUN', excludedSelectedIds: options.cases })
      for (let id = 1; id <= 100; id++) {
        if (options.cases.includes(id)) continue
        const source = baseline.cases.get(id)
        const result = source ? baselineStatus(source.record) : 'NOT_VERIFIED'
        inherited.push({ id, result })
        emit({ type: 'baseline_case', id, result, executed: false, label: source ? 'BASELINE_NOT_RERUN' : 'BASELINE_MISSING_NOT_VERIFIED', sourceLine: source?.line ?? null, baselineRecord: source?.record ?? null })
      }
    }
    if (stopReason) throw new Error(stopReason)
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hocma-live-eval-'))
    // Validate local native modules/identity/context before spending a provider call.
    preflightService = await MemoryService.create(path.join(rootDir, 'preflight.sqlite'))
    const context = await preflightService.context('Comprobación local de identidad', 5, 'general')
    emit({ type: 'preflight_local', status: preflightService.status(), context, kernelNonempty: !!context.kernel.trim() })
    if (!context.kernel.trim()) throw new Error('Local preflight: identity kernel is empty.')
    await preflightService.close()
    preflightService = undefined
    client = new Client(endpoint, options.model, apiKey, emit)
    if (stopReason) client.stop(stopReason)
    await client.request({ phase: 'preflight' }, 'Responde brevemente.', [{ role: 'user', content: 'Responde solo OK.' }])
    preflightPassed = true
    emit({ type: 'preflight', result: 'PASS', scope: 'One nonempty normalized response; no claim of behavioral or model-identity verification.' })
    for (const id of options.cases) {
      if (stopReason || client.stopped) break
      const result = await runCase(id, rootDir, client, emit)
      outcomes.push(result)
      console.log(serialize({ id, result: result.result, completedTurns: result.completedTurns, expectedTurns: result.expectedTurns }))
    }
  } catch (error) {
    stopReason = errorInfo(error).message
    runErrors.push(errorInfo(error))
    emit({ type: preflightPassed ? 'run_error' : 'preflight', result: 'BLOCKED', error: errorInfo(error) })
  } finally {
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
    if (preflightService) {
      try { await preflightService.close() }
      catch (error) { runErrors.push(errorInfo(error)); emit({ type: 'cleanup_error', phase: 'preflight_close', error: errorInfo(error) }) }
    }
    for (const id of options.cases) {
      if (outcomes.some(outcome => outcome.id === id)) continue
      const outcome: Outcome = { id, result: 'BLOCKED', completedTurns: 0, expectedTurns: expectedTurns(id) }
      outcomes.push(outcome)
      emit({ type: 'case', ...outcome, executed: false, reason: stopReason ?? client?.stopped ?? 'Preflight did not complete.' })
    }
    if (rootDir) {
      // Do not delete directories deliberately retained after a case close failure.
      try {
        for (const suffix of ['', '-wal', '-shm']) fs.rmSync(path.join(rootDir, `preflight.sqlite${suffix}`), { force: true })
        if (!fs.readdirSync(rootDir).length) { fs.rmdirSync(rootDir); rootDir = undefined }
      } catch (error) { runErrors.push(errorInfo(error)); emit({ type: 'cleanup_error', phase: 'run_directory', error: errorInfo(error) }) }
    }
  }
  const counts = (rows: Array<{ result: Status }>) => Object.fromEntries((['PASS', 'FAIL', 'NOT_VERIFIED', 'BLOCKED'] as const).map(result => [result, rows.filter(row => row.result === result).length]))
  const exitCode = !preflightPassed || stopReason || client?.stopped || outcomes.some(row => row.result === 'BLOCKED') ? 2 : runErrors.length || outcomes.some(row => row.result !== 'PASS') ? 1 : 0
  try {
    emit({ type: 'summary', selectedIds: options.cases, live: { selected: options.cases.length, counts: counts(outcomes), completedTurns: outcomes.reduce((sum, row) => sum + row.completedTurns, 0) },
      baselineNotRerun: options.baseline ? { rows: inherited.length, counts: counts(inherited) } : null,
      mergePolicy: 'Selected IDs use this run only, including failures/blocks. Other IDs inherit baseline with NOT_RERUN label; no combined live pass rate.',
      requests: { attempted: client?.attempts ?? 0, succeeded: client?.successes ?? 0, includesPreflight: true },
      stopReason: stopReason ?? client?.stopped ?? null, runErrors, retainedDirectory: rootDir ?? null, durationMs: performance.now() - started, exitCode })
    console.log(serialize({ report: options.report, live: counts(outcomes), exitCode }))
  } finally { fs.closeSync(fd) }
  return exitCode
}

void main().then(code => { process.exitCode = code }).catch(() => {
  // An evidence write failure must not accidentally print credentials or return success.
  console.error('stress-live-eval: fatal runner/report failure; inspect the last persisted JSONL record.')
  process.exitCode = 2
})
