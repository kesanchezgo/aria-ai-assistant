/**
 * Aislamiento del historial L0 entre operadores (revisión A4): los turnos
 * que sendWithOpenAiProviderStreaming envía como input[] al modelo viven
 * bajo clave `${operator}:${provider}:${mode}`. Sin esto, owner hablaba,
 * cambiaba a stranger y el modelo recibía los turnos crudos de owner como
 * contexto del turno de stranger. También cubre clearChatHistory (NUEVA
 * LÍNEA DE TIEMPO y factory reset).
 */
import test from 'node:test'
import assert from 'node:assert/strict'

// Shim de window.localStorage ANTES de importar chatProvider (node no tiene
// window; el módulo accede solo dentro de funciones).
const backing = new Map<string, string>()
const storage = {
  getItem: (k: string) => (backing.has(k) ? (backing.get(k) as string) : null),
  setItem: (k: string, v: string) => void backing.set(k, String(v)),
  removeItem: (k: string) => void backing.delete(k),
}
type StreamEvent = { requestId: string; type: 'chunk' | 'done' | 'phase'; chunk?: string; error?: string }
const listeners: Array<(ev: StreamEvent) => void> = []
let captured: Array<{ requestId: string; input: unknown; instructions?: string }> = []

;(globalThis as unknown as { window: unknown }).window = {
  localStorage: storage,
  ariaDesktop: {
    // el puente de streaming CAPTURA el input[] que iría al modelo
    chatResponseStream: async (payload: { requestId: string; input: unknown; instructions?: string }) => {
      captured.push(payload)
      const ev: StreamEvent = { requestId: payload.requestId, type: 'chunk', chunk: 'ack' }
      for (const l of listeners) l(ev)
      const done: StreamEvent = { requestId: payload.requestId, type: 'done' }
      for (const l of listeners) l(done)
      return { ok: true }
    },
    onChatStreamEvent: (listener: (ev: StreamEvent) => void) => {
      listeners.push(listener)
      return () => {
        const i = listeners.indexOf(listener)
        if (i >= 0) listeners.splice(i, 1)
      }
    },
    chatStreamAbort: async () => undefined,
  },
}

const { configureChatHistoryOperator, clearChatHistory, sendWithOpenAiProviderStreaming } = await import('../src/lib/chatProvider')
const rawStorage = () => backing.get('aria-chat-history-v1') ?? '{}'

const wipeCaptured = () => {
  captured = []
}

test('A4: los turnos de owner jamás entran en el input[] de stranger', async () => {
  backing.clear()
  wipeCaptured()

  configureChatHistoryOperator('owner')
  await sendWithOpenAiProviderStreaming('general', 'MARCA-SECRETA-OWNER-7731', () => {})
  assert.ok(captured.length >= 1, 'el turno de owner llegó al puente')
  const ownerInput = JSON.stringify(captured[captured.length - 1].input)
  assert.ok(ownerInput.includes('MARCA-SECRETA-OWNER-7731'), 'el turno actual del propio owner viaja en input')

  // segundo turno de owner: la historia previa de owner SÍ se envía (mismo operador)
  wipeCaptured()
  await sendWithOpenAiProviderStreaming('general', 'segunda-pregunta-owner', () => {})
  const ownerSecond = JSON.stringify(captured[captured.length - 1].input)
  assert.ok(ownerSecond.includes('MARCA-SECRETA-OWNER-7731'), 'el historial del PROPIO operador es contexto legítimo')

  // stranger envía: la historia de owner NO puede aparecer en su input
  configureChatHistoryOperator('stranger')
  wipeCaptured()
  await sendWithOpenAiProviderStreaming('general', 'pregunta-de-stranger', () => {})
  const strangerInput = JSON.stringify(captured[captured.length - 1].input)
  assert.ok(strangerInput.includes('pregunta-de-stranger'))
  assert.equal(strangerInput.includes('MARCA-SECRETA-OWNER-7731'), false, 'FUGA: turnos de owner en el input de stranger')
  assert.equal(strangerInput.includes('segunda-pregunta-owner'), false, 'FUGA: historial previo de owner en el input de stranger')
})

test('A4: clearChatHistory({ operator }) vacía SOLO ese interlocutor', async () => {
  backing.clear()
  configureChatHistoryOperator('owner')
  await sendWithOpenAiProviderStreaming('general', 'entrada-owner', () => {})
  configureChatHistoryOperator('mateo')
  await sendWithOpenAiProviderStreaming('general', 'entrada-mateo', () => {})

  const before = rawStorage()
  assert.ok(before.includes('entrada-owner') && before.includes('entrada-mateo'))

  clearChatHistory({ operator: 'owner' })
  const after = rawStorage()
  assert.equal(after.includes('entrada-owner'), false, 'el historial de owner se vació')
  assert.ok(after.includes('entrada-mateo'), 'el de mateo sobrevive')
  clearChatHistory()
})

test('A4: NUEVA LÍNEA DE TIEMPO (operator+mode) y factory reset (todo)', async () => {
  backing.clear()
  configureChatHistoryOperator('owner')
  await sendWithOpenAiProviderStreaming('general', 'turno-general', () => {})
  await sendWithOpenAiProviderStreaming('code', 'turno-code', () => {})

  // nueva línea de tiempo: solo el modo actual del operador
  clearChatHistory({ operator: 'owner', mode: 'general' })
  const blob = rawStorage()
  assert.equal(blob.includes('turno-general'), false, 'el modo general se vació')
  assert.ok(blob.includes('turno-code'), 'el modo code sobrevive')

  // factory reset: TODO incluidas claves legadas sin operador
  storage.setItem('aria-chat-history-v1', JSON.stringify({
    'legacy-key-sin-operador': [{ role: 'user', content: 'legado' }],
  }))
  clearChatHistory()
  assert.equal(backing.has('aria-chat-history-v1'), false, 'el storage entero queda vacío')
})
