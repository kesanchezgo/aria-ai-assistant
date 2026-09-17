import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

import {
  countTokens,
  prepareTurnMessages,
  spillOversizedCurrentTurn,
  TurnOrchestrator,
  type ChatMessage,
} from '../src/aria-redesign/electron/memory/orchestrator'
import { buildMemoryBlock } from '../src/aria-redesign/src/lib/memoryBridge'
import type { MemoryContextPayload } from '../src/aria-redesign/src/lib/runtimeBridge'
import type { SqliteDb } from '../src/aria-redesign/electron/memory/db'
import type { MemoryTools } from '../src/aria-redesign/electron/memory/tools'
import type { HybridRetriever, ScoredMemory } from '../src/aria-redesign/electron/memory/retrieval'

const tokenTotal = (messages: ChatMessage[]): number => messages.reduce((sum, message) => sum + countTokens(message.content), 0)

const emptyDb = {
  prepare: () => ({ all: () => [], get: () => undefined }),
} as unknown as SqliteDb

const emptyTools = {
  getTaskContext: () => [],
} as unknown as MemoryTools

const emptyRetriever = {
  search: async () => [],
} as unknown as HybridRetriever

function memory(id: string, score: number, summary: string): ScoredMemory {
  return {
    id,
    score,
    summary,
    rationale: 'synthetic rationale',
    status: 'active',
    timestamp: '2026-09-16T00:00:00.000Z',
    scope: 'workspace',
    projectId: null,
    sessionId: null,
    author: 'agent',
    category: 'decision',
    lexicalRank: null,
    vectorRank: null,
    vectorDistance: null,
  }
}

test('current oversized turn spills exact L3 content and sends one bounded reference', () => {
  const original = 'CURRENT-BUDGET-FIXTURE\n' + 'Error: timeout at pool.acquire; structured log data\n'.repeat(900)
  let stored = ''
  let spillCalls = 0
  const prepared = spillOversizedCurrentTurn(original, 96, (content) => {
    spillCalls += 1
    stored = content
    return 'forensic-92'
  })

  assert.equal(spillCalls, 1)
  assert.equal(stored, original)
  assert.equal(prepared.spilled, true)
  assert.equal(prepared.forensicId, 'forensic-92')
  assert.notEqual(prepared.content, original)
  assert.ok(prepared.content.startsWith('CURRENT-BUDGET-FIXTURE'))
  assert.ok(prepared.content.includes('...[truncated; forensic id forensic-92]'))
  assert.ok(countTokens(prepared.content) <= 96)

  const messages = prepareTurnMessages(
    [{ role: 'assistant', content: 'previous answer' }],
    original,
    96,
    (content) => {
      assert.equal(content, original)
      return 'forensic-92'
    },
  )
  assert.equal(messages.filter((message) => message.role === 'user').length, 1)
  assert.equal(messages.filter((message) => message.content === original).length, 0)
  assert.ok(tokenTotal(messages) <= 96)
})

test('runTurn uses the exact spill callback and sends only the bounded current replacement', async () => {
  const original = 'RUN-TURN-BUDGET-FIXTURE\n' + 'Error: timeout at pool.acquire; structured log data\n'.repeat(900)
  let stored = ''
  let captured: ChatMessage[] = []
  const tools = {
    getTaskContext: () => [],
    logForensicArtifact: (raw: unknown) => {
      if (typeof raw === 'object' && raw !== null && 'payload' in raw) stored = String(raw.payload)
      return { id: 'runturn-forensic', sha256: 'synthetic', compressed: false, bytes: original.length }
    },
  } as unknown as MemoryTools
  const orchestrator = new TurnOrchestrator({
    db: emptyDb,
    tools,
    retriever: emptyRetriever,
    budgets: { history: 96 },
  })
  await orchestrator.runTurn({
    chat: async (messages) => {
      captured = messages.map((message) => ({ ...message }))
      return { message: { role: 'assistant', content: 'acknowledged' } }
    },
  }, original, [], { sessionId: 'runturn-92' })

  assert.equal(stored, original)
  assert.equal(captured.filter((message) => message.role === 'user').length, 1)
  assert.equal(captured.filter((message) => message.content === original).length, 0)
  assert.ok(captured.some((message) => message.content.includes('runturn-forensic')))
  assert.ok(tokenTotal(captured.filter((message) => message.role !== 'system')) <= 96)
})

test('system, retrieval, history and bridge memory block obey token overflow budgets', async () => {
  const kernel = fs.readFileSync(new URL('../src/aria-redesign/electron/memory/identity-kernel.es.md', import.meta.url), 'utf8').trim()
  const systemBudget = countTokens(kernel) + 100
  const retrievalBudget = 100
  const historyBudget = 80
  const orchestrator = new TurnOrchestrator({
    db: emptyDb,
    tools: emptyTools,
    retriever: emptyRetriever,
    budgets: { system: systemBudget, retrieval: retrievalBudget, history: historyBudget },
  })
  const memories = [
    memory('low-score', 0.1, 'low score ' + 'optional context '.repeat(200)),
    memory('high-score', 0.9, 'high score ' + 'selected context '.repeat(200)),
    memory('mid-score', 0.5, 'middle score ' + 'optional context '.repeat(200)),
  ]
  const system = await orchestrator.buildSystemPrompt(memories)
  const retrievalHeading = '# Retrieved memories (hybrid RRF)\n'
  const retrievalStart = system.indexOf(retrievalHeading)
  assert.ok(retrievalStart >= 0)
  const retrievalBodyStart = retrievalStart + retrievalHeading.length
  const nextSection = system.indexOf('\n\n# ', retrievalBodyStart)
  const retrievalBody = system.slice(retrievalBodyStart, nextSection < 0 ? system.length : nextSection)
  const systemWithoutRetrieval = system.slice(0, retrievalStart) + (nextSection < 0 ? '' : system.slice(nextSection))

  assert.ok(system.startsWith(`# Identity\n${kernel}\n\n`))
  assert.ok(countTokens(systemWithoutRetrieval) <= systemBudget)
  assert.ok(countTokens(retrievalBody) <= retrievalBudget)
  assert.ok(retrievalBody.includes('id=high-score'))
  assert.ok(!retrievalBody.includes('id=low-score'))

  const current = 'current turn'
  const boundedHistory = prepareTurnMessages(
    [{ role: 'user', content: 'old context '.repeat(200) }, { role: 'assistant', content: 'continue' }],
    current,
    historyBudget,
    () => 'unused',
  )
  assert.ok(tokenTotal(boundedHistory) <= historyBudget)
  assert.equal(boundedHistory.at(-1)?.content, current)

  const bridgePayload: MemoryContextPayload = {
    kernel: 'bridge kernel exact',
    facts: [],
    memories: [],
    voice: 'optional voice '.repeat(400),
    styleConstraints: '# Explicit style corrections\nOVERRIDE: keep this exact instruction',
  }
  const block = buildMemoryBlock(bridgePayload, { maxTokens: 120, maxChars: 5_600 })
  assert.ok(countTokens(block) <= 120)
  assert.ok(block.includes(bridgePayload.kernel))
  assert.ok(block.includes('OVERRIDE: keep this exact instruction'))
  assert.ok(!block.includes(bridgePayload.voice!))
})
