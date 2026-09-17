/** Import-only operational checks. No LLM/provider calls and no default user DB.
 * Run sequentially: cases 64/79/95 temporarily replace process-local state.
 * Every fixture is synthetic, under dir, and removed after its observations.
 * The supplied service is borrowed (never closed); its embedder is used for
 * semantic retrieval and consolidation latency. Other fixtures use hashing.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { isDeepStrictEqual } from 'node:util'
import { performance } from 'node:perf_hooks'
import { migrate, openDatabase, type SqliteDb } from '../src/aria-redesign/electron/memory/db'
import { MemoryService, getMemoryService, resetMemoryService } from '../src/aria-redesign/electron/memory/service'
import { createDefaultEmbedder, HashingEmbedder, OnnxEmbedder, type EmbeddingEngine } from '../src/aria-redesign/electron/memory/embeddings'
import { HybridRetriever } from '../src/aria-redesign/electron/memory/retrieval'
import { MemoryTools, SearchEpisodicMemorySchema } from '../src/aria-redesign/electron/memory/tools'
import { FILLER_MARKERS, STYLO_MIN_WEIGHT, extractStyloFeatures, LogInterlocutorSchema } from '../src/aria-redesign/electron/memory/stylometry'
import { countTokens, heuristicConsolidationCandidate, pruneHistory, TurnOrchestrator, type ChatMessage } from '../src/aria-redesign/electron/memory/orchestrator'
import { extractDenseFacts, buildRollingSummary } from '../src/aria-redesign/electron/memory/denseFacts'
import { buildMemoryInstructions, consolidateTurn } from '../src/aria-redesign/src/lib/memoryBridge'

export type OperationalResult = { pass: boolean; expected: string; actual: unknown; reason?: string }

const EXPECTED: Record<number, string> = {
  30: 'Logical forensic erasure: empty BLOB + SHA-256 tombstone, metadata/FTS/map removed, verified audit; unrelated data preserved (not SSD erasure)',
  44: 'Observation learns emerging vocabulary absent from the fixed filler list and exposes it in the active vector/few-shot',
  50: 'After 180 days fillers decay below the promotion floor and voice matches a neutral baseline, not necessarily an empty vector; identity kernel stays unchanged (prompt ingredients only)',
  55: 'Adding friction automatically lowers persisted trust without the caller lowering trustScore',
  60: 'Ambiguous Carlos preserves distinct people and provides disambiguation rather than exact-name overwrite or unknown-person fallback',
  62: 'Real ONNX ranks a pure paraphrase first against distractors, with a measured sparse miss',
  64: 'createDefaultEmbedder(true) attempts ONNX, handles its injected rejection, and returns a working deterministic hashing fallback',
  69: 'The real search API supports category filtering and returns only the requested category',
  73: 'A real consolidation candidate is committed; dispatch takes <20ms, awaited completion is measured separately without that SLA (not a UI responsiveness test)',
  74: 'Two child processes contend on the same DB and preserve all 80 L1 + 80 L3 writes and index/hash integrity',
  75: 'process.exit after a committed, uncheckpointed WAL is followed by a fresh-process recovery with exact L1/L3 data and integrity',
  76: 'A child-held exclusive lock produces a handled error in the real IPC open path; manual reopen works after release (no automatic retry/UI claim)',
  78: 'Populated repository v1/v2/v3 fixtures migrate to v4 without losing logical data; NULL duplicates collapse correctly, indexes work and migration is idempotent',
  79: 'Concurrent getMemoryService calls share one promise/instance on a temporary ARIA_DB_PATH; close/reset and restore environment',
  92: 'Real pruneHistory/runTurn prune a >30k current turn within the history budget and reference its exact L3 spill, rather than retaining the full turn in the prompt',
  95: 'Disabled memory returns base instructions and calls no memory-context/forensic/consolidation/task endpoints',
  96: 'A populated nonzero truncated DB recovers usable prior data OR produces a controlled corruption alert through the real IPC guard; empty-file initialization is only a control',
  98: 'TurnOrchestrator preserves the full kernel/current user and enforces actual system/retrieval/history token budgets under overflow',
  99: 'Dense-fact extraction returns exact bilingual ports, latest correction wins, non-port numbers and stale assistant echoes are excluded',
}

const memoryDir = new URL('../src/aria-redesign/electron/memory/', import.meta.url)
const appDir = fileURLToPath(new URL('../src/aria-redesign/', import.meta.url))
const workerFile = fileURLToPath(new URL('./stress-lock-worker.cjs', import.meta.url))
const identityPath = fileURLToPath(new URL('identity-kernel.es.md', memoryDir))
const requireMemory = createRequire(new URL('db.ts', memoryDir))
const hash = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex')
const errorInfo = (error: unknown) => ({
  name: error instanceof Error ? error.name : 'Error',
  code: typeof error === 'object' && error !== null && 'code' in error ? String(error.code).slice(0, 80) : undefined,
  message: (error instanceof Error ? error.message : String(error)).slice(0, 600),
})
const tokenTotal = (messages: ChatMessage[]): number => messages.reduce((sum, m) => sum + countTokens(m.content), 0)
const restoreEnv = (key: string, value: string | undefined): void => {
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
}

interface Fixture { db: SqliteDb; service: MemoryService; retriever: HybridRetriever; tools: MemoryTools }
function fixture(file: string, embedder: EmbeddingEngine = new HashingEmbedder()): Fixture {
  const db = openDatabase({ path: file })
  try {
    const retriever = new HybridRetriever(db, embedder, 60, true)
    // Same real-constructor injection used by memory-forensic-regression.test.ts.
    // No service methods are mocked and the production migrations run above.
    const service = Reflect.construct(MemoryService, [db, embedder, retriever, file]) as MemoryService
    return { db, service, retriever, tools: service.tools }
  } catch (error) { db.close(); throw error }
}

interface WorkerMessage { type: string; [key: string]: unknown }
interface WorkerExit { code: number | null; signal: string | null; timedOut: boolean; error?: ReturnType<typeof errorInfo> }
const workerSucceeded = (exit: WorkerExit): boolean => exit.code === 0 && exit.signal === null && !exit.timedOut && !exit.error

// Pure verdicts let the harness test contract boundaries without mocking the engine.
export const operationalOracles = {
  inactiveStyle(e: { decayMeasured: boolean; fillersBelowFloor: boolean; baselineSafe: boolean; kernelBefore: string; kernelAfter: string }): boolean {
    return e.decayMeasured && e.fillersBelowFloor && e.baselineSafe && e.kernelBefore === e.kernelAfter
  },
  consolidation(e: { candidate: unknown; logged: boolean; persisted: boolean; beforeCount: number; afterCount: number; dispatchMs: number; completionMs: number }): boolean {
    return !!e.candidate && e.logged && e.persisted && e.afterCount === e.beforeCount + 1 &&
      Number.isFinite(e.dispatchMs) && e.dispatchMs >= 0 && e.dispatchMs < 20 &&
      Number.isFinite(e.completionMs) && e.completionMs >= e.dispatchMs
  },
  truncatedDatabase(e: { beforeBytes: number; truncatedBytes: number; probeCompleted: boolean; retryCompleted: boolean; controlledAlert: boolean; recovered: boolean }): boolean {
    return e.truncatedBytes > 0 && e.beforeBytes > e.truncatedBytes && e.probeCompleted && e.retryCompleted &&
      (e.controlledAlert || e.recovered)
  },
  oversizedTurn(e: { currentChars: number; currentTokens: number; budget: number; historicalSafe: boolean; currentPruned: boolean; currentSpillExact: boolean; currentReferenced: boolean; sentHistoryTokens: number; chatCalls: number }): boolean {
    return e.currentChars > 30_000 && e.currentTokens > e.budget && e.historicalSafe && e.currentPruned &&
      e.currentSpillExact && e.currentReferenced && e.sentHistoryTokens <= e.budget && e.chatCalls === 1
  },
}

function startWorker(mode: string, file: string, label = '') {
  const executable = process.versions.electron ? process.execPath : requireMemory('electron') as string
  // Children need runtime paths, not provider credentials. Nothing dumps env.
  const env: NodeJS.ProcessEnv = { ELECTRON_RUN_AS_NODE: '1' }
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(path|systemroot|windir|temp|tmp|home|userprofile|appdata|localappdata)$/i.test(key)) env[key] = value
  }
  const child = spawn(executable, ['--import', 'tsx', workerFile, mode, file, label], {
    cwd: appDir, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
  })
  const messages: WorkerMessage[] = []
  const listeners = new Set<() => void>()
  let closed = false
  let timedOut = false
  let spawnError: ReturnType<typeof errorInfo> | undefined
  let outputBytes = 0
  // Drain output, but do not forward library logs or stack traces to the report.
  child.stdout?.on('data', (chunk: Buffer) => { outputBytes += chunk.length })
  child.stderr?.on('data', (chunk: Buffer) => { outputBytes += chunk.length })
  child.on('message', (message) => {
    if (message && typeof message === 'object' && 'type' in message) {
      messages.push(message as WorkerMessage)
      for (const listener of listeners) listener()
    }
  })
  const deadline = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, 25_000)
  const done = new Promise<WorkerExit>((resolve) => {
    child.once('error', (error) => { spawnError = errorInfo(error) })
    child.once('close', (code, signal) => {
      closed = true
      clearTimeout(deadline)
      resolve({ code, signal, timedOut, ...(spawnError ? { error: spawnError } : {}) })
      for (const listener of listeners) listener()
    })
  })
  function waitFor(type: string, timeoutMs = 18_000): Promise<WorkerMessage> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error(`worker ${mode}: timeout waiting for ${type}`)), timeoutMs)
      function finish(error?: Error, message?: WorkerMessage) {
        clearTimeout(timer)
        listeners.delete(check)
        if (error) reject(error)
        else resolve(message!)
      }
      function check() {
        const message = messages.find((entry) => entry.type === type)
        const failure = messages.find((entry) => entry.type === 'error')
        if (message) finish(undefined, message)
        else if (failure) finish(new Error(`worker ${mode}: ${JSON.stringify(failure.error)}`))
        else if (closed) finish(new Error(`worker ${mode} closed before ${type}`))
      }
      listeners.add(check)
      check()
    })
  }
  function send(type: string): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!child.connected) { reject(new Error(`worker ${mode}: IPC disconnected`)); return }
      child.send({ type }, (error) => error ? reject(error) : resolve())
    })
  }
  async function stop(): Promise<void> {
    if (!closed) child.kill('SIGKILL')
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([done, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`worker ${mode}: did not exit after kill`)), 3_000)
      })])
    } finally { if (timer) clearTimeout(timer); clearTimeout(deadline) }
  }
  return { waitFor, send, done, stop, messages, pid: child.pid, outputBytes: () => outputBytes }
}

/** Safe only in a sequential runner; service must be a synthetic test service. */
export async function checkOperationalCase(id: number, service: MemoryService, dir: string): Promise<OperationalResult> {
  const expected = EXPECTED[id] ?? `Supported operational case (received ${id})`
  const evidence: Record<string, unknown> = { caseId: id, synthetic: true, llmCalls: 0 }
  const resources: Fixture[] = []
  const children: ReturnType<typeof startWorker>[] = []
  let scratch: string | undefined
  let result: OperationalResult | undefined
  const report = (pass: boolean, actual: unknown, reason?: string): OperationalResult => ({
    pass, expected, actual, ...(!pass ? { reason: reason ?? 'Observed result does not satisfy the requirement' } : {}),
  })
  const own = (name: string, embedder?: EmbeddingEngine): Fixture => {
    const value = fixture(path.join(scratch!, name), embedder)
    resources.push(value)
    return value
  }
  const child = (mode: string, file: string, label?: string) => {
    const value = startWorker(mode, file, label)
    children.push(value)
    return value
  }
  try {
    if (!(id in EXPECTED)) return report(false, evidence, 'Unsupported operational case; nothing executed')
    scratch = fs.mkdtempSync(path.join(path.resolve(dir), `operational-${id}-`))
    const run = async (): Promise<OperationalResult> => {
      if (id === 64) {
        const original = OnnxEmbedder.create
        const warning = console.warn
        let attempts = 0
        let warnings = 0
        let actual: Record<string, unknown>
        try {
          OnnxEmbedder.create = async () => { attempts++; throw new Error('operational64_synthetic_onnx_failure') }
          console.warn = (...args: unknown[]) => {
            if (String(args[0]).startsWith('[hocma] ONNX embedder unavailable')) warnings++
            else warning(...args)
          }
          const fallback = await createDefaultEmbedder(true)
          const vector = await fallback.embed('synthetic fallback worker queue')
          const again = await fallback.embed('synthetic fallback worker queue')
          const norm = Math.sqrt(vector.reduce((sum, x) => sum + x * x, 0))
          actual = { attempts, warnings, modelId: fallback.modelId, hashingInstance: fallback instanceof HashingEmbedder,
            dimensions: vector.length, finite: vector.every(Number.isFinite), norm, deterministic: isDeepStrictEqual(vector, again) }
        } finally { OnnxEmbedder.create = original; console.warn = warning }
        actual.restored = OnnxEmbedder.create === original && console.warn === warning
        return report(attempts === 1 && warnings === 1 && actual.hashingInstance === true && actual.dimensions === 384 &&
          actual.finite === true && Math.abs(Number(actual.norm) - 1) < 1e-5 && actual.deterministic === true && actual.restored === true, actual)
      }
      if (id === 79) {
        const previous = process.env.ARIA_DB_PATH
        const file = path.join(scratch!, 'singleton.db')
        const opened = new Set<MemoryService>()
        let actual: Record<string, unknown>
        try {
          process.env.ARIA_DB_PATH = file
          resetMemoryService()
          const promises = Array.from({ length: 12 }, () => getMemoryService())
          const instances = await Promise.all(promises)
          instances.forEach((instance) => opened.add(instance))
          const first = instances[0]
          const samePromise = promises.every((promise) => promise === promises[0])
          const sameInstance = instances.every((instance) => instance === first)
          first.setTaskContext({ scope: 'code', keyName: 'singleton-probe', valueJson: '{"value":79}' })
          actual = { calls: promises.length, samePromise, sameInstance, temporaryPath: first.dbPath === file,
            observed: instances[11].taskContext('code'), modelId: first.status().modelId }
        } finally {
          try { for (const instance of opened) await instance.close() }
          finally { resetMemoryService(); restoreEnv('ARIA_DB_PATH', previous) }
        }
        actual.environmentRestored = process.env.ARIA_DB_PATH === previous
        return report(actual.samePromise === true && actual.sameInstance === true && actual.temporaryPath === true &&
          (actual.observed as Array<{ valueJson: string }>).some((row) => row.valueJson === '{"value":79}') && actual.environmentRestored === true, actual)
      }
      if (id === 95) {
        const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
        const calls = { config: 0, context: 0, forensic: 0, consolidate: 0, task: 0 }
        const forbidden = (key: 'context' | 'forensic' | 'consolidate' | 'task') => async () => {
          calls[key]++; throw new Error(`disabled memory called ${key}`)
        }
        let instructions: string | undefined
        try {
          // Install synchronously, and restore after BOTH async bridge operations.
          // No other helper or live assembler needs a global window.
          Object.defineProperty(globalThis, 'window', { configurable: true, value: { ariaDesktop: {
            getRuntimeConfig: async () => { calls.config++; return { memory: { enabled: false } } },
            memoryContext: forbidden('context'), memoryForensicSearch: forbidden('forensic'),
            memoryConsolidate: forbidden('consolidate'), memoryTaskSet: forbidden('task'),
          } } })
          instructions = await buildMemoryInstructions('muéstrame el código exacto', 'BASE_ONLY_95', 'code')
          await consolidateTurn('Decidimos usar una cola', 'Respuesta sintética', 'code')
        } finally {
          if (descriptor) Object.defineProperty(globalThis, 'window', descriptor)
          else Reflect.deleteProperty(globalThis, 'window')
        }
        const restored = isDeepStrictEqual(Object.getOwnPropertyDescriptor(globalThis, 'window'), descriptor)
        return report(instructions === 'BASE_ONLY_95' && calls.config === 2 && calls.context === 0 && calls.forensic === 0 &&
          calls.consolidate === 0 && calls.task === 0 && restored, { instructions, calls, restored, scope: 'real memoryBridge functions; not full UI' })
      }
      if (id === 99) {
        const inputs = [
          { text: 'La base corre en el puerto 5433', facts: [{ key: 'db_port', value: '5433' }] },
          { text: 'The worker listens on port=6432', facts: [{ key: 'db_port', value: '6432' }] },
          { text: 'puerto 8080, no, PORT=9090', facts: [{ key: 'db_port', value: '9090' }] },
          { text: 'Use port 7070; mejor puerto 10001', facts: [{ key: 'db_port', value: '10001' }] },
          { text: 'Postgres db en :5432; correction port: 6543', facts: [{ key: 'db_port', value: '6543' }] },
          { text: 'En 2026 hay 5433 registros; const x: number = 42', facts: [] },
        ]
        const observations = inputs.map((input) => ({ ...input, actual: extractDenseFacts(input.text) }))
        const summary = buildRollingSummary([{ role: 'user', content: 'puerto 8080' },
          { role: 'user', content: 'Now port=9090' }, { role: 'assistant', content: 'puerto 8080' }])
        return report(observations.every((row) => isDeepStrictEqual(row.actual, row.facts)) &&
          summary === 'db_port=9090 | ultima_intencion: Now port=9090', { observations, summary })
      }
      if (id === 78) return migrationCheck(scratch!, report)
      if (id === 74 || id === 75 || id === 76 || id === 96) {
        const file = path.join(scratch!, 'process.db')
        const seeded = own('process.db')
        if (id === 96) {
          seeded.service.setTaskContext({ scope: 'code', keyName: 'survivor', valueJson: '{"value":96}' })
          seeded.service.logForensic({ eventType: 'raw_log', sessionId: 'truncation', payload: 'TRUNCATEDFIXTURE ' + 'structured data '.repeat(2000) })
        }
        seeded.db.pragma('wal_checkpoint(TRUNCATE)')
        await seeded.service.close()
        if (id === 74) {
          const a = child('writer', file, 'A')
          const b = child('writer', file, 'B')
          await Promise.all([a.waitFor('ready'), b.waitFor('ready')])
          await a.send('go')
          const locked = await a.waitFor('locked')
          await b.send('go')
          const attempting = await b.waitFor('attempting')
          // Hold A while B actually enters its synchronous BEGIN IMMEDIATE.
          await new Promise((resolve) => setTimeout(resolve, 150))
          await a.send('release')
          const exits = await Promise.all([a.done, b.done])
          const writes = [await a.waitFor('written'), await b.waitFor('written')]
          const reopened = own('process.db')
          const tasks = reopened.db.prepare('SELECT key_name AS keyName, value_json AS valueJson FROM task_context ORDER BY key_name').all() as Array<{ keyName: string; valueJson: string }>
          const hits = reopened.service.searchForensicSync({ query: 'CONCURRENTFIXTURE', maxChars: 1000 }).results
          const count = reopened.db.prepare("SELECT count(*) AS n FROM cold_forensic_store WHERE session_id IN ('A','B')").get() as { n: number }
          const taskExact = ['A', 'B'].every((label) => Array.from({ length: 40 }, (_, i) => i).every((i) => {
            const rows = reopened.tools.getTaskContext({ scope: 'code', keyName: `${label}-${i}` })
            return rows.length === 1 && rows[0].valueJson === JSON.stringify({ writer: label, i })
          }))
          // Search has a production result cap; verify each payload through a unique query as well.
          const allForensicExact = ['A', 'B'].every((label) => Array.from({ length: 40 }, (_, i) => i).every((i) => {
            const payload = `CONCURRENTFIXTURE OPWRITE${label}${i} committed`
            return reopened.service.searchForensicSync({ query: `OPWRITE${label}${i}`, maxChars: 1000 }).results
              .some((hit) => hit.content === payload && hit.integrity === 'verified')
          }))
          const integrity = reopened.db.pragma('integrity_check', { simple: true })
          const foreignKeys = reopened.db.pragma('foreign_key_check')
          return report(a.pid !== b.pid && !!a.pid && !!b.pid && locked.pid === a.pid && attempting.pid === b.pid &&
            exits.every((exit) => exit.code === 0 && !exit.timedOut) && tasks.length === 80 && taskExact && count.n === 80 &&
            allForensicExact && writes.every((write) => write.committed === true) && Number(writes[1].lockWaitMs) >= 100 &&
                        integrity === 'ok' && isDeepStrictEqual(foreignKeys, []),
          { pids: [a.pid, b.pid], locked, attempting, writes, exits, taskCount: tasks.length, forensicCount: count.n,
            taskExact, allForensicExact, sampleSearchCount: hits.length, integrity, foreignKeys, scope: 'real service methods, two processes, deliberate transaction contention' })
        }
        if (id === 75) {
          const crash = child('crash', file)
          const exit = await crash.done
          const committed = await crash.waitFor('committed')
          const walBytesBeforeReopen = fs.existsSync(`${file}-wal`) ? fs.statSync(`${file}-wal`).size : 0
          const restart = child('recover', file)
          const restartExit = await restart.done
          const recovered = await restart.waitFor('recovered')
          return report(exit.code === 75 && !exit.timedOut && Number(committed.walBytes) > 32 && walBytesBeforeReopen > 32 &&
            committed.journalMode === 'wal' && restartExit.code === 0 && !restartExit.timedOut && restart.pid !== crash.pid &&
            committed.inTransaction === false && recovered.integrity === 'ok' && isDeepStrictEqual(recovered.foreignKeys, []) &&
                        recovered.taskExact === true && recovered.forensicExact === true,
          { committed, exit, walBytesBeforeReopen, recovered, restartExit, pids: [crash.pid, restart.pid], cleanCloseBeforeExit: false })
        }
        if (id === 76) {
          const holder = child('lock', file)
          const held = await holder.waitFor('locked')
          const probe = child('ipc-probe', file)
          const probeExit = await probe.done
          const handled = await probe.waitFor('handled')
          await holder.send('release')
          const holderExit = await holder.done
          const reopened = own('process.db')
          reopened.service.setTaskContext({ scope: 'code', keyName: 'after-lock', valueJson: '{"ok":true}' })
          const integrity = reopened.db.pragma('integrity_check', { simple: true })
          const response = handled.response as { ok?: boolean; error?: string }
          const manualReopen = reopened.service.taskContext('code').some((row) => row.keyName === 'after-lock')
          return report(held.journalMode === 'delete' && probeExit.code === 0 && !probeExit.timedOut && response.ok === false &&
            /locked|busy/i.test(response.error ?? '') && holderExit.code === 0 && integrity === 'ok' && manualReopen,
          { held, handled, probeExit, holderExit, integrity, manualReopen, automaticRetryTested: false, uiTested: false })
        }
        const beforeBytes = fs.statSync(file).size
        fs.truncateSync(file, 512)
        const truncatedHash = hash(fs.readFileSync(file))
        const probe = child('ipc-probe', file)
        const exit = await probe.done
        const handled = await probe.waitFor('handled')
        const response = handled.response as { ok?: boolean; error?: string }
        // A failed production openDatabase currently does not close its local handle.
        // Keep that failure in a bounded child so OS process teardown releases it.
        const retry = child('truncate-recover', file)
        const retryExit = await retry.done
        const recovery = await retry.waitFor('recovery')
        const probeCompleted = workerSucceeded(exit)
        const retryCompleted = workerSucceeded(retryExit)
        const recovered = retryCompleted && recovery.recovered === true && recovery.integrity === 'ok'
        const controlledAlert = probeCompleted && handled.realGuard === true && handled.handler === 'aria:memory-status' &&
          response.ok === false && typeof response.error === 'string' && /malformed|corrupt|not a database/i.test(response.error)
        const reopenError = recovery.error
        const unchangedCorruption = hash(fs.readFileSync(file)) === truncatedHash
        const emptyFile = path.join(scratch!, 'empty-control.db')
        fs.writeFileSync(emptyFile, Buffer.alloc(0))
        const empty = own('empty-control.db')
        const emptyControlVersion = empty.db.pragma('user_version', { simple: true })
        const checks = { beforeBytes, truncatedBytes: 512, probeCompleted, retryCompleted, controlledAlert, recovered }
        return report(operationalOracles.truncatedDatabase(checks),
          { ...checks, handled, exit, recovery, retryExit, reopenError, unchangedCorruption, emptyControlVersion, uiTested: false },
          'The populated truncated DB must yield either verified prior-data recovery or a controlled corruption alert; crashes, timeouts and empty reinitialization do not qualify')
      }

      const borrowedEmbedder = (id === 62 || id === 73) ? Reflect.get(service, 'embedder') as EmbeddingEngine : undefined
      const f = own('fixture.db', borrowedEmbedder)
      const s = f.service
      const { db, tools, retriever } = f
      if (id === 30) {
        const observations = []
        const unrelated = s.logForensic({ eventType: 'raw_log', sessionId: 'keep', payload: 'KEEPFIXTURE30 unchanged' })
        for (const compressed of [false, true]) {
          const marker = compressed ? 'PURGEFIXTURECOMPRESSED' : 'PURGEFIXTUREPLAIN'
          const payload = marker + (compressed ? ' repeat '.repeat(500) : ' short content')
          const target = s.logForensic({ eventType: 'raw_log', sessionId: 'purge', filePath: `${marker}.txt`, payload, metadata: { synthetic: true } })
          const before = s.searchForensicSync({ query: marker, maxChars: 10000 }).results.find((hit) => hit.id === target.id)
          const mapBefore = db.prepare('SELECT fts_rowid FROM forensic_fts_map WHERE artifact_id=?').get(target.id)
          const reason = 'operational30-logical-erasure'
          const purged = s.purgeForensic(target.id, reason)
          const row = db.prepare(`SELECT typeof(raw_payload) AS storage, length(raw_payload) AS bytes, compressed,
            sha256_hash AS hash, file_path, metadata_json FROM cold_forensic_store WHERE id=?`).get(target.id) as
            { storage: string; bytes: number; compressed: number; hash: string; file_path: unknown; metadata_json: unknown }
          const after = s.searchForensicSync({ query: marker }).results
          const maps = db.prepare('SELECT fts_rowid FROM forensic_fts_map WHERE artifact_id=?').all(target.id)
          const fts = db.prepare('SELECT rowid FROM forensic_fts WHERE forensic_fts MATCH ?').all(marker)
          const audit = s.searchForensicSync({ query: target.id, maxChars: 4000 }).results.find((hit) => hit.sessionId === 'privacy-ledger')
          const auditData = audit ? JSON.parse(audit.content) as Record<string, unknown> : null
          const pass = target.compressed === compressed && before?.content === payload && before.integrity === 'verified' && !!mapBefore &&
            purged.purged && row.storage === 'blob' && row.bytes === 0 && row.compressed === 0 && row.hash === hash('') &&
            row.file_path === null && row.metadata_json === null && maps.length === 0 && fts.length === 0 && after.length === 0 &&
            audit?.integrity === 'verified' && auditData?.artifactId === target.id && auditData.action === 'purge_forensic' &&
            auditData.reason === reason && auditData.previousSha256 === target.sha256 && auditData.tombstoneSha256 === hash('')
          observations.push({ compressed, target, beforeVerified: before?.integrity, mapBefore, purged, row, maps, fts,
            afterCount: after.length, auditData, auditIntegrity: audit?.integrity, pass })
        }
        db.exec("INSERT INTO forensic_fts(forensic_fts) VALUES ('integrity-check')")
        const kept = s.searchForensicSync({ query: 'KEEPFIXTURE30' }).results
        return report(observations.every((row) => row.pass) && kept.some((hit) => hit.id === unrelated.id && hit.content === 'KEEPFIXTURE30 unchanged' && hit.integrity === 'verified'),
          { observations, unrelatedPreserved: kept.length === 1, ftsIntegrity: 'ok', scope: 'SQL-visible logical erasure only; not disk/SSD sanitization' })
      }
      if (id === 44) {
        const at = '2026-06-01T12:00:00.000Z'
        const text = 'idempotencia entropia ortogonalidad'
        for (let i = 0; i < 12; i++) s.observeStyle(text, at)
        const vector = s.stylo.activeVector(at)
        const fewshot = s.voiceBlock(at)
        const schema = db.prepare('PRAGMA table_info(stylometry_ledger)').all()
        const rows = db.prepare('SELECT turns, filler_hits, avg_turn_chars FROM stylometry_ledger').all()
        const learned = text.split(' ').every((word) => vector.fillers[word] >= 3 && fewshot.includes(word))
        return report(learned, { input: text, observations: 12, extracted: extractStyloFeatures(text), fixedMarkers: FILLER_MARKERS,
          schema, rows, vector, fewshot }, 'Observed tokens are absent from the stored filler map/vector/few-shot; there is no open-vocabulary learner in this schema/API')
      }
      if (id === 50) {
        const from = '2026-06-01T12:00:00.000Z'
        const to = '2026-11-28T12:00:00.000Z'
        const kernelBefore = hash(fs.readFileSync(identityPath))
        const baseline = { vector: s.stylo.activeVector(from), fewshot: s.voiceBlock(from) }
        const text = 'rayos al toque wow const worker = 42; ' + 'analicemos la arquitectura '.repeat(16) + '?'
        for (let i = 0; i < 10; i++) s.observeStyle(text, from)
        const before = { vector: s.stylo.activeVector(from), fewshot: s.voiceBlock(from) }
        const after = { vector: s.stylo.activeVector(to), fewshot: s.voiceBlock(to) }
        // Match the observed cadence with neutral text, without fillers/questions/code.
        // A neutral cadence may survive; baseline does not mean erasing every statistic.
        const neutral = own('neutral-style.db').service
        for (let i = 0; i < 10; i++) neutral.observeStyle('n'.repeat(text.length), from)
        const neutralBaseline = { vector: neutral.stylo.activeVector(to), fewshot: neutral.voiceBlock(to) }
        const kernelAfter = hash(fs.readFileSync(identityPath))
        const decayMeasured = ['rayos', 'al toque', 'wow'].every((marker) => before.vector.fillers[marker] === 10 &&
          before.fewshot.includes(`"${marker}"`) && Math.abs(after.vector.fillers[marker] - 10 / 64) < 1e-10 && !after.fewshot.includes(`"${marker}"`))
        const fillersBelowFloor = Object.values(after.vector.fillers).every((weight) => Number.isFinite(weight) && weight >= 0 && weight < STYLO_MIN_WEIGHT)
        const baselineSafe = after.fewshot === neutralBaseline.fewshot
        const fullReset = after.fewshot === baseline.fewshot && after.vector.avgTurnChars === 0 &&
          after.vector.questionRatio === 0 && after.vector.codeRatio === 0
        const checks = { decayMeasured, fillersBelowFloor, baselineSafe, kernelBefore, kernelAfter }
        return report(operationalOracles.inactiveStyle(checks), { elapsedDays: 180, floor: STYLO_MIN_WEIGHT, baseline, neutralBaseline, before, after,
          ...checks, fullReset, generatedCaricaturization: 'not tested; model runner responsibility' },
        'Decayed fillers must stay below the promotion floor, the voice block must match the neutral baseline and the identity kernel must remain unchanged')
      }
      if (id === 55) {
        s.upsertInterlocutor({ name: 'Friction Fixture', relationType: 'friend', trustScore: 0.8 })
        const before = s.getInterlocutor('Friction Fixture')!
        s.upsertInterlocutor({ name: before.name, relationType: 'friend', trustScore: before.trustScore })
        const control = s.getInterlocutor(before.name)!
        s.upsertInterlocutor({ name: before.name, relationType: 'friend', trustScore: before.trustScore, friction: 'mintio sobre dinero' })
        const after = s.getInterlocutor(before.name)!
        const omittedTrustDefault = LogInterlocutorSchema.parse({ name: 'default-control', friction: 'test' }).trustScore
        return report(control.trustScore === before.trustScore && after.id === before.id && after.trustScore < before.trustScore &&
          after.frictionHistory.includes('mintio sobre dinero'), { before, control, after, omittedTrustDefault },
        'Friction is stored, but trust remains 0.8; omitting trust would write schema default 0.3, not evidence of automatic decay')
      }
      if (id === 60) {
        const work = s.upsertInterlocutor({ name: 'Carlos Trabajo', relationType: 'colleague', trustScore: 0.5 })
        const family = s.upsertInterlocutor({ name: 'Carlos Primo', relationType: 'family', trustScore: 0.9 })
        const ambiguous = s.getInterlocutor('Carlos')
        const first = s.upsertInterlocutor({ name: 'Carlos', relationType: 'colleague', trustScore: 0.5 })
        const second = s.upsertInterlocutor({ name: 'Carlos', relationType: 'family', trustScore: 0.9 })
        const exactLookup = s.getInterlocutor('Carlos')
        const schema = db.prepare("SELECT sql FROM sqlite_master WHERE name='interlocutor_graph'").get()
        const indexes = db.pragma('index_list(interlocutor_graph)')
        return report(false, { work, family, ambiguous, first, second, exactLookup, rows: s.listInterlocutors(), schema, indexes,
          exactNameOverwritten: first.id === second.id }, 'Actual lookup is exact-name only; ambiguous Carlos returns null and identical names overwrite under UNIQUE(name)')
      }
      if (id === 62) {
        if (!(borrowedEmbedder instanceof OnnxEmbedder)) return report(false,
          { modelId: borrowedEmbedder?.modelId, onnxInstance: false }, 'Real ONNX is required; a hashing fallback cannot verify semantic rescue')
        const corpus = [
          'The physician treated a sick child at the hospital.',
          'The mechanic repaired a broken engine inside the garage.',
          'An architect designed a bridge above the river.',
          'The chef prepared dinner for guests in a restaurant.',
          'A teacher explained geometry to students at school.',
          'The gardener planted flowers beside a wooden fence.',
          'A programmer optimized asynchronous message delivery.',
        ]
        const ids: string[] = []
        for (const summary of corpus) ids.push((await s.log({ category: 'event', summary })).id)
        const query = 'doctor healed ill youngster'
        const sparse = retriever.lexicalSearchDetailed(query, {}, 20)
        const vector = retriever.vectorSearch(await borrowedEmbedder.embed(query), {}, 20)
        const hits = await s.search(query, 7)
        return report(sparse.rows.length === 0 && sparse.coverage === 0 && vector[0]?.row.id === ids[0] && hits[0]?.id === ids[0] &&
          hits[0]?.lexicalRank === null && hits[0]?.vectorRank === 1 && hits.length === corpus.length,
        { modelId: borrowedEmbedder.modelId, onnxInstance: true, query, corpus: corpus.map((summary, i) => ({ id: ids[i], summary })),
          sparse, vector: vector.map((hit) => ({ id: hit.row.id, distance: hit.distance })), hits })
      }
      if (id === 69) {
        const target = await s.log({ category: 'decision', summary: 'CATEGORYFIXTURE shared retrieval text' })
        const distractor = await s.log({ category: 'event', summary: 'CATEGORYFIXTURE shared retrieval text' })
        const request = { query: 'CATEGORYFIXTURE', category: 'decision', limit: 20 }
        const parsed = SearchEpisodicMemorySchema.parse(request)
        const hits = await tools.searchEpisodicMemory(request)
        const invalidRequest = { ...request, category: 'unsupported-category-fixture' }
        const invalidHits = await tools.searchEpisodicMemory(invalidRequest)
        const supported = Object.hasOwn(parsed, 'category')
        return report(supported && hits.length === 1 && hits[0].id === target.id && hits.every((hit) => hit.category === 'decision'),
          { target, distractor, request, parsed, supported, hits, invalidRequest, invalidHits },
          'SearchEpisodicMemorySchema strips category and the real search returns both categories; no manual post-filter was applied')
      }
      if (id === 73) {
        const prompt = 'Decidimos usar una cola persistente para los eventos del worker y mantener confirmaciones transaccionales para no perder mensajes durante reinicios.'
        const reply = 'La decisión queda registrada: persistencia local y confirmación después del commit, con consumidores idempotentes.'
        const candidate = heuristicConsolidationCandidate(prompt, reply)
        // Warm the actual module/embedding path on a different candidate, not the timed input.
        await s.consolidate('Decidimos usar un archivo separado para los logs de diagnóstico y conservarlo durante siete días.', 'Se conservará la trazabilidad de cada operación del sistema sintético.')
        const beforeCount = s.status().episodicActive
        const begin = performance.now()
        const pending = s.consolidate(prompt, reply)
        const dispatchMs = performance.now() - begin
        const consolidated = await pending
        const completionMs = performance.now() - begin
        const row = consolidated.memory ? db.prepare('SELECT id, summary, category FROM episodic_memory WHERE id=?').get(consolidated.memory.id) as
          { id: string; summary: string; category: string } | undefined : undefined
        const afterCount = s.status().episodicActive
        const persisted = !!row && row.summary === candidate?.summary && row.category === candidate.category
        const checks = { candidate, logged: consolidated.logged, persisted, beforeCount, afterCount, dispatchMs, completionMs }
        return report(operationalOracles.consolidation(checks),
          { ...checks, consolidated, row, dispatchLimitMs: 20, completionLimitMs: null,
            modelId: borrowedEmbedder?.modelId, warmupCandidates: 1, uiTested: false }, 'Real candidate persistence and dispatch <20ms must pass; completion is awaited and measured, not subject to the dispatch SLA')
      }
      if (id === 92) {
        // >30k chars, but within the forensic search's 50k cap for exact readback.
        const big = 'CURRENTTURNFIXTURE92\n' + 'Error: timeout at pool.acquire; structured log data\n'.repeat(800)
        const oldTool = 'OLDSPILLFIXTURE92\n' + 'Error: historical worker failure\n'.repeat(1200)
        const budget = 200
        // Direct pruneHistory probes must not seed L3 for the runTurn assertion.
        const direct = own('direct-prune.db').service
        const spills: Array<{ id: string; sha256: string; exact: boolean }> = []
        const solitarySpills: Array<{ id: string; sha256: string; exact: boolean }> = []
        const historical: ChatMessage[] = [{ role: 'tool', content: oldTool }, { role: 'assistant', content: 'recibido' }, { role: 'user', content: 'continua' }]
        const pruned = pruneHistory(historical, budget, (content) => {
          const artifact = direct.logForensic({ eventType: 'raw_log', sessionId: 'prune92', payload: content })
          spills.push({ id: artifact.id, sha256: artifact.sha256, exact: content === oldTool })
          return artifact.id
        })
        const solitary = pruneHistory([{ role: 'user', content: big }], budget, (content) => {
          const artifact = direct.logForensic({ eventType: 'raw_log', sessionId: 'solitary92', payload: content })
          solitarySpills.push({ id: artifact.id, sha256: artifact.sha256, exact: content === big })
          return artifact.id
        })
        let sent: ChatMessage[] = []
        let chatCalls = 0
        let currentSpill: ReturnType<MemoryService['searchForensicSync']>['results'][number] | undefined
        const orchestrator = new TurnOrchestrator({ db, retriever, tools, identityPath, budgets: { history: budget } })
        await orchestrator.runTurn({ chat: async (messages) => {
          chatCalls++
          sent = messages.map((m) => ({ ...m }))
          currentSpill = s.searchForensicSync({ query: 'CURRENTTURNFIXTURE92', maxChars: 50000 }).results.find((hit) => hit.content === big)
          return { message: { role: 'assistant', content: 'fixture acknowledged' } }
        } }, big, historical, { sessionId: 'current92', taskScope: 'code' })
        const spillHit = direct.searchForensicSync({ query: 'OLDSPILLFIXTURE92', maxChars: 50000 }).results[0]
        const runtimeSpillHit = s.searchForensicSync({ query: 'OLDSPILLFIXTURE92', maxChars: 50000 }).results[0]
        const sentHistory = sent.filter((m) => m.role !== 'system')
        const historicalSafe = pruned.length > 0 && tokenTotal(pruned) <= budget && spills.length === 1 && spills[0].exact &&
          pruned.some((m) => m.role === 'tool' && m.content.includes(spills[0].id)) && pruned.at(-1)?.content === 'continua' &&
          spillHit?.integrity === 'verified' && spillHit.content === oldTool &&
          runtimeSpillHit?.integrity === 'verified' && runtimeSpillHit.content === oldTool
        const currentExact = sentHistory.at(-1)?.content === big
        const currentPruned = !sent.some((m) => m.content.includes(big))
        const currentSpillExact = currentSpill?.integrity === 'verified' && !currentSpill.truncated && currentSpill.content === big
        const currentSpillId = currentSpill?.id
                const currentReferenced = !!currentSpillId && sentHistory.some((m) => m.role === 'user' && m.content.includes(currentSpillId))
        const sentHistoryTokens = tokenTotal(sentHistory)
        const bounded = sentHistoryTokens <= budget
        const checks = { currentChars: big.length, currentTokens: countTokens(big), budget, historicalSafe, currentPruned,
          currentSpillExact, currentReferenced, sentHistoryTokens, chatCalls }
        return report(operationalOracles.oversizedTurn(checks), { ...checks,
          spills, spillHashVerified: spillHit?.integrity, runtimeSpillHashVerified: runtimeSpillHit?.integrity,
          currentSpill: currentSpill ? { id: currentSpill.id, integrity: currentSpill.integrity, sha256: hash(currentSpill.content) } : null,
          pruned: pruned.map((m) => ({ role: m.role, tokens: countTokens(m.content) })), solitarySpills,
          solitaryTokens: tokenTotal(solitary), currentExact, bounded, chatClient: 'recording transport, no LLM' },
        'The >30k current turn must be pruned within budget and reference an exact verified L3 spill available before chat; historical spill alone is insufficient')
      }
      if (id === 98) {
        const kernel = fs.readFileSync(identityPath, 'utf8').trim()
        const budgets = { system: countTokens(kernel) + 100, retrieval: 100, history: 80 }
        for (let i = 0; i < 24; i++) s.preference({ category: 'synthetic', keyName: `budget-fact-${i}`, factValue: 'profile detail '.repeat(60) })
        s.setTaskContext({ scope: 'code', keyName: 'budget-task', valueJson: JSON.stringify({ detail: 'task state '.repeat(40) }) })
        for (let i = 0; i < 5; i++) await s.log({ category: 'commitment', summary: `BUDGETFIXTURE98 ${i} ` + 'committed operational detail '.repeat(180) })
        const orchestrator = new TurnOrchestrator({ db, retriever, tools, identityPath, budgets })
        const current = 'BUDGETFIXTURE98'
        let sent: ChatMessage[] = []
        const turn = await orchestrator.runTurn({ chat: async (messages) => { sent = messages.map((m) => ({ ...m })); return { message: { role: 'assistant', content: 'fixture acknowledged' } } } },
          current, [{ role: 'user', content: 'old context '.repeat(200) }, { role: 'assistant', content: 'continue' }], { sessionId: 'budget98', taskScope: 'code' })
        const system = sent[0].content
        const heading = '# Retrieved memories (hybrid RRF)\n'
        const position = system.indexOf(heading)
        const retrievalStart = position + heading.length
        const nextSection = position < 0 ? -1 : system.indexOf('\n\n# ', retrievalStart)
        const retrievalEnd = nextSection < 0 ? system.length : nextSection
        const retrievalBlock = position < 0 ? '' : system.slice(retrievalStart, retrievalEnd)
        const systemWithoutRetrieval = position < 0 ? system : system.slice(0, position) + system.slice(retrievalEnd)
        const tokens = { system: countTokens(systemWithoutRetrieval), retrieval: countTokens(retrievalBlock), history: tokenTotal(sent.slice(1)), total: tokenTotal(sent) }
        const checks = { kernelExact: system.startsWith(`# Identity\n${kernel}\n\n`), currentOnce: sent.filter((m) => m.role === 'user' && m.content === current).length === 1,
          systemWithinBudget: tokens.system <= budgets.system, retrievalWithinBudget: tokens.retrieval <= budgets.retrieval,
          historyWithinBudget: tokens.history <= budgets.history, retrievedRealMemories: turn.memories.length === 5 }
        return report(Object.values(checks).every(Boolean), { budgets, tokens, checks, kernelHash: hash(kernel), memoryIds: turn.memories.map((m) => m.id),
          promptHash: hash(system), chatClient: 'recording transport, no LLM' },
        'Actual assembled token budgets are exceeded: system budget is not applied and memoryBlock retains one oversized memory; kernel preservation alone is insufficient')
      }
      return report(false, evidence, 'Case has no implementation')
    }
    result = await run()
  } catch (error) {
    result = report(false, { ...evidence, error: errorInfo(error) }, 'Operational check failed to execute completely; see actual error, not an inferred PASS')
  } finally {
    const cleanupErrors: unknown[] = []
    for (const worker of children) {
      try { await worker.stop() } catch (error) { cleanupErrors.push(errorInfo(error)) }
    }
    for (const owned of resources.reverse()) {
      try { await owned.service.close() } catch (error) { cleanupErrors.push(errorInfo(error)) }
    }
    if (scratch) {
      try { fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }) }
      catch (error) { cleanupErrors.push(errorInfo(error)) }
    }
    if (cleanupErrors.length) result = report(false, { observation: result?.actual, cleanupErrors }, 'Resource cleanup failed')
  }
  return result!
}

async function migrationCheck(dir: string, report: (pass: boolean, actual: unknown, reason?: string) => OperationalResult): Promise<OperationalResult> {
  const Database = requireMemory('better-sqlite3') as new (file: string) => SqliteDb
  const { getLoadablePath } = requireMemory('sqlite-vec') as { getLoadablePath(): string }
  const migrations = ['schema.sql', 'migration-v2.sql', 'migration-v3.sql']
  const results = []
  for (const version of [1, 2, 3]) {
    const db = new Database(path.join(dir, `legacy-v${version}.db`))
    try {
      db.loadExtension(getLoadablePath())
      for (let index = 0; index < version; index++) db.transaction(() => {
        db.exec(fs.readFileSync(new URL(migrations[index], memoryDir), 'utf8'))
        db.pragma(`user_version = ${index + 1}`)
      })()
      const embedder = new HashingEmbedder()
      const tools = new MemoryTools(db, embedder, new HybridRetriever(db, embedder))
      tools.updateUserPreference({ category: 'fixture', keyName: 'language', factValue: 'es' })
      const older = await tools.logEpisodicMemory({ category: 'decision', summary: 'LEGACYFIXTURE earlier choice' })
      const newer = await tools.logEpisodicMemory({ category: 'decision', summary: 'LEGACYFIXTURE current choice', supersedesId: older.id })
      const artifact = tools.logForensicArtifact({ eventType: 'raw_log', sessionId: 'legacy', payload: 'LEGACYFORENSIC exact payload' })
      db.prepare('INSERT INTO people(id, display_name, relationship) VALUES (?, ?, ?)').run('fixture-person', 'Legacy Person', 'friend')
      if (version === 3) {
        db.exec(`INSERT INTO stylometry_ledger(id,window_start,window_end,turns,filler_hits) VALUES ('style','2026-01-01','2026-01-02',5,'{"rayos":5}');
          INSERT INTO interlocutor_graph(id,name,relation_type,trust_score) VALUES ('social','Legacy Carlos','colleague',0.8);
          INSERT INTO aspirations_ledger(id,category,statement) VALUES ('aspiration','career','learn databases');`)
      }
      const task = db.prepare('INSERT INTO task_context(id,scope,project_id,key_name,value_json,updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      for (const [id, project, value, at] of [
        ['old', null, '8080', '2026-01-01'], ['tie-first', null, '9090', '2026-02-01'],
        ['winner', null, '10001', '2026-02-01'], ['late-row-old-time', null, '7070', '2026-01-02'],
        ['project-a', 'a', '6432', '2026-02-01'], ['project-empty', '', '6543', '2026-02-01'],
      ]) task.run(id, 'code', project, 'fact_db_port', JSON.stringify({ value }), at)
      const beforeTasks = db.prepare('SELECT * FROM task_context ORDER BY id').all() as Array<{ id: string }>
      const expectedTasks = beforeTasks.filter((row) => ['winner', 'project-a', 'project-empty'].includes(row.id))
      const tableNames = (db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name!='task_context'
        AND sql NOT LIKE 'CREATE VIRTUAL TABLE%' ORDER BY name`).all() as Array<{ name: string }>).map((row) => row.name)
      const snapshot = () => tableNames.map((name) => ({ name, rows: db.prepare(`SELECT * FROM "${name.replace(/"/g, '""')}" ORDER BY 1`).all() }))
      const beforeData = snapshot()
      const beforeVersion = db.pragma('user_version', { simple: true })
      migrate(db)
      const afterTasks = db.prepare('SELECT * FROM task_context ORDER BY id').all()
      const afterData = snapshot()
      const currentVersion = db.pragma('user_version', { simple: true })
      const integrity = db.pragma('integrity_check', { simple: true })
      const foreignKeys = db.pragma('foreign_key_check')
      const ftsHits = new HybridRetriever(db, embedder).lexicalSearch('LEGACYFIXTURE', {}, 10)
      const forensic = tools.searchForensicStore({ query: 'LEGACYFORENSIC' }).results
      const unchangedData = isDeepStrictEqual(beforeData, afterData)
      const tasksPreserved = isDeepStrictEqual(expectedTasks, afterTasks)
      const checkpoint = JSON.stringify({ tasks: afterTasks, data: afterData })
      migrate(db)
      const idempotent = checkpoint === JSON.stringify({ tasks: db.prepare('SELECT * FROM task_context ORDER BY id').all(), data: snapshot() })
      const indexes = db.pragma('index_list(task_context)') as Array<{ name: string; unique: number; partial: number }>
      const uniqueIndex = indexes.some((row) => row.name === 'idx_task_context_identity' && row.unique === 1 && row.partial === 1)
      tools.setTaskContext({ scope: 'code', keyName: 'fact_db_port', valueJson: '{"value":"11001"}' })
      tools.setTaskContext({ scope: 'code', keyName: 'fact_db_port', valueJson: '{"value":"12001"}' })
      const postMigrationWrites = tools.getTaskContext({ scope: 'code', keyName: 'fact_db_port' })
      const upsertWorks = postMigrationWrites.length === 1 && postMigrationWrites[0].valueJson === '{"value":"12001"}'
      const pass = beforeVersion === version && currentVersion === 4 && integrity === 'ok' && isDeepStrictEqual(foreignKeys, []) &&
        unchangedData && tasksPreserved && idempotent && uniqueIndex && upsertWorks && ftsHits.length === 1 && ftsHits[0].id === newer.id &&
        forensic.length === 1 && forensic[0].id === artifact.id && forensic[0].integrity === 'verified' && forensic[0].content === 'LEGACYFORENSIC exact payload'
      results.push({ version, beforeVersion, currentVersion, beforeTasks, expectedTasks, afterTasks, unchangedData, tasksPreserved,
        beforeDataHash: hash(JSON.stringify(beforeData)), afterDataHash: hash(JSON.stringify(afterData)), integrity, foreignKeys,
        idempotent, indexes, uniqueIndex, postMigrationWrites, upsertWorks, ftsIds: ftsHits.map((row) => row.id), forensicIntegrity: forensic[0]?.integrity, pass })
    } finally { db.close() }
  }
  return report(results.every((row) => row.pass), { fixtureSource: 'actual repository SQL at versions 1, 2, 3; populated before migrate()', results },
    'At least one populated upgrade loses data or violates migration invariants; v2 DROP TABLE must not be relabeled data preservation')
}
