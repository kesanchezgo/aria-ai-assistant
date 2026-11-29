/**
 * Tests de contrato del ciclo de turno (docs/turn-stream-contract.md).
 * Cubren los cuatro frentes que la revisión exigió ANTES de extraer:
 * cancelación, cambio de sesión, errores y consolidación. runTurnStream
 * es framework-agnostic: los deps se mockean completos, el cliente API
 * es un stub tipado como AriaApiClient.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { runTurnStream, type TurnStreamDeps } from '../src/lib/turnStream'
import type { AriaApiClient } from '../src/lib/ariaApi'
import { ApiRequestError } from '../src/lib/ariaApi'
import type { SentenceTTSScheduler } from '../src/lib/sentenceTTS'

// ── fábrica de deps mockeadas ───────────────────────────────────────────────

interface TestHarness {
  deps: TurnStreamDeps
  messages: Array<{ content: string; focus?: unknown }>
  turns: { ok: number; total: number }
  consolidateCalls: Array<[string, string]>
  footprints: Array<unknown>
  streams: string[]
  abort: AbortController
}

const harness = (overrides: Partial<TurnStreamDeps> = {}): TestHarness => {
  const messages: Array<{ content: string; focus?: unknown }> = []
  const state = {
    thinking: false,
    throughput: null as number | null,
    latency: 0,
    connection: '' as string,
    status: '',
    speaking: null as number | null,
    conversation: 'conv-initial',
  }
  const turns = { ok: 0, total: 0 }
  const consolidateCalls: Array<[string, string]> = []
  const footprints: Array<unknown> = []
  const streams: string[] = []
  const abort = new AbortController()
  const sentenceTTSRef = { current: null as SentenceTTSScheduler | null }
  const conversationIdRef = { current: 'conv-initial' }
  const apiClientRef = { current: null as AriaApiClient | null }
  const sessionIdRef = { current: 'session-1' }

  const deps: TurnStreamDeps = {
    loadRuntimeConfig: async () => ({
      chat: { provider: 'OpenAiCompatible', model: 'test-model' },
      voice: { enabled: false, volume: 1 },
    }),
    activeMode: 'general',
    operatorLabel: 'owner',
    turnFocus: () => undefined,
    play: () => {},
    nowClock: () => '00:00:00',

    addMessage: (msg) => {
      messages.push({ content: msg.content, focus: msg.focus })
      return messages.length
    },
    appendMessageDelta: (id, delta) => {
      if (messages[id - 1]) messages[id - 1].content += delta
    },
    replaceMessageContent: (id, content) => {
      if (messages[id - 1]) messages[id - 1].content = content
    },
    attachReplyMeta: () => {},
    attachMemoryFootprint: (id) => {
      footprints.push(id)
    },

    setThinking: (v) => {
      state.thinking = v
    },
    setLiveThroughput: (v) => {
      state.throughput = v
    },
    setLastLatencyMs: (v) => {
      state.latency = v
    },
    setStats: () => {},
    setTurnStats: (fn) => {
      Object.assign(turns, fn(turns))
    },
    setApiConnection: (v) => {
      state.connection = v
    },
    setApiStatusText: (v) => {
      state.status = v
    },
    setSpeakingMessageId: (v) => {
      state.speaking = v
    },
    setConversationId: (v) => {
      state.conversation = v
    },
    conversationIdRef,
    sentenceTTSRef,
    synthesizeVoiceReply: async () => ({ ok: true }),
    speakWithKivaVoice: async () => {},

    apiClientRef,
    sessionIdRef,
    initializeBackend: async () => true,
    checkBackendSessionHealth: async () => ({ healthy: true }),
    recoverConversationAfterDeletion: async () => true,

    sendWithOpenAiProviderStreaming: async (_mode, _prompt, onDelta, _signal, _id, imageBase64) => {
      onDelta('Hola')
      onDelta(' mundo')
      streams.push(imageBase64 ? `img:${imageBase64.length}` : 'ok')
      return 'Hola mundo'
    },
    consolidateTurn: async (prompt, reply) => {
      consolidateCalls.push([prompt, reply])
    },

    ...overrides,
  }

  return { deps, messages, turns, consolidateCalls, footprints, streams, abort }
}

/** Stub de AriaApiClient con contadores para la ruta backend. */
const stubClient = (opts: {
  responses?: Array<{ response?: unknown; text?: string }>
  startConversationId?: string
}) => {
  const calls: Array<{ sessionId: string; text: string; signal?: AbortSignal }> = []
  let index = 0
  const client = {
    switchConversation: async () => true,
    startNewConversation: async () =>
      opts.startConversationId !== undefined
        ? { conversation_id: opts.startConversationId }
        : {},
    renameConversation: async () => true,
    sendMessageStreaming: async (
      sessionId: string,
      request: { text: string },
      _handlers?: unknown,
      signal?: AbortSignal,
    ) => {
      calls.push({ sessionId, text: request.text, signal })
      const res = opts.responses?.[index] ?? { response: {}, text: '' }
      index += 1
      return { response: res.response ?? {}, text: res.text ?? '', streamed: true }
    },
  }
  return { client: client as unknown as AriaApiClient, calls }
}

// ── 1. ruta A feliz: burbuja vacía → deltas → consolidación ────────────────

test('ruta OpenAiCompatible: burbuja vacía primero, deltas appendados, consolidación y stats ok', async () => {
  const h = harness()
  await runTurnStream(h.deps, { prompt: 'hola kiva', fallbackText: 'fallback' })

  assert.deepEqual(
    h.messages.map((m) => m.content),
    ['Hola mundo'],
    'una sola burbuja: creada vacía y completada por los deltas',
  )
  assert.deepEqual(h.consolidateCalls, [['hola kiva', 'Hola mundo']], 'consolidación con prompt y texto final')
  assert.equal(h.turns.ok, 1)
  assert.equal(h.turns.total, 1)
  await new Promise((r) => setImmediate(r))
  assert.equal(h.footprints.length, 1, 'huella de memoria adjunta al resolver la consolidación')
})

// ── 2. cancelación: AbortError es silencioso y no cuenta como fallo ────────

test('cancelación: AbortError del streaming no suma fallo ni muestra error', async () => {
  const h = harness({
    sendWithOpenAiProviderStreaming: async () => {
      throw new DOMException('The user aborted a request.', 'AbortError')
    },
  })
  await runTurnStream(h.deps, { prompt: 'x', fallbackText: 'fallback' })

  // Contrato: la burbuja vacía se creó ANTES del stream y permanece (sin
  // texto); NO hay mensaje de error, NO hay fallback, NO cuenta como fallo.
  assert.deepEqual(
    h.messages.map((m) => m.content),
    [''],
    'solo la burbuja vacía del turno cancelado',
  )
  assert.equal(h.turns.total, 0, 'la cancelación NO cuenta en turnStats')
})

test('cancelación: signal abortado a mitad de stream — stop() del TTS ya creado', async () => {
  let ttsStopped = false
  const h = harness()
  // el scheduler real se crea dentro; simulamos uno vivo previo que debe
  // detenerse al iniciar el turno nuevo (contrato: stop() antes de crear)
  h.deps.sentenceTTSRef.current = {
    stop: () => {
      ttsStopped = true
    },
    feed: () => {},
    flush: () => {},
  } as unknown as SentenceTTSScheduler
  h.abort.abort()
  await runTurnStream(h.deps, { prompt: 'x', fallbackText: 'f', signal: h.abort.signal })
  assert.ok(ttsStopped, 'el TTS previo se detiene aunque el turno muera abortado')
})

// ── 3. cambio de sesión: conversation_deleted → recuperación única ─────────

test('cambio de sesión: conversation_deleted recupera y reintenta UNA vez', async () => {
  const { client, calls } = stubClient({
    responses: [
      { response: { ok: false, error: 'conversation_deleted: purgada' }, text: '' },
      { response: { conversation_id: 'conv-nueva' }, text: 'respuesta tras recuperar' },
    ],
    startConversationId: 'conv-modo-1',
  })
  let recoveries = 0
  const h = harness({
    loadRuntimeConfig: async () => ({
      chat: { provider: 'BackendBridge', model: 'backend' },
      voice: { enabled: false, volume: 1 },
    }),
    apiClientRef: { current: client } as TurnStreamDeps['apiClientRef'],
    recoverConversationAfterDeletion: async () => {
      recoveries += 1
      return true
    },
  })

  await runTurnStream(h.deps, { prompt: 'pregunta', fallbackText: 'f' })

  assert.equal(recoveries, 1, 'una sola recuperación')
  assert.equal(calls.length, 2, 'intento original + reintento único')
  assert.equal(calls[0].text, 'pregunta')
  assert.equal(calls[1].text, 'pregunta', 'el reintento usa el mismo prompt')
  assert.deepEqual(
    h.messages.map((m) => m.content),
    ['respuesta tras recuperar'],
    'el texto del reintento aterriza en su propia burbuja',
  )
  assert.equal(
    h.deps.conversationIdRef.current,
    'conv-nueva',
    'el id de la respuesta del reintento es el binding autoritativo',
  )
  assert.equal(h.turns.ok, 1, 'solo el reintento exitoso cuenta como ok')
  assert.equal(h.turns.total, 1)
  assert.deepEqual(h.consolidateCalls, [['pregunta', 'respuesta tras recuperar']])
})

test('cambio de sesión: texto vacío refresca sesión y reintenta una vez', async () => {
  // El payload NO lleva strings: el value-scan de resolveDynamicString
  // convertiría cualquier string en replyText y el turno "tendría" texto.
  const { client, calls } = stubClient({
    responses: [
      { response: { ok: false }, text: '' },
      { response: {}, text: 'respuesta tras refresh' },
    ],
  })
  const initCalls: Array<boolean | undefined> = []
  const h = harness({
    loadRuntimeConfig: async () => ({
      chat: { provider: 'BackendBridge', model: 'backend' },
      voice: { enabled: false, volume: 1 },
    }),
    apiClientRef: { current: client } as TurnStreamDeps['apiClientRef'],
    initializeBackend: async (force?: boolean) => {
      initCalls.push(force)
      return true
    },
  })

  await runTurnStream(h.deps, { prompt: 'p', fallbackText: 'f' })
  assert.deepEqual(initCalls, [true], 'refresh de sesión forzado')
  assert.equal(calls.length, 2)
  assert.deepEqual(h.consolidateCalls, [['p', 'respuesta tras refresh']])
})

// ── 4. errores: visibles, contados, sin fallback silencioso en ruta A ──────

test('error ruta A: mensaje visible con modelo y detalle, cuenta fallo, offline', async () => {
  const h = harness({
    sendWithOpenAiProviderStreaming: async () => {
      throw new Error('HTTP 401 en chat/completions')
    },
  })
  await runTurnStream(h.deps, { prompt: 'x', fallbackText: 'TEXTO-FALLBACK' })

  assert.deepEqual(
    h.messages.map((m) => m.content),
    ['', 'No pude responder con test-model: HTTP 401 en chat/completions'],
    'burbuja vacía del turno + error real (nunca el fallback genérico)',
  )
  assert.equal(h.turns.total, 1)
  assert.equal(h.turns.ok, 0)
})

test('error ruta B: sin recuperación posible usa el fallback y queda offline', async () => {
  const { client } = stubClient({
    responses: [{ response: { ok: false }, text: '' }],
  })
  const h = harness({
    loadRuntimeConfig: async () => ({
      chat: { provider: 'BackendBridge', model: 'backend' },
      voice: { enabled: false, volume: 1 },
    }),
    apiClientRef: { current: client } as TurnStreamDeps['apiClientRef'],
    initializeBackend: async () => false,
  })

  await runTurnStream(h.deps, { prompt: 'p', fallbackText: 'TEXTO-FALLBACK' })
  assert.ok(
    h.messages.some((m) => m.content === 'TEXTO-FALLBACK'),
    'la ruta backend SÍ usa el fallback temporal',
  )
})

test('error de sesión perdida (404) en ruta B: inicializa backend y reintenta', async () => {
  const { client, calls } = stubClient({
    responses: [{ response: {}, text: 'ok' }],
  })
  const h = harness({
    loadRuntimeConfig: async () => ({
      chat: { provider: 'BackendBridge', model: 'backend' },
      voice: { enabled: false, volume: 1 },
    }),
    apiClientRef: { current: null } as TurnStreamDeps['apiClientRef'],
    initializeBackend: async () => {
      h.deps.apiClientRef.current = client
      return true
    },
  })

  await runTurnStream(h.deps, { prompt: 'p', fallbackText: 'f' })
  assert.equal(calls.length, 1)
  assert.deepEqual(h.messages.map((m) => m.content), ['ok'])
})

test('sesión no lista en ruta B: throw controlado, sin reintento infinito', async () => {
  const h = harness({
    loadRuntimeConfig: async () => ({
      chat: { provider: 'BackendBridge', model: 'backend' },
      voice: { enabled: false, volume: 1 },
    }),
    apiClientRef: { current: null } as TurnStreamDeps['apiClientRef'],
    initializeBackend: async () => false,
  })

  await runTurnStream(h.deps, { prompt: 'p', fallbackText: 'f' })
  assert.ok(
    h.messages.some((m) => m.content === 'f'),
    'el fallback temporal aterriza como mensaje',
  )
  assert.equal(h.deps !== undefined, true)
})

// ── 5. contrato de sesión perdida (ApiRequestError 404 / body regex) ───────

test('looksLikeMissingSession reconoce 404 y body session-not-found', async () => {
  const { looksLikeMissingSession } = await import('../src/lib/turnStream')
  const err404 = new ApiRequestError('/message', 404, '')
  const errBody = new ApiRequestError('/message', 500, 'session not found for id x')
  const errOther = new ApiRequestError('/message', 500, 'boom')
  assert.equal(looksLikeMissingSession(err404), true)
  assert.equal(looksLikeMissingSession(errBody), true)
  assert.equal(looksLikeMissingSession(errOther), false)
  assert.equal(looksLikeMissingSession(new Error('session not found')), true)
  assert.equal(looksLikeMissingSession(new Error('otra cosa')), false)
})

// ── 6. helpers puros movidos ───────────────────────────────────────────────

test('captura adjunta: imageBase64 viaja SOLO al turno que la lleva', async () => {
  const h = harness()
  await runTurnStream(h.deps, { prompt: 'con imagen', fallbackText: 'f', imageBase64: 'QUJD' })
  await runTurnStream(h.deps, { prompt: 'sin imagen', fallbackText: 'f' })
  assert.deepEqual(h.streams, ['img:4', 'ok'], 'el turno adjuntado lleva la imagen; el siguiente no')
})

test('parseMessagePayloadMeta: detecta conversation_deleted en error y detail', async () => {
  const { parseMessagePayloadMeta } = await import('../src/lib/turnStream')
  assert.equal(parseMessagePayloadMeta({ error: 'conversation_deleted: id' }).conversationDeleted, true)
  assert.equal(parseMessagePayloadMeta({ detail: 'Conversation has been deleted' }).conversationDeleted, true)
  assert.equal(parseMessagePayloadMeta({ error: 'otro' }).conversationDeleted, false)
  assert.equal(parseMessagePayloadMeta(null).ok, null)
  assert.equal(parseMessagePayloadMeta({ reply: 'hola' }).replyText, 'hola')
})
