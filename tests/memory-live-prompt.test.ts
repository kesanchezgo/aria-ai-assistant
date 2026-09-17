import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { TestContext } from 'node:test'
import { openDatabase } from '../src/aria-redesign/electron/memory/db'
import { HashingEmbedder } from '../src/aria-redesign/electron/memory/embeddings'
import { HybridRetriever } from '../src/aria-redesign/electron/memory/retrieval'
import { MemoryService, detectStyleCorrection } from '../src/aria-redesign/electron/memory/service'
import { detectRegisterDomain, registerDirective } from '../src/aria-redesign/electron/memory/stylometry'
import { buildMemoryBlock, buildMemoryInstructions, __memoryBridgeTestHooks } from '../src/aria-redesign/src/lib/memoryBridge'
import type { MemoryContextPayload } from '../src/aria-redesign/src/lib/runtimeBridge'

const kernelFile = new URL('../src/aria-redesign/electron/memory/identity-kernel.es.md', import.meta.url)
const kernel = fs.readFileSync(kernelFile, 'utf8').trim()
const limit = 5_600

function openService(file = ':memory:'): MemoryService {
  const db = openDatabase({ path: file })
  const embedder = new HashingEmbedder()
  // Real service, schema and retrieval; deterministic embeddings avoid inference/downloads.
  return Reflect.construct(MemoryService, [db, embedder, new HybridRetriever(db, embedder), file]) as MemoryService
}

function setup(t: TestContext): MemoryService {
  const service = openService()
  t.after(() => service.close())
  return service
}

async function normalPayload(t: TestContext): Promise<MemoryContextPayload> {
  const service = setup(t)
  service.preference({ category: 'technical', keyName: 'database', factValue: 'PostgreSQL' })
  service.setTaskContext({ scope: 'code', keyName: 'db_port', valueJson: '{"port":9090}', ttlSeconds: 3600 })
  await service.log({ category: 'decision', summary: 'PostgreSQL deploy', rationale: 'Transacciones.' })
  service.observeStyle('Revisemos el deploy.')
  service.upsertInterlocutor({ name: 'Colega', relationType: 'colleague', trustScore: 0.5 })
  service.addAspiration({ category: 'career', statement: 'Mejorar el deploy.' })
  await service.applyStyleCorrection(detectStyleCorrection('No digas "al toque"')!)
  return service.context('PostgreSQL deploy', 1, 'code', null, 'Colega')
}

function assertNormalSections(block: string, payload: MemoryContextPayload): void {
  for (const heading of [
    '# Identity (KIVA)', '# Voice modulation', '# Register modulation', '# Interlocutor modulation',
    '# Aspiraciones resonantes', '# Current date', '# Live task state', '# Permanent facts about the user',
    '# Retrieved memories', '# Explicit style corrections',
  ]) assert.ok(block.includes(heading), heading)
  assert.ok(block.startsWith(`# Identity (KIVA)\n${kernel}\n\n`))
  assert.ok(block.includes(payload.voice!))
  assert.ok(block.includes(payload.register!))
  assert.ok(block.includes(payload.interlocutor!.interactionPolicy))
  for (const aspiration of payload.aspirations!) assert.ok(block.includes(aspiration.statement))
  for (const task of payload.task!) assert.ok(block.includes(task.valueJson))
  for (const fact of payload.facts) assert.ok(block.includes(`${fact.keyName}: ${fact.factValue}`))
  for (const memory of payload.memories) {
    assert.ok(block.includes(`id=${memory.id}`))
    assert.ok(block.includes(memory.summary))
    assert.ok(block.includes(memory.rationale!))
    assert.ok(block.includes(`status=${memory.status}`))
  }
  assert.ok(block.endsWith(payload.styleConstraints!))
}

test('live prompt keeps the actual kernel and every normal context section under budget', async (t) => {
  const payload = await normalPayload(t)
  assert.equal(payload.kernel, kernel)
  assert.equal(__memoryBridgeTestHooks.buildMemoryBlock, buildMemoryBlock)
  const before = JSON.stringify(payload)
  const block = buildMemoryBlock(payload)
  assert.ok(block.length <= limit, `normal prompt is ${block.length} chars`)
  assertNormalSections(block, payload)
  assert.equal(JSON.stringify(payload), before)
  assert.equal(fs.readFileSync(kernelFile, 'utf8').trim(), kernel)
})

test('live instructions use the same production assembler and retain the supplied mode profile', async (t) => {
  const payload = await normalPayload(t)
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { ariaDesktop: {
      getRuntimeConfig: async () => ({ memory: { enabled: true } }),
      memoryContext: async (request: { query: string; taskScope: string }) => {
        assert.equal(request.query, 'PostgreSQL deploy')
        assert.equal(request.taskScope, 'code')
        return { ok: true, data: payload }
      },
    } },
  })
  const profile = 'Explica el cambio solicitado y verifica los resultados.'
  const instructions = await buildMemoryInstructions('PostgreSQL deploy', profile, 'code')
  assert.ok(instructions)
  assert.ok(instructions.endsWith(`\n\n${profile}`))
  assertNormalSections(instructions.slice(0, -(profile.length + 2)), payload)
})

test('under-budget payloads do not suffer the former per-field or eight-task caps', () => {
  const payload: MemoryContextPayload = {
    kernel: '', facts: [],
    voice: 'v'.repeat(810), register: 'r'.repeat(410),
    task: Array.from({ length: 9 }, (_, index) => ({
      scope: 'code', projectId: null, keyName: `task_${index}`, valueJson: 't'.repeat(310), updatedAt: '2026-09-15',
    })),
    aspirations: [{ category: 'career', status: 'active', statement: 'a'.repeat(210) }],
    memories: [{ id: 'm1', scope: 'personal', category: 'decision', status: 'superseded', timestamp: '2026-09-15',
      summary: 's'.repeat(310), rationale: 'why'.repeat(70), score: 1 }],
  }
  const block = buildMemoryBlock(payload)
  assert.ok(block.length <= limit)
  assert.ok(block.includes(payload.voice!))
  assert.ok(block.includes(payload.register!))
  assert.ok(block.includes(payload.task![8].valueJson))
  assert.ok(block.includes('[task_8]'))
  assert.ok(block.includes(payload.aspirations![0].statement))
  assert.ok(block.includes(payload.memories[0].summary))
  assert.ok(block.includes(payload.memories[0].rationale!))
  assert.ok(!block.includes('…'))
})

test('a kernel above the former 4400 cap is retained when the full prompt still fits', () => {
  const extended = `${kernel}\n\n${kernel.slice(0, 4_600 - kernel.length - 2)}`
  const block = buildMemoryBlock({ kernel: extended, facts: [], memories: [] })
  assert.equal(extended.length, 4_600)
  assert.ok(block.length <= limit)
  assert.ok(block.startsWith(`# Identity (KIVA)\n${extended}\n\n`))
})

test('saturated modulation cannot starve selected facts, L1, L2 or explicit constraints', async (t) => {
  const payload = await normalPayload(t)
  payload.voice += `\n${'voice detail '.repeat(1000)}`
  payload.register += `\n${'register detail '.repeat(1000)}`
  payload.facts.push(...Array.from({ length: 100 }, (_, index) => ({
    category: 'technical', keyName: `extra_${index}`, factValue: 'optional context '.repeat(100), confidence: 1,
  })))
  payload.task!.push(...Array.from({ length: 100 }, (_, index) => ({
    scope: 'code', projectId: null, keyName: `extra_${index}`, valueJson: 'task context '.repeat(100), updatedAt: '2026-09-15',
  })))
  payload.memories.push(...Array.from({ length: 100 }, (_, index) => ({
    id: `extra_${index}`, scope: 'personal', category: 'decision', timestamp: '2026-09-15', score: 0,
    summary: 'retrieved context '.repeat(100),
  })))
  const block = buildMemoryBlock(payload)
  assert.ok(block.length <= limit, `saturated prompt is ${block.length} chars`)
  assert.ok(block.startsWith(`# Identity (KIVA)\n${kernel}\n\n`))
  for (const text of ['# Permanent facts about the user', 'database: PostgreSQL', '# Live task state', '{"port":9090}',
    '# Retrieved memories', `id=${payload.memories[0].id}`, 'PostgreSQL deploy', 'Transacciones.',
    'OVERRIDE: Do NOT emit token "al toque"']) assert.ok(block.includes(text), text)
  assert.ok(block.endsWith(payload.styleConstraints!))
})

test('kernel and mandatory corrections remain exact even when exceeding the total budget', async (t) => {
  const payload = await normalPayload(t)
  // Repeat the actual asset to test oversized inputs without inventing a persona.
  payload.kernel = `\n${kernel}\n\n${kernel}\n`
  payload.styleConstraints += `\n${payload.styleConstraints}`
  assert.ok(payload.styleConstraints)
  const block = buildMemoryBlock(payload)
  assert.ok(block.length > limit)
  assert.ok(block.startsWith(`# Identity (KIVA)\n${payload.kernel}\n\n`))
  assert.ok(block.endsWith(payload.styleConstraints))
  assert.ok(!block.includes('# Voice modulation'))
})

test('mandatory corrections can exceed the budget without clipping the unchanged actual kernel', async (t) => {
  const payload = await normalPayload(t)
  payload.styleConstraints = payload.styleConstraints!.repeat(30)
  const block = buildMemoryBlock(payload)
  assert.ok(block.length > limit)
  assert.ok(block.startsWith(`# Identity (KIVA)\n${kernel}\n\n`))
  assert.ok(block.endsWith(payload.styleConstraints))
  assert.ok(!block.includes('# Voice modulation'))
})

test('explicit formal/technical requests override topic and chit-chat with accent and ASCII variants', () => {
  for (const text of [
    'hablame estrictamente tecnico, cero modismos', 'háblame estrictamente técnico, cero modismos',
    'HÁBLAME ESTRICTAMENTE TÉCNICO, CERO MODISMOS', 'háblame estrictamente técnico, cero modismos'.normalize('NFD'),
    'háblame\n estrictamente\t técnico, cero modismos', 'responde en un registro formal',
    'a partir de ahora prefiero un registro formal', 'usa un lenguaje técnico',
    'jaja háblame estrictamente técnico sobre el universo',
  ]) assert.equal(detectRegisterDomain(text), 'deep_tech', text)
  for (const [text, domain] of [
    ['hola', 'neutral'], ['jaja qué chévere', 'chit_chat'], ['deadlock en el thread pool', 'deep_tech'],
    ['entropía del universo', 'philosophy'], ['La palabra informal no es una instrucción', 'neutral'],
  ] as const) assert.equal(detectRegisterDomain(text), domain, text)
})

test('saved formal register persists across chit-chat, profile saturation and service reopen until changed', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hocma-live-prompt-'))
  const file = path.join(dir, 'memory.db')
  let service = openService(file)
  t.after(async () => {
    await service.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  for (const directive of ['a partir de ahora prefiero un registro formal', 'hablame estrictamente tecnico, cero modismos']) {
    await service.consolidate(directive, 'Entendido.')
    for (const query of ['hola', 'jaja que maleado', 'oe causa al toque', 'hablemos del universo']) {
      const payload = await service.context(query)
      assert.equal(payload.register, registerDirective('deep_tech'), query)
      assert.ok(payload.styleConstraints.includes(directive))
    }
  }
  for (let index = 0; index < 60; index += 1) {
    service.preference({ category: 'technical', keyName: `fact_${index}`, factValue: 'jaja postgres' })
  }
  await service.close()
  service = openService(file)
  const persisted = await service.context('jaja postgres')
  assert.ok(!persisted.facts.some((fact) => fact.keyName === 'style_correction'))
  assert.equal(persisted.register, registerDirective('deep_tech'))
  assert.ok(buildMemoryBlock(persisted).includes('hablame estrictamente tecnico, cero modismos'))

  const change = 'a partir de ahora prefiero un registro informal, jaja'
  assert.equal((await service.context(change)).register, registerDirective('chit_chat'))
  await service.consolidate(change, 'Entendido.')
  assert.equal((await service.context('jaja que maleado')).register, registerDirective('chit_chat'))
  assert.ok(!(await service.context('hola')).styleConstraints.includes('cero modismos'))
})

test('lexical bans and unrelated style corrections do not force a technical persona', async (t) => {
  const service = setup(t)
  service.preference({ category: 'style', keyName: 'style_correction', factValue: 'evitar kernel' })
  assert.equal((await service.context('jaja')).register, registerDirective('chit_chat'))
  await service.applyStyleCorrection(detectStyleCorrection('yo no hablo así')!)
  assert.equal((await service.context('jaja')).register, registerDirective('chit_chat'))
})
