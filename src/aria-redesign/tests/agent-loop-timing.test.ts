/**
 * Trazas 2b: las marcas de fase del agent loop separan la espera del
 * proveedor (vendor_wait), la duración del stream por ronda, la ejecución
 * por herramienta y el discovery sin stream. Regression: sin esto, una
 * respuesta lenta es indistinguible entre proxy lento y tool lenta.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { runAgentStreamLoop } from '../electron/main/agentLoop'
import type { AgentPhaseMark } from '../electron/main/agentLoop'

const sse = (chunks: string[]) => new ReadableStream<Uint8Array>({
  start(c) {
    const enc = new TextEncoder()
    for (const chunk of chunks) c.enqueue(enc.encode(chunk))
    c.close()
  },
})

const sseResponse = (chunks: string[]) =>
  new Response(sse(chunks), { status: 200, headers: { 'content-type': 'text/event-stream' } })

const line = (obj: unknown) => `data: ${JSON.stringify(obj)}\n\n`

/** Chunks de un solo delta de texto (respuesta final, sin herramientas). */
const textOnlyChunks = [
  line({ choices: [{ delta: { content: 'Hola' } }] }),
  line({ choices: [{ delta: { content: ' mundo' } }] }),
  'data: [DONE]\n\n',
]

/** Dos rondas: r1 pide una tool, r2 responde texto final. */
const toolThenFinal = (toolName: string) => [
  line({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: toolName, arguments: '{}' } }] } }] }),
  'data: [DONE]\n\n',
]

test('fases: vendor_wait + stream_round se emiten en orden para texto simple', async () => {
  const marks: AgentPhaseMark[] = []
  await runAgentStreamLoop({
    deps: {
      postChat: async () => sseResponse(textOnlyChunks),
      assertOk: async () => {},
      armTimer: () => 0 as unknown as ReturnType<typeof setTimeout>,
      clearTimer: () => {},
      pushDelta: () => {},
      auditTool: async () => {},
      onPhase: (m) => marks.push(m),
    },
    timeoutMs: 5_000,
    requestBody: { messages: [{ role: 'user', content: 'hi' }] },
    tools: [],
    activeOperator: 'owner',
    executeAgentTool: async () => { throw new Error('no tools esperadas') },
    memorySearch: async () => '',
    controller: new AbortController(),
  })
  assert.equal(marks.length, 2, `esperaba vendor_wait+stream_round, llegó: ${JSON.stringify(marks)}`)
  assert.equal(marks[0].phase, 'vendor_wait')
  assert.equal(marks[0].round, 1)
  assert.ok(marks[0].ms >= 0)
  assert.equal(marks[1].phase, 'stream_round')
  assert.ok(marks[1].ms >= marks[0].ms, 'stream_round cubre al menos vendor_wait')
  assert.ok(marks[1].at, 'marca con timestamp ISO')
})

test('fases: tool_exec registra el nombre y la duración de la herramienta', async () => {
  const marks: AgentPhaseMark[] = []
  const chunks = [...toolThenFinal('log_episodic_memory'), ...textOnlyChunks.map((l) => l)]
  let call = 0
  const bodies: string[] = []
  await runAgentStreamLoop({
    deps: {
      postChat: async (body) => {
        call++
        bodies.push(JSON.stringify(body))
        return sseResponse(call === 1 ? chunks.slice(0, 2) : textOnlyChunks)
      },
      assertOk: async () => {},
      armTimer: () => 0 as unknown as ReturnType<typeof setTimeout>,
      clearTimer: () => {},
      pushDelta: () => {},
      auditTool: async () => {},
      onPhase: (m) => marks.push(m),
    },
    timeoutMs: 5_000,
    requestBody: { messages: [{ role: 'user', content: 'guarda esto' }] },
    tools: [{ type: 'function', riskTier: 1, function: { name: 'log_episodic_memory', description: 'x', parameters: {} } }],
    activeOperator: 'owner',
    executeAgentTool: async () => {
      await new Promise((r) => setTimeout(r, 25))
      return { tool: 'log_episodic_memory', args: {}, timestamp: new Date().toISOString(), result: 'ok', ok: true }
    },
    memorySearch: async () => '',
    controller: new AbortController(),
  })
  const toolMark = marks.find((m) => m.phase === 'tool_exec')
  assert.ok(toolMark, `falta tool_exec en ${JSON.stringify(marks)}`)
  assert.equal(toolMark.tool, 'log_episodic_memory')
  assert.equal(toolMark.round, 1)
  assert.ok(toolMark.ms >= 20, `la tool duró ~25ms, marcó ${toolMark.ms}ms`)
  // vendor_wait de la ronda 2 también presente (tool-only round 1 + texto ronda 2)
  assert.ok(marks.some((m) => m.phase === 'vendor_wait' && m.round === 2), 'ronda 2 tiene su vendor_wait')
})

test('fases: ronda solo-tool_calls sin texto emite vendor_wait igualmente', async () => {
  // En una ronda que SOLO produce tool_calls (sin deltas de contenido),
  // onDelta nunca dispara: el vendor_wait se emite al cierre del stream.
  const marks: AgentPhaseMark[] = []
  await runAgentStreamLoop({
    deps: {
      postChat: async () => sseResponse(toolThenFinal('read_file')),
      assertOk: async () => {},
      armTimer: () => 0 as unknown as ReturnType<typeof setTimeout>,
      clearTimer: () => {},
      pushDelta: () => {},
      auditTool: async () => {},
      onPhase: (m) => marks.push(m),
    },
    timeoutMs: 5_000,
    requestBody: { messages: [{ role: 'user', content: 'lee x' }] },
    tools: [{ type: 'function', riskTier: 0, function: { name: 'read_file', description: 'x', parameters: {} } }],
    activeOperator: 'owner',
    executeAgentTool: async () => ({ tool: 'read_file', args: {}, timestamp: new Date().toISOString(), result: 'contenido', ok: true }),
    memorySearch: async () => '',
    controller: new AbortController(),
  })
  // ronda 1: tool-only → vendor_wait al cierre; ronda 2: texto normal
  assert.ok(marks.some((m) => m.phase === 'vendor_wait' && m.round === 1), `falta vendor_wait r1: ${JSON.stringify(marks)}`)
})

test('fases: sin onPhase el loop no falla (dep opcional)', async () => {
  await assert.doesNotReject(() =>
    runAgentStreamLoop({
      deps: {
        postChat: async () => sseResponse(textOnlyChunks),
        assertOk: async () => {},
        armTimer: () => 0 as unknown as ReturnType<typeof setTimeout>,
        clearTimer: () => {},
        pushDelta: () => {},
        auditTool: async () => {},
      },
      timeoutMs: 5_000,
      requestBody: { messages: [{ role: 'user', content: 'hi' }] },
      tools: [],
      activeOperator: 'owner',
      executeAgentTool: async () => { throw new Error('no tools') },
      memorySearch: async () => '',
      controller: new AbortController(),
    }),
  )
})
