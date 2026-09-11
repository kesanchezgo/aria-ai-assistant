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
    'trg_episodic_ai',
    'trg_episodic_au',
  ]) {
    assert.ok(tables.includes(expected), `missing ${expected}`)
  }
  assert.equal(Number(db.pragma('user_version', { simple: true })), 1)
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
