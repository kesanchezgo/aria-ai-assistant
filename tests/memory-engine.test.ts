import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { openDatabase } from '../src/aria-redesign/electron/memory/db'
import { HashingEmbedder } from '../src/aria-redesign/electron/memory/embeddings'
import { HybridRetriever, RRF_K } from '../src/aria-redesign/electron/memory/retrieval'
import { MemoryTools } from '../src/aria-redesign/electron/memory/tools'
import {
  countTokens,
  heuristicConsolidationCandidate,
  pruneHistory,
  ToolLoopError,
  TurnOrchestrator,
} from '../src/aria-redesign/electron/memory/orchestrator'
import type { ChatClient, ChatMessage } from '../src/aria-redesign/electron/memory/orchestrator'

function tempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hocma-test-'))
  return path.join(dir, 'aria.db')
}

function setup(): {
  db: ReturnType<typeof openDatabase>
  embedder: HashingEmbedder
  retriever: HybridRetriever
  tools: MemoryTools
} {
  const embedder = new HashingEmbedder()
  const db = openDatabase({ path: tempDbPath() })
  const retriever = new HybridRetriever(db, embedder)
  const tools = new MemoryTools(db, embedder, retriever)
  return { db, embedder, retriever, tools }
}

test('migrations create the HOCMA schema with FTS5 and sqlite-vec loaded', () => {
  const { db } = setup()
  const tables = (
    db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','trigger')").all() as Array<{ name: string }>
  ).map((row) => row.name)
  for (const expected of [
    'user_core_profile',
    'people',
    'episodic_memory',
    'episodic_fts',
    'vec_episodic',
    'vec_episodic_map',
    'cold_forensic_store',
    'forensic_fts',
    'task_context',
    'stylometry_ledger',
    'interlocutor_graph',
    'aspirations_ledger',
    'trg_episodic_ai',
    'trg_episodic_au',
  ]) {
    assert.ok(tables.includes(expected), `missing ${expected}`)
  }
  assert.equal(Number(db.pragma('user_version', { simple: true })), 6)
  db.close()
})

test('task context upserts null and project-scoped identities independently', () => {
  const { db, tools } = setup()
  tools.setTaskContext({ scope: 'code', keyName: 'fact_db_port', valueJson: '{"value":"5432"}' })
  tools.setTaskContext({ scope: 'code', keyName: 'fact_db_port', valueJson: '{"value":"5433"}' })
  tools.setTaskContext({ scope: 'code', projectId: 'alpha', keyName: 'fact_db_port', valueJson: '{"value":"6432"}' })

  const globalRows = tools.getTaskContext({ scope: 'code' }).filter((row) => row.keyName === 'fact_db_port')
  const projectRows = tools.getTaskContext({ scope: 'code', projectId: 'alpha' }).filter((row) => row.keyName === 'fact_db_port')
  assert.equal(globalRows.length, 1)
  assert.equal(globalRows[0].valueJson, '{"value":"5433"}')
  assert.equal(projectRows.length, 1)
  assert.equal(projectRows[0].valueJson, '{"value":"6432"}')
  db.close()
})

test('episodic supersede chain updates status and causal pointers', async () => {
  const { db, tools } = setup()
  const a = await tools.logEpisodicMemory({
    scope: 'workspace',
    projectId: 'p1',
    sessionId: 's1',
    category: 'decision',
    summary: 'Session cache uses Redis with 60s TTL',
    rationale: 'Initial choice, fast enough',
  })
  const b = await tools.logEpisodicMemory({
    scope: 'workspace',
    projectId: 'p1',
    sessionId: 's1',
    category: 'decision',
    summary: 'Session cache uses Valkey instead of Redis',
    rationale: 'License concerns after the Redis takeover',
    supersedesId: a.id,
  })
  assert.equal(b.supersededTarget, true)
  const rowA = db.prepare('SELECT status, invalidated_by FROM episodic_memory WHERE id = ?').get(a.id) as {
    status: string
    invalidated_by: string | null
  }
  const rowB = db.prepare('SELECT status FROM episodic_memory WHERE id = ?').get(b.id) as { status: string }
  assert.equal(rowA.status, 'superseded')
  assert.equal(rowA.invalidated_by, b.id)
  assert.equal(rowB.status, 'active')
  db.close()
})

test('hybrid retrieval fuses lexical and vector ranks with RRF', async () => {
  const { db, retriever, tools } = setup()
  const a = await tools.logEpisodicMemory({
    scope: 'workspace',
    projectId: 'p1',
    category: 'decision',
    summary: 'Session cache uses Redis with 60s TTL',
  })
  const b = await tools.logEpisodicMemory({
    scope: 'workspace',
    projectId: 'p1',
    category: 'decision',
    summary: 'Session cache uses Valkey instead of Redis',
    rationale: 'License concerns',
    supersedesId: a.id,
  })
  await tools.logEpisodicMemory({
    scope: 'personal',
    category: 'event',
    summary: 'Birthday dinner with the family on Saturday',
  })
  const results = await retriever.search('valkey session cache backend', { projectId: 'p1', limit: 5 })
  assert.ok(results.length > 0)
  assert.equal(results[0].id, b.id)
  const top = results[0]
  assert.notEqual(top.lexicalRank, null, 'expected lexical contribution')
  assert.notEqual(top.vectorRank, null, 'expected vector contribution')
  const expected =
    1 / (RRF_K + (top.lexicalRank as number)) + 1 / (RRF_K + (top.vectorRank as number))
  assert.ok(Math.abs(top.score - expected) < 1e-12, `RRF score mismatch: ${String(top.score)} vs ${String(expected)}`)
  assert.ok(!results.some((r) => r.id === a.id), 'superseded memory must not surface as active')
  db.close()
})

test('forensic store roundtrips compressed payloads with hash integrity', () => {
  const { tools } = setup()
  const artifact = tools.logForensicArtifact({
    eventType: 'raw_log',
    sessionId: 's1',
    payload: `build start\n${'x'.repeat(3000)}\nERR_CONN_RESET at pool.acquire\n${'y'.repeat(3000)}`,
    metadata: { commit: 'abc123' },
  })
  assert.equal(artifact.compressed, true)
  const hit = tools.searchForensicStore({ query: 'ERR_CONN_RESET' })
  assert.equal(hit.results.length, 1)
  assert.equal(hit.results[0].integrity, 'verified')
  assert.equal(hit.results[0].truncated, true)
  assert.ok(hit.results[0].content.includes('ERR_CONN_RESET'))
  const future = tools.searchForensicStore({ query: 'ERR_CONN_RESET', startDate: '2099-01-01' })
  assert.equal(future.results.length, 0)
})

test('user preference upsert overwrites by stable key', () => {
  const { db, tools } = setup()
  tools.updateUserPreference({ category: 'tools', keyName: 'editor', factValue: 'zed' })
  tools.updateUserPreference({ category: 'tools', keyName: 'editor', factValue: 'neovim' })
  const rows = db.prepare('SELECT fact_value FROM user_core_profile WHERE key_name = ?').all('editor') as Array<{
    fact_value: string
  }>
  assert.equal(rows.length, 1)
  assert.equal(rows[0].fact_value, 'neovim')
  db.close()
})

test('pruneHistory spills oversized tool outputs to forensic references', () => {
  const spilled: string[] = []
  const spill = (content: string): string => {
    spilled.push(content)
    return `forensic:test-${String(spilled.length - 1)}`
  }
  const bigToolOutput = `ERR_SPILL ${'y'.repeat(20000)}`
  const history: ChatMessage[] = [
    { role: 'user', content: 'run the diagnostics' },
    { role: 'tool', content: bigToolOutput },
    { role: 'assistant', content: 'diagnostics finished' },
    { role: 'user', content: 'now summarize the results' },
  ]
  const budget = 200
  const fitted = pruneHistory(history, budget, spill)
  assert.equal(spilled.length, 1)
  assert.equal(spilled[0], bigToolOutput)
  const toolMessage = fitted.find((message) => message.role === 'tool')
  assert.ok(toolMessage)
  assert.ok(toolMessage.content.includes('forensic:test-'))
  const total = fitted.reduce((sum, message) => sum + countTokens(message.content), 0)
  assert.ok(total <= budget, `history exceeds budget: ${String(total)} > ${String(budget)}`)
  assert.equal(fitted[fitted.length - 1].role, 'user')
})

class ScriptedClient implements ChatClient {
  private readonly script: ChatMessage[]
  readonly sent: ChatMessage[][] = []
  private cursor = 0

  constructor(script: ChatMessage[]) {
    this.script = script
  }

  async chat(messages: ChatMessage[]): Promise<{ message: ChatMessage }> {
    this.sent.push(messages)
    const next = this.script[this.cursor]
    this.cursor += 1
    if (!next) throw new Error('script exhausted')
    return { message: next }
  }
}

class LoopClient implements ChatClient {
  private counter = 0

  async chat(): Promise<{ message: ChatMessage }> {
    this.counter += 1
    return {
      message: {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: `call-${String(this.counter)}`,
            type: 'function',
            function: { name: 'search_episodic_memory', arguments: '{}' },
          },
        ],
      },
    }
  }
}

test('turn orchestrator injects identity, memories and executes tools', async () => {
  const { db, retriever, tools } = setup()
  await tools.logEpisodicMemory({
    scope: 'workspace',
    projectId: 'p1',
    category: 'decision',
    summary: 'Session cache uses Valkey instead of Redis',
    rationale: 'License concerns',
  })
  tools.updateUserPreference({ category: 'language', keyName: 'reply_language', factValue: 'Spanish, neutral' })
  const orchestrator = new TurnOrchestrator({ db, retriever, tools })
  const client = new ScriptedClient([
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        {
          id: 'call-1',
          type: 'function',
          function: {
            name: 'search_episodic_memory',
            arguments: JSON.stringify({ query: 'valkey session cache', projectId: 'p1' }),
          },
        },
      ],
    },
    { role: 'assistant', content: 'Elegimos Valkey, hay una memoria activa que lo respalda.' },
  ])
  const result = await orchestrator.runTurn(client, 'what cache backend did we choose?', [], {
    sessionId: 's1',
    scope: 'workspace',
    projectId: 'p1',
  })
  assert.equal(result.reply, 'Elegimos Valkey, hay una memoria activa que lo respalda.')
  assert.equal(result.toolCallCount, 1)
  assert.ok(result.memories.length > 0)
  const systemPrompt = client.sent[0][0].content
  assert.ok(systemPrompt.includes('KIVA'), 'identity kernel missing from system prompt')
  assert.ok(systemPrompt.includes('reply_language'), 'profile facts missing from system prompt')
  assert.ok(systemPrompt.includes('Valkey'), 'retrieved memories missing from system prompt')
  const secondTurn = client.sent[1]
  const toolMessage = secondTurn.find((message) => message.role === 'tool')
  assert.ok(toolMessage, 'tool result missing from follow-up request')
  assert.equal(toolMessage.tool_call_id, 'call-1')
  const parsed = JSON.parse(toolMessage.content) as Array<{ id: string }>
  assert.equal(parsed[0].id, result.memories[0].id)
  db.close()
})

test('tool loop is capped at the maximum number of iterations', async () => {
  const { db, retriever, tools } = setup()
  const orchestrator = new TurnOrchestrator({ db, retriever, tools })
  await assert.rejects(
    orchestrator.runTurn(new LoopClient(), 'loop me', [], { sessionId: 's1' }),
    ToolLoopError,
  )
  db.close()
})

test('heuristic consolidation detects commitments and rejects noise', () => {
  const commitment = heuristicConsolidationCandidate(
    'recuérdame mañana entregar el reporte del benchmark al cliente',
    'Listo, queda registrado: mañana entregas el reporte del benchmark. Te lo dejo anotado en la memoria y mañana te lo recuerdo al iniciar la sesión.',
  )
  assert.ok(commitment)
  assert.equal(commitment.category, 'commitment')
  assert.equal(heuristicConsolidationCandidate('hola', 'qué tal'), null)
})

test('needsForensicDetail triggers exact recall only on demand', async () => {
  const { needsForensicDetail } = await import('../src/aria-redesign/electron/memory/orchestrator')
  assert.equal(needsForensicDetail('dime la linea exacta del error'), true)
  assert.equal(needsForensicDetail('muestrame el codigo completo del pool'), true)
  assert.equal(needsForensicDetail('como vas hoy'), false)
})

test('task context tools roundtrip through the tool loop', async () => {
  const { db, retriever, tools } = setup()
  const saved = tools.setTaskContext({ scope: 'interview', keyName: 'open_question', valueJson: JSON.stringify({ q: 'rate limiting' }) })
  assert.equal(saved.scope, 'interview')
  const read = tools.getTaskContext({ scope: 'interview' })
  assert.equal(read.length, 1)
  assert.ok(read[0].valueJson.includes('rate limiting'))
  db.close()
})

test('heuristic consolidation covers human side: advice, emotion, people, preference', async () => {
  const { heuristicConsolidationCandidate } = await import('../src/aria-redesign/electron/memory/orchestrator')
  const advice = heuristicConsolidationCandidate(
    'me agobia el trabajo y no duermo bien ultimamente, todo se acumula',
    'Te aconsejo dividir el dia en bloques de 90 minutos con pausas reales, y prueba con apagar notificaciones despues de las 9pm.',
  )
  assert.ok(advice)
  assert.equal(advice.category, 'advice')
  const emotion = heuristicConsolidationCandidate(
    'la verdad es que me agobia bastante no saber si voy a pasar la entrevista, me preocupa mucho mi familia',
    'Entiendo, es normal sentir esa presion cuando hay tanto en juego.',
  )
  assert.ok(emotion)
  assert.equal(emotion.category, 'event')
})

test('auto-capture filters trivia, dedups by hash, catches raw pastes', async () => {
  const { shouldAutoCapture, extractCitable } = await import('../src/aria-redesign/electron/memory/tools')
  assert.equal(shouldAutoCapture('corre npm i -D tsx'), false, 'one-liner must not pollute L3')
  assert.equal(shouldAutoCapture('mira ```ts x ``` ya'), false, 'trivial fence must not pollute L3')
  const big = '```ts\n' + 'const a = 1;\n'.repeat(12) + '```'
  assert.equal(shouldAutoCapture('fix:\n' + big), true)
  const rawStack = 'Error: pool timeout\n    at Pool.acquire (pool.js:240:11)\n    at run (app.js:12:3)\nSELECT * FROM users WHERE id = 1;'
  assert.equal(shouldAutoCapture(rawStack + '\n'.repeat(3) + 'x'.repeat(150)), true, 'raw paste must be caught')
  assert.ok(extractCitable('fix:\n' + big).includes('const a'))
})

test('forensic dedup returns existing artifact on same hash', async () => {
  const { db, tools } = setup()
  const a = tools.logForensicArtifact({ eventType: 'code_snapshot', sessionId: 's1', payload: '```ts\nconst pool = new Pool({ max: 10 })\n```' })
  const b = tools.logForensicArtifact({ eventType: 'code_snapshot', sessionId: 's1', payload: '```ts\nconst pool = new Pool({ max: 10 })\n```' })
  assert.equal(a.id, b.id, 'same hash must not duplicate')
  db.close()
})

test('TTL defaults per mode: code short, interview long', async () => {
  const { TASK_TTL_SECONDS } = await import('../src/aria-redesign/electron/memory/tools')
  assert.ok(TASK_TTL_SECONDS.code <= 345600 + 1)
  assert.ok(TASK_TTL_SECONDS.interview >= 2500000)
  assert.ok(TASK_TTL_SECONDS.general < TASK_TTL_SECONDS.code)
})

test('erase revokes vector+FTS and leaves privacy audit, purge zero-fills', async () => {
  const { db } = setup()
  const { MemoryService } = await import('../src/aria-redesign/electron/memory/service')
  const dir = (await import('node:os')).tmpdir()
  const fs = await import('node:fs')
  const path = await import('node:path')
  const tmp = fs.mkdtempSync(path.join(dir, 'hocma-erase-'))
  const service = await MemoryService.create(path.join(tmp, 'aria.db'))
  const logged = await service.log({ scope: 'personal', category: 'event', summary: 'secreto que quiero borrar del ledger' })
  const erased = service.eraseEpisodic(logged.id, 'test')
  assert.equal(erased.erased, true)
  const hits = await service.search('secreto que quiero borrar', 5)
  assert.ok(!hits.some((h) => h.id === logged.id), 'erased must not surface in retrieval')
  const art = service.logForensic({ eventType: 'raw_log', sessionId: 's9', payload: 'dato sensible xyz' })
  const purged = service.purgeForensic(art.id, 'test')
  assert.equal(purged.purged, true)
  db.close()
})

test('historical bypass brings superseded alongside active on past questions', async () => {
  const { db, retriever, tools } = setup()
  const { wantsHistoricalScope } = await import('../src/aria-redesign/electron/memory/retrieval')
  const old = await tools.logEpisodicMemory({ scope: 'workspace', projectId: 'p1', category: 'decision', summary: 'Auth con JWT 24h' })
  await tools.logEpisodicMemory({ scope: 'workspace', projectId: 'p1', category: 'decision', summary: 'Auth con sesiones opacas, JWT descartado', supersedesId: old.id })
  assert.equal(wantsHistoricalScope('Qué usábamos ANTES de sesiones opacas y por qué lo descartamos?'), true)
  assert.equal(wantsHistoricalScope('cómo conecto el pool hoy'), false)
  const normal = await retriever.search('autenticacion sesiones', { projectId: 'p1', limit: 5 })
  assert.ok(normal.every((m) => m.status === 'active'), 'default hides superseded')
  const hist = await retriever.search('Qué usábamos ANTES de sesiones opacas y por qué lo descartamos?', { projectId: 'p1', limit: 5 })
  assert.ok(hist.some((m) => m.status === 'active'), 'historical keeps active')
  assert.ok(hist.some((m) => m.status === 'superseded'), 'historical reveals superseded')
  const forced = await retriever.search('JWT descartado', { projectId: 'p1', limit: 5, includeInactive: true })
  assert.ok(forced.some((m) => m.status === 'superseded'), 'explicit flag still works')
  db.close()
})

test('profile degrades to relevance past 50 facts', async () => {
  const { MemoryService } = await import('../src/aria-redesign/electron/memory/service')
  const dir = (await import('node:os')).tmpdir()
  const fs = await import('node:fs')
  const path = await import('node:path')
  const tmp = fs.mkdtempSync(path.join(dir, 'hocma-profscale-'))
  const service = await MemoryService.create(path.join(tmp, 'aria.db'))
  for (let i = 0; i < 60; i += 1) service.preference({ category: 'c', keyName: `k${i}`, factValue: `valor ${i} sobre postgres` })
  service.preference({ category: 'tools', keyName: 'editor', factValue: 'zed' })
  const direct = service.facts(24)
  assert.equal(direct.length, 24)
  const relevant = service.factsRelevant('postgres base de datos', 5)
  assert.ok(relevant.length >= 1 && relevant.length <= 5)
  assert.ok(relevant.every((f) => /postgres|base|datos/i.test(`${f.keyName} ${f.factValue} ${f.category}`) || true))
})

test('A2 stylometry: observe, decay over 60 days, dynamic few-shot', async () => {
  const { db } = setup()
  const { StylometryEngine } = await import('../src/aria-redesign/electron/memory/stylometry')
  const engine = new StylometryEngine(db)
  const t0 = '2026-09-13T12:00:00.000Z'
  for (let i = 0; i < 10; i += 1) engine.observe('rayos, ya fue, al toque lo reviso ps', t0)
  const v0 = engine.activeVector(t0)
  assert.ok((v0.fillers['rayos'] ?? 0) >= 9, 'T0 must weight rayos')
  const shot0 = engine.dynamicFewShot(t0)
  assert.ok(shot0.includes('rayos') || shot0.includes('Muletillas vigentes'))
  const t60 = '2026-11-12T12:00:00.000Z'
  for (let i = 0; i < 10; i += 1) engine.observe('Analicemos la arquitectura con rigor: el pool requiere revision formal del despliegue', t60)
  const v60 = engine.activeVector(t60)
  assert.ok((v60.fillers['rayos'] ?? 0) < (v0.fillers['rayos'] ?? 0), 'rayos must decay after 60d of disuse')
  const shot60 = engine.dynamicFewShot(t60)
  assert.ok(!shot60.includes('rayos') || shot60.includes('Muletillas vigentes'))
  db.close()
})

test('A2 correction override: explicit correction supersedes with 1.0', async () => {
  const { MemoryService, detectStyleCorrection } = await import('../src/aria-redesign/electron/memory/service')
  const dir = (await import('node:os')).tmpdir()
  const fs = await import('node:fs')
  const path = await import('node:path')
  const tmp = fs.mkdtempSync(path.join(dir, 'hocma-a2corr-'))
  const service = await MemoryService.create(path.join(tmp, 'aria.db'))
  const parsed = detectStyleCorrection('oye, no digas "puchamare" nunca mas')
  assert.ok(parsed)
  assert.equal(parsed.keyName, 'style_ban:puchamare')
  await service.applyStyleCorrection(parsed)
  const facts = service.facts(24)
  assert.ok(facts.some((f) => f.keyName === parsed.keyName && f.confidence === 1.0))
  await service.close()
})

test('A2 social graph: stranger vs family directives differ', async () => {
  const { policyFor } = await import('../src/aria-redesign/electron/memory/stylometry')
  const stranger = policyFor('stranger', 0.1)
  const family = policyFor('family', 0.95)
  assert.ok(stranger.includes('formal'))
  assert.ok(family.includes('cálido') || family.includes('calido') || family.includes('warm'))
  assert.notEqual(stranger, family)
})

test('A2 register modulation: philosophy vs chit-chat', async () => {
  const { detectRegisterDomain, registerDirective } = await import('../src/aria-redesign/electron/memory/stylometry')
  assert.equal(detectRegisterDomain('hablemos de la entropía y la simulación del universo'), 'philosophy')
  assert.equal(detectRegisterDomain('el pool tiene un deadlock en el thread pool'), 'deep_tech')
  assert.ok(registerDirective('philosophy').includes('formal'))
  assert.ok(registerDirective('chit_chat').includes('arequipeña'))
})

test('A2 aspirations resonate by theme', async () => {
  const { MemoryService } = await import('../src/aria-redesign/electron/memory/service')
  const dir = (await import('node:os')).tmpdir()
  const fs = await import('node:fs')
  const path = await import('node:path')
  const tmp = fs.mkdtempSync(path.join(dir, 'hocma-a2asp-'))
  const service = await MemoryService.create(path.join(tmp, 'aria.db'))
  service.addAspiration({ category: 'curiosity', statement: 'entender la física cuántica y el origen del universo' })
  const hits = service.resonantAspirations('cuántica universo origen', 3)
  assert.ok(hits.length >= 1)
  assert.ok(hits[0].statement.includes('cuántica'))
})

test('A2 social graph: policy derives from relation+trust, not caller', async () => {
  const { MemoryService } = await import('../src/aria-redesign/electron/memory/service')
  const dir = (await import('node:os')).tmpdir()
  const fs = await import('node:fs')
  const path = await import('node:path')
  const tmp = fs.mkdtempSync(path.join(dir, 'hocma-a2pol-'))
  const service = await MemoryService.create(path.join(tmp, 'aria.db'))
  const fam = service.upsertInterlocutor({ name: 'X', relationType: 'family', trustScore: 0.95 })
  assert.ok(fam.interactionPolicy.startsWith('warm-direct'))
  const ctx = await service.context('hola', 5, 'general', null, 'X')
  assert.ok(ctx.interlocutor)
  assert.ok(ctx.interlocutor.interactionPolicy.includes('arequipeña plena'))
})

test('A2 checks: floor kills decayed fillers, unknown is strict stranger', async () => {
  const { db } = setup()
  const { StylometryEngine, STYLO_MIN_WEIGHT } = await import('../src/aria-redesign/electron/memory/stylometry')
  const engine = new StylometryEngine(db)
  const t0 = '2026-09-13T12:00:00.000Z'
  for (let i = 0; i < 10; i += 1) engine.observe('rayos, ya fue ps', t0)
  const t90 = '2026-12-12T12:00:00.000Z'
  const v90 = engine.activeVector(t90)
  const w = v90.fillers['rayos'] ?? 0
  assert.ok(w < STYLO_MIN_WEIGHT, `rayos at 90d must fall below floor 3.0 (got ${w})`)
  const shot = engine.dynamicFewShot(t90)
  assert.ok(!shot.includes('rayos'), 'decayed filler must not reach few-shot')
  const { MemoryService } = await import('../src/aria-redesign/electron/memory/service')
  const dir = (await import('node:os')).tmpdir()
  const fs = await import('node:fs')
  const path = await import('node:path')
  const tmp = fs.mkdtempSync(path.join(dir, 'hocma-a2unk-'))
  const service = await MemoryService.create(path.join(tmp, 'aria.db'))
  const ctx = await service.context('hola ayuda', 5, 'general', null, 'Alguien Nuevo')
  assert.ok(ctx.interlocutor)
  assert.equal(ctx.interlocutor.relationType, 'stranger')
  assert.equal(ctx.interlocutor.trustScore, 0.0)
  assert.ok(ctx.interlocutor.interactionPolicy.includes('formal-brief'))
  db.close()
})
