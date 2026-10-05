// Regresiones del agent loop (agentLoop.ts) — sin Electron, con postChat falso.
// Cubre el hallazgo del review: tool_calls en TODAS las rondas → exactamente
// MAX_TOOL_ROUNDS ejecuciones + aviso VISIBLE (no salida silenciosa).
// Corre con el runner oficial: scripts/run-memory-tests.js (node --test)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runAgentStreamLoop, MAX_TOOL_ROUNDS } from '../electron/main/agentLoop'
import type { ToolAuditEntry } from '../electron/main/tools-agent'

const enc = new TextEncoder()

/** Body SSE sintético con tool_calls fragmentadas (formato OpenAI indexado). */
function toolCallBody(name: string, args: string, callId = 'c1'): ReadableStream<Uint8Array> {
  const chunks = [
    `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: callId, function: { name, arguments: args.slice(0, 2) } }] } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(2) } }] } }] })}\n\n`,
    'data: [DONE]\n\n',
  ]
  return new ReadableStream({
    start(c) { for (const ch of chunks) c.enqueue(enc.encode(ch)); c.close() },
  })
}

function textBody(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(c) {
      c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`))
      c.enqueue(enc.encode('data: [DONE]\n\n'))
      c.close()
    },
  })
}

function makeResponse(body: ReadableStream<Uint8Array>): Response {
  return { ok: true, body } as unknown as Response
}

function makeDeps(
  postChat: (body: Record<string, unknown>, budgetMs: number) => Promise<Response>,
  deltas: string[],
  audits: Array<{ tool: string; ok: boolean }>,
) {
  return {
    postChat,
    assertOk: async (r: Response) => { if (!r.ok) throw new Error('http error') },
    armTimer: () => setTimeout(() => {}, 10_000),
    clearTimer: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    pushDelta: (d: string) => deltas.push(d),
    auditTool: async (e: ToolAuditEntry) => { audits.push({ tool: e.tool, ok: e.ok }) },
  }
}

const noopExecute = async (name: string, args: Record<string, unknown>): Promise<ToolAuditEntry> => ({
  tool: name, args, result: 'ok', ok: true, timestamp: new Date().toISOString(),
})

const baseParams = {
  timeoutMs: 60_000,
  requestBody: { model: 'test', messages: [{ role: 'user', content: 'x' }] },
  activeOperator: 'owner',
  memorySearch: async () => 'mem',
  controller: new AbortController(),
}

test('límite del agente: tool_calls en TODAS las rondas → MAX ejecuciones + aviso visible', async () => {
  let toolExecutions = 0
  const deltas: string[] = []
  const audits: Array<{ tool: string; ok: boolean }> = []
  await runAgentStreamLoop({
    deps: makeDeps(async () => makeResponse(toolCallBody('list_files', '{}')), deltas, audits),
    ...baseParams,
    tools: [{ type: 'function', function: { name: 'list_files', description: '', parameters: {} } }],
    executeAgentTool: async (name, args) => {
      toolExecutions++
      return { tool: name, args, result: 'ok', ok: true, timestamp: new Date().toISOString() }
    },
  })
  assert.equal(toolExecutions, MAX_TOOL_ROUNDS, `ejecuciones: ${toolExecutions} (deben ser exactamente ${MAX_TOOL_ROUNDS})`)
  assert.ok(deltas.some((d) => d.includes('Límite de')), `el agotamiento debe avisar en el chat: ${JSON.stringify(deltas).slice(0, 200)}`)
})

test('multi-ronda encadenada: dos rondas de herramientas y respuesta final', async () => {
  let round = 0
  const deltas: string[] = []
  const audits: Array<{ tool: string; ok: boolean }> = []
  await runAgentStreamLoop({
    deps: makeDeps(async () => {
      round++
      if (round === 1) return makeResponse(toolCallBody('list_files', '{}', 'c-list'))
      if (round === 2) return makeResponse(toolCallBody('read_file', '{"path":"package.json"}', 'c-read'))
      return makeResponse(textBody('El paquete se llama aria-redesign'))
    }, deltas, audits),
    ...baseParams,
    tools: [
      { type: 'function', function: { name: 'list_files', description: '', parameters: {} } },
      { type: 'function', function: { name: 'read_file', description: '', parameters: {} } },
    ],
    executeAgentTool: noopExecute,
  })
  assert.equal(round, 3, `rondas: ${round}`)
  assert.ok(deltas.join('').includes('aria-redesign'), 'la respuesta final llega al usuario')
})

test('argumentos desmesurados: rechazados y auditados, sin ejecutar la herramienta', async () => {
  const bigArgs = `{"path":"${'a'.repeat(5_000)}"}`
  const deltas: string[] = []
  const audits: Array<{ tool: string; ok: boolean }> = []
  await runAgentStreamLoop({
    deps: makeDeps((() => {
      let round = 0
      return async () => {
        round++
        if (round === 1) return makeResponse(toolCallBody('read_file', bigArgs, 'c-big'))
        return makeResponse(textBody('hecho'))
      }
    })(), deltas, audits),
    ...baseParams,
    tools: [{ type: 'function', function: { name: 'read_file', description: '', parameters: {} } }],
    executeAgentTool: async () => {
      throw new Error('la herramienta NO debió ejecutarse')
    },
  })
  assert.equal(audits.length, 1)
  assert.equal(audits[0].ok, false, 'la tool call desmesurada se audita como rechazada')
  assert.ok(deltas.join('').includes('hecho'), 'el turno continúa hasta la respuesta final')
})

test('error del loop: el deadline se cancela (sin timer huérfano ni abort tardío)', async () => {
  process.env.KIVA_AGENT_BUDGET_MS = String(100)
  const controller = new AbortController()
  const deltas: string[] = []
  const audits: Array<{ tool: string; ok: boolean }> = []
  await assert.rejects(
    runAgentStreamLoop({
      deps: makeDeps(async () => {
        throw new Error('fallo de red inmediato')
      }, deltas, audits),
      ...baseParams,
      controller,
      tools: [{ type: 'function', function: { name: 'list_files', description: '', parameters: {} } }],
      executeAgentTool: noopExecute,
    }),
    /fallo de red/,
  )
  assert.equal(controller.signal.aborted, false, 'el deadline NO debe dispararse tras un error del loop')
  await new Promise((r) => setTimeout(r, 200))
  assert.equal(controller.signal.aborted, false, 'el timer huérfano disparó el abort 150ms después (deadline sin finally)')
  process.env.KIVA_AGENT_BUDGET_MS = ''
})

test('Responses API: una ronda de streaming, sin tools ni body híbrido', async () => {
  const deltas: string[] = []
  const audits: Array<{ tool: string; ok: boolean }> = []
  const seenBodies: Array<Record<string, unknown>> = []
  await runAgentStreamLoop({
    deps: makeDeps(async (body) => {
      seenBodies.push(body)
      return makeResponse(textBody('respuesta responses'))
    }, deltas, audits),
    ...baseParams,
    requestBody: { model: 'test', instructions: 'sys', input: [{ role: 'user', content: 'x' }] },
    tools: [{ type: 'function', function: { name: 'list_files', description: '', parameters: {} } }],
    executeAgentTool: async () => {
      throw new Error('las herramientas NO debían ejecutarse con Responses API')
    },
  })
  assert.ok(seenBodies.every((b) => !('messages' in b)), `el body no debe llevar messages en shape Responses: ${JSON.stringify(seenBodies[0]).slice(0, 160)}`)
  assert.ok(seenBodies.every((b) => !('tools' in b)), 'sin tools en shape Responses')
  assert.ok(deltas.some((d) => d.includes('chat/completions')), 'aviso visible de tools desactivadas')
  assert.ok(deltas.join('').includes('respuesta responses'), 'la respuesta final llega al usuario')
})

test('presupuesto agotado: abort en vuelo con motivo visible en el chat', async () => {
  process.env.KIVA_AGENT_BUDGET_MS = String(2_500)
  const deltas: string[] = []
  const audits: Array<{ tool: string; ok: boolean }> = []
  let caught = false
  try {
    await runAgentStreamLoop({
      deps: makeDeps(async () => {
        // stream que NUNCA cierra: el deadline debe abortarlo en vuelo
        return makeResponse(new ReadableStream({
          start(c) { c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"parcial"}}]}\n\n')) }, // nunca close
        }))
      }, deltas, audits),
      ...baseParams,
      tools: [{ type: 'function', function: { name: 'list_files', description: '', parameters: {} } }],
      executeAgentTool: noopExecute,
    })
  } catch (e) {
    caught = true
    assert.match(String(e), /Presupuesto de tiempo/)
  }
  process.env.KIVA_AGENT_BUDGET_MS = ''
  assert.ok(caught, 'el presupuesto agotado debe abortar el turno con error visible')
})
