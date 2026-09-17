import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { MemoryService, detectStyleCorrection } from '../src/aria-redesign/electron/memory/service'
import { openDatabase } from '../src/aria-redesign/electron/memory/db'
import { HashingEmbedder } from '../src/aria-redesign/electron/memory/embeddings'
import { HybridRetriever } from '../src/aria-redesign/electron/memory/retrieval'
import { TurnOrchestrator } from '../src/aria-redesign/electron/memory/orchestrator'
import { __memoryBridgeTestHooks } from '../src/aria-redesign/src/lib/memoryBridge'

const cases: Array<[string, string]> = [
  ['no vuelvas a decir al toque', 'al toque'],
  ['No vuelvas a decir "al toque"', 'al toque'],
  ['Jamás uses la palabra rayos', 'rayos'],
  ['Nunca digas el término maleado', 'maleado'],
  ['no me digas mijo', 'mijo'],
  ['No digas Node.js', 'node.js'],
  ['deja de usar la expresión ya fue', 'ya fue'],
  ['Nunca me des ejemplos en JavaScript, solo TypeScript estricto', 'javascript'],
  ['Qué mal se escucha cuando dices “mijo”', 'mijo'],
  ['Odio Axios, no lo uses jamás', 'axios'],
]
for (const [prompt, term] of cases) test(`style correction parses ${prompt}`, () => {
  const result = detectStyleCorrection(prompt)
  assert.equal(result?.keyName, `style_ban:${term}`)
  assert.equal(result?.factValue, `evitar ${term}`)
  assert.equal(result?.action, 'ban')
})

test('ordinary requests are not treated as a veto or permission', () => {
  for (const text of ['hola', 'Dime al toque una vez por favor', 'puedes decir hola', 'No puedes volver a usar rayos', 'No odio Axios', 'ayer leí sobre JavaScript', 'rayos ya fue']) {
    assert.equal(detectStyleCorrection(text), null)
  }
  assert.equal(detectStyleCorrection('yo no hablo así')?.action, 'directive')
  assert.equal(detectStyleCorrection('a partir de ahora prefiero un registro formal')?.action, 'directive')
})

test('independent bans persist immediately, suppress style and serialize causal supersedes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hocma-style-'))
  const file = path.join(dir, 'test.db')
  let service = await MemoryService.create(file)
  const db = openDatabase({ path: file })
  try {
    const now = '2026-06-01T12:00:00.000Z'
    for (let i = 0; i < 10; i += 1) service.observeStyle('rayos al toque', now)
    assert.match(service.voiceBlock(now), /"al toque"/)
    const ban = detectStyleCorrection('no vuelvas a decir al toque')!
    const pending = service.applyStyleCorrection(ban)
    assert.ok(service.facts(100).some((f) => f.keyName === ban.keyName && f.confidence === 1))
    assert.equal(service.stylo.activeVector(now).fillers['al toque'], 0)
    assert.ok(!service.voiceBlock(now).includes('al toque'))
    const allow = detectStyleCorrection('Ya puedes volver a usar al toque como antes')!
    assert.equal(allow.action, 'allow')
    const pendingAllow = service.applyStyleCorrection(allow)
    const pendingBan = service.applyStyleCorrection(ban)
    await Promise.all([pending, pendingAllow, pendingBan])
    await service.applyStyleCorrection(detectStyleCorrection('Odio Axios, no lo uses jamás')!)
    assert.ok(service.facts(100).some((f) => f.keyName === ban.keyName))
    assert.ok(service.facts(100).some((f) => f.keyName === 'style_ban:axios'))
    const nodes = db.prepare("SELECT id, status, supersedes_id FROM episodic_memory WHERE summary LIKE '[correction] style_ban:al toque:%' ORDER BY rowid").all() as Array<{ id: string; status: string; supersedes_id: string | null }>
    assert.equal(nodes.length, 3)
    assert.deepEqual(nodes.map((row) => row.status), ['superseded', 'superseded', 'active'])
    assert.equal(nodes[1].supersedes_id, nodes[0].id)
    assert.equal(nodes[2].supersedes_id, nodes[1].id)
    await service.close()
    service = await MemoryService.create(file)
    assert.equal(service.stylo.activeVector(now).fillers['al toque'], 0)
    await service.applyStyleCorrection(allow)
    assert.ok(!service.facts(100).some((f) => f.keyName === ban.keyName))
    assert.ok(service.voiceBlock(now).includes('al toque'))
    assert.ok(service.facts(100).some((f) => f.keyName === 'style_ban:axios'))
  } finally {
    await service.close()
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('corrections are not training samples and legacy veto remains effective', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hocma-legacy-style-'))
  const service = await MemoryService.create(path.join(dir, 'test.db'))
  try {
    service.preference({ category: 'style', keyName: 'style_correction', factValue: 'evitar rayos' })
    await service.applyStyleCorrection(detectStyleCorrection('a partir de ahora prefiero un registro formal')!)
    assert.ok(service.facts(100).some((f) => f.keyName === 'style_ban:rayos'))
    service.observeStyle('no digas rayos')
    assert.equal(service.stylo.activeVector().windows, 0)
    for (let i = 0; i < 5; i += 1) service.observeStyle('rayos')
    assert.ok(!service.voiceBlock().includes('rayos'))
    await service.applyStyleCorrection(detectStyleCorrection('Ya puedes volver a usar rayos como antes')!)
    assert.ok(!service.facts().some((f) => f.factValue === 'evitar rayos'))
    for (let i = 0; i < 5; i += 1) service.observeStyle('rayos')
    assert.match(service.voiceBlock(), /"rayos"/)
  } finally {
    await service.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('both prompt assemblers retain bans despite profile and context saturation', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hocma-prompt-style-'))
  const service = await MemoryService.create(path.join(dir, 'test.db'))
  const db = openDatabase({ path: service.dbPath })
  try {
    await service.applyStyleCorrection(detectStyleCorrection('No digas "al toque"')!)
    for (let i = 0; i < 120; i += 1) service.preference({ category: 'technical', keyName: `fact_${i}`, factValue: 'postgres configuration' })
    const previous = await service.log({ category: 'decision', summary: 'Database PostgreSQL' })
    await service.log({ category: 'decision', summary: 'Database ScyllaDB', rationale: 'rendimiento', supersedesId: previous.id })
    const history = await service.search('Que usabamos antes de ScyllaDB?', 5)
    const payload = await service.context('postgres configuration', 5)
    const historicalBridge = __memoryBridgeTestHooks.buildMemoryBlock({ ...payload, kernel: 'Kiva', memories: history })
    assert.ok(historicalBridge.includes('status=superseded'))
    assert.ok(historicalBridge.includes('rendimiento'))
    const bridge = __memoryBridgeTestHooks.buildMemoryBlock({ ...payload, voice: 'x'.repeat(4000) })
    const expected = 'OVERRIDE: Do NOT emit token "al toque"'
    assert.ok(bridge.includes(expected))
    assert.ok(bridge.includes('# Identity (KIVA)'))
    const embedder = new HashingEmbedder()
    const orchestrator = new TurnOrchestrator({ db, tools: service.tools, retriever: new HybridRetriever(db, embedder) })
    const system = await orchestrator.buildSystemPrompt(history)
    assert.ok(system.includes(expected))
    assert.ok(system.includes('# Identity'))
    assert.ok(system.includes('status=superseded'))
    assert.ok(system.includes('rendimiento'))
  } finally {
    await service.close()
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('casual error prose does not trigger forensic retrieval, error IDs still do', () => {
  const { wantsForensicDetail } = __memoryBridgeTestHooks
  for (const prompt of ['Ayer vi una película donde el personaje cometía un error fatal', 'ayer el deploy fue un desastre']) {
    assert.equal(wantsForensicDetail(prompt), false, prompt)
  }
  for (const prompt of ['error ECONNRESET', 'ERR_CONNECTION_RESET', 'error 500', 'Muéstrame el código completo']) {
    assert.equal(wantsForensicDetail(prompt), true, prompt)
  }
})
