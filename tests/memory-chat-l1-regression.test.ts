import assert from 'node:assert/strict'
import test from 'node:test'
import type { TestContext } from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { buildRollingSummary, extractDenseFacts } from '../src/aria-redesign/electron/memory/denseFacts'
import { __chatProviderTestHooks, sendWithOpenAiProvider } from '../src/aria-redesign/src/lib/chatProvider'

const { saveTaskState } = __chatProviderTestHooks
type DesktopBridge = NonNullable<Window['ariaDesktop']>
type TaskWrite = Parameters<NonNullable<DesktopBridge['memoryTaskSet']>>[0]
type ChatRequest = Parameters<NonNullable<DesktopBridge['sendChatResponse']>>[0]
type Turn = Parameters<typeof saveTaskState>[1][number]

// Only the window boundary is faked; no core services, native modules or DBs.
function fakeWindow(t: TestContext, overrides: Partial<DesktopBridge> = {}) {
  const writes: TaskWrite[] = []
  const memoryCalls: string[] = []
  const requests: ChatRequest[] = []
  const storage = new Map<string, string>([['aria-main-active-mode', 'code']])
  const state = { configReads: 0, reply: 'Entendido.' }
  const bridge: Partial<DesktopBridge> = {
    getRuntimeConfig: async () => {
      state.configReads += 1
      return { memory: { enabled: true } }
    },
    memoryTaskSet: async (payload) => {
      memoryCalls.push('memoryTaskSet')
      writes.push(payload)
      return { ok: true }
    },
    memoryContext: async () => {
      memoryCalls.push('memoryContext')
      return { ok: true, data: { kernel: '', facts: [], memories: [] } }
    },
    memoryConsolidate: async () => {
      memoryCalls.push('memoryConsolidate')
      return { ok: true }
    },
    memoryForensicSearch: async () => {
      memoryCalls.push('memoryForensicSearch')
      return { ok: true, data: { results: [] } }
    },
    sendChatResponse: async (payload) => {
      requests.push(payload)
      return { ok: true, data: { output_text: state.reply } }
    },
    ...overrides,
  }
  const win = {
    ariaDesktop: bridge as DesktopBridge | undefined,
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
    },
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: win })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  return { win, bridge, writes, memoryCalls, requests, storage, state }
}

function taskValue(writes: TaskWrite[], keyName: string) {
  const matches = writes.filter((write) => write.keyName === keyName)
  assert.equal(matches.length, 1, `one write for ${keyName}`)
  assert.equal(typeof matches[0].valueJson, 'string')
  return JSON.parse(matches[0].valueJson as string)
}

function factValues(writes: TaskWrite[]): Record<string, string> {
  const facts = writes.filter((write) => String(write.keyName).startsWith('fact_'))
  assert.equal(new Set(facts.map((fact) => fact.keyName)).size, facts.length)
  return Object.fromEntries(facts.map((fact) => [fact.keyName, taskValue(facts, String(fact.keyName)).value]))
}

const corrections = [
  { text: 'puerto 8080, no, puerto 9090', key: 'db_port', value: '9090' },
  { text: 'db en :5432, port=6432, puerto 9090', key: 'db_port', value: '9090' },
  { text: 'PUERTO 8080, no, PORT=9090', key: 'db_port', value: '9090' },
  { text: 'v1.2.3, no, version 2.4.6', key: 'version', value: '2.4.6' },
  { text: 'VERSION 1.2.3, no, V2.4.6', key: 'version', value: '2.4.6' },
  { text: 'C:\\repo\\Old.ts, no, D:\\Next\\New.ts', key: 'path', value: 'D:\\Next\\New.ts' },
  { text: '/repo/old.ts, no, /repo/new.ts', key: 'path', value: '/repo/new.ts' },
  { text: 'https://old.test/Old, no, https://new.test/Case?x=Y', key: 'endpoint', value: 'https://new.test/Case?x=Y' },
]

test('renderer dense facts take the last mention per key without leaking regex state', () => {
  for (let repeat = 0; repeat < 3; repeat += 1) {
    for (const { text, key, value } of corrections) {
      const facts = extractDenseFacts(text)
      assert.deepEqual(facts.filter((fact) => fact.key === key), [{ key, value }])
      assert.equal(new Set(facts.map((fact) => fact.key)).size, facts.length)
    }
  }
  assert.deepEqual(extractDenseFacts(''), [])
  assert.deepEqual(extractDenseFacts('En 2026 llegaron 8080 registros a las 10:30'), [])
  const endpoint = `https://example.test/${'A'.repeat(240)}`
  assert.deepEqual(extractDenseFacts(endpoint), [{ key: 'endpoint', value: endpoint.slice(0, 200) }])
})

test('saveTaskState writes final user facts and ignores stale assistant replies', async (t) => {
  const { writes } = fakeWindow(t)
  const prompt = 'puerto 8080, no, puerto 9090; v1.2.3, no, version 2.4.6; C:\\repo\\Old.ts, no, D:\\Next\\New.ts; https://old.test/Old, no, https://new.test/Case?x=Y'
  const reply = 'Usa puerto 8080, version 1.2.3, C:\\repo\\Old.ts y https://old.test/Old'
  const stored: Turn[] = [{ role: 'user', content: prompt }, { role: 'assistant', content: reply }]
  const original = JSON.stringify(stored)
  await saveTaskState('debug', stored, prompt, reply)
  assert.equal(JSON.stringify(stored), original)
  assert.deepEqual(factValues(writes), {
    fact_db_port: '9090', fact_version: '2.4.6', fact_path: 'D:\\Next\\New.ts', fact_endpoint: 'https://new.test/Case?x=Y',
  })
  assert.equal(taskValue(writes, 'rolling_summary').summary,
    `db_port=9090 | version=2.4.6 | path=D:\\Next\\New.ts | endpoint=https://new.test/Case?x=Y | ultima_intencion: ${prompt.slice(0, 200)}`)
  const last = taskValue(writes, 'last_turn')
  assert.equal(last.prompt, prompt)
  assert.equal(last.reply, reply)
  assert.equal(writes.length, 6)
  for (const write of writes) {
    assert.equal(write.scope, 'debug')
    assert.equal(write.ttlSeconds, 604800)
    assert.ok(Number.isFinite(Date.parse(JSON.parse(write.valueJson as string).at)))
  }
})

test('saveTaskState resolves corrections past 1000 characters before limiting values', async (t) => {
  const { writes } = fakeWindow(t)
  const prompt = `puerto 8080, v1.2.3; ${'contexto '.repeat(150)}no: puerto 9090, version 2.4.6`
  const reply = `  ${'respuesta\n'.repeat(100)}  `
  await saveTaskState('code', [{ role: 'user', content: prompt }, { role: 'assistant', content: reply }], prompt, reply)
  assert.deepEqual(factValues(writes), { fact_db_port: '9090', fact_version: '2.4.6' })
  assert.equal(taskValue(writes, 'rolling_summary').summary,
    `db_port=9090 | version=2.4.6 | ultima_intencion: ${prompt.slice(0, 200)}`)
  assert.equal(taskValue(writes, 'last_turn').prompt, prompt.slice(0, 300))
  assert.equal(taskValue(writes, 'last_turn').reply, reply.replace(/\s+/g, ' ').trim().slice(0, 500))
})

test('saveTaskState never creates assistant-only facts and keeps earlier user facts in the summary', async (t) => {
  const { writes } = fakeWindow(t)
  const prompt = 'continua'
  const reply = 'puerto 8080, version 1.2.3, C:\\repo\\Old.ts y https://old.test/api'
  const stored: Turn[] = [{ role: 'user', content: prompt }, { role: 'assistant', content: reply }]
  await saveTaskState('code', stored, prompt, reply)
  assert.deepEqual(factValues(writes), {})
  assert.equal(taskValue(writes, 'rolling_summary').summary, 'ultima_intencion: continua')
  writes.length = 0
  await saveTaskState('code', [{ role: 'user', content: 'puerto 9090' }, ...stored], prompt, reply)
  assert.deepEqual(factValues(writes), {})
  assert.equal(taskValue(writes, 'rolling_summary').summary, 'db_port=9090 | ultima_intencion: continua')
})

test('rolling summary retains the message window and budgets without trusting other roles', () => {
  const untrusted = ['assistant', 'tool', 'system', 'agent'].map((role) => ({ role, content: 'puerto 8080, v1.2.3' }))
  assert.equal(buildRollingSummary([]), '')
  assert.equal(buildRollingSummary(untrusted), '')
  assert.equal(buildRollingSummary([{ role: 'user', content: 'continua' }, ...untrusted]), 'ultima_intencion: continua')
  const first = { role: 'user', content: 'puerto 8080' }
  const filler = Array.from({ length: 11 }, () => ({ role: 'user', content: 'seguimos' }))
  assert.equal(buildRollingSummary([first, ...filler]), 'db_port=8080 | ultima_intencion: seguimos')
  assert.equal(buildRollingSummary([first, ...filler, { role: 'assistant', content: 'puerto 8080' }]), 'ultima_intencion: seguimos')
  assert.equal(buildRollingSummary([{ role: 'user', content: 'x'.repeat(250) }]), `ultima_intencion: ${'x'.repeat(200)}`)
  const long = `puerto 8080 version 1.2.3 /repo/${'a'.repeat(210)}.ts https://example.test/${'b'.repeat(210)}`
  assert.ok(buildRollingSummary([{ role: 'user', content: long }]).length <= 800)
})

for (const config of [{}, { memory: {} }, { memory: { enabled: true } }]) {
  test(`saveTaskState keeps memoryBridge opt-out semantics for ${JSON.stringify(config)}`, async (t) => {
    const { writes } = fakeWindow(t, { getRuntimeConfig: async () => config })
    await saveTaskState('code', [{ role: 'user', content: 'puerto 9090' }], 'puerto 9090', 'ok')
    assert.deepEqual(factValues(writes), { fact_db_port: '9090' })
  })
}

for (const failure of ['disabled', 'config-rejected', 'config-missing', 'bridge-missing', 'task-api-missing'] as const) {
  test(`saveTaskState is fail-closed with no memory IPC when ${failure}`, async (t) => {
    const fake = fakeWindow(t)
    if (failure === 'disabled') fake.bridge.getRuntimeConfig = async () => ({ memory: { enabled: false } })
    if (failure === 'config-rejected') fake.bridge.getRuntimeConfig = async () => { throw new Error('config unavailable') }
    if (failure === 'config-missing') Reflect.deleteProperty(fake.bridge, 'getRuntimeConfig')
    if (failure === 'bridge-missing') fake.win.ariaDesktop = undefined
    if (failure === 'task-api-missing') delete fake.bridge.memoryTaskSet
    await assert.doesNotReject(saveTaskState('code', [{ role: 'user', content: 'puerto 9090' }], 'puerto 9090', 'puerto 8080'))
    assert.deepEqual(fake.memoryCalls, [])
    assert.deepEqual(fake.writes, [])
  })
}

test('saveTaskState awaits configuration and rechecks it on subsequent turns', async (t) => {
  const fake = fakeWindow(t)
  let resolveConfig!: (config: { memory: { enabled: boolean } }) => void
  fake.bridge.getRuntimeConfig = () => new Promise((resolve) => { resolveConfig = resolve })
  const pending = saveTaskState('code', [{ role: 'user', content: 'puerto 9090' }], 'puerto 9090', 'ok')
  assert.deepEqual(fake.memoryCalls, [])
  resolveConfig({ memory: { enabled: false } })
  await pending
  assert.deepEqual(fake.memoryCalls, [])
  fake.bridge.getRuntimeConfig = async () => ({ memory: { enabled: true } })
  await saveTaskState('code', [{ role: 'user', content: 'puerto 9090' }], 'puerto 9090', 'ok')
  assert.deepEqual(factValues(fake.writes), { fact_db_port: '9090' })
  fake.writes.length = 0
  fake.memoryCalls.length = 0
  fake.bridge.getRuntimeConfig = async () => ({ memory: { enabled: false } })
  await saveTaskState('code', [{ role: 'user', content: 'puerto 10001' }], 'puerto 10001', 'ok')
  assert.deepEqual(fake.memoryCalls, [])
})

test('saveTaskState remains fail-soft when task IPC rejects', async (t) => {
  const attempted: string[] = []
  const fake = fakeWindow(t, {
    memoryTaskSet: async ({ keyName }) => {
      attempted.push(String(keyName))
      throw new Error('task write unavailable')
    },
  })
  const stored: Turn[] = [{ role: 'user', content: 'puerto 9090 version 2.4.6' }]
  await assert.doesNotReject(saveTaskState('code', stored, stored[0].content, 'ok'))
  assert.deepEqual(attempted, ['last_turn'])
  attempted.length = 0
  fake.bridge.memoryTaskSet = async ({ keyName }) => {
    attempted.push(String(keyName))
    if (keyName !== 'last_turn') throw new Error('secondary write unavailable')
    return { ok: true }
  }
  await assert.doesNotReject(saveTaskState('code', stored, stored[0].content, 'ok'))
  assert.deepEqual(attempted, ['last_turn', 'rolling_summary', 'fact_db_port', 'fact_version'])
})

test('real chat API persists user corrections across turns, never assistant echoes', async (t) => {
  const fake = fakeWindow(t)
  const steps = [
    { prompt: 'puerto 7070, no, puerto 8080; version 1.2.3', reply: 'Usa puerto 7070 y version 0.1.0', port: '8080' },
    { prompt: 'Correccion: puerto 8080, no, puerto 9090', reply: 'Como dije antes: puerto 8080 y version 0.1.0', port: '9090' },
    { prompt: 'seguimos con eso', reply: 'puerto 7070', port: '9090' },
    { prompt: 'Ahora port=10001', reply: 'Recapitulo: puerto 9090', port: '10001' },
  ]
  for (const [index, { prompt, reply, port }] of steps.entries()) {
    fake.writes.length = 0
    fake.state.reply = reply
    assert.equal(await sendWithOpenAiProvider('code', prompt), reply)
    // All fake bridge operations resolve immediately; drain fire-and-forget work
    // before inspecting it or restoring window, without sleeps or live I/O.
    await nextTurn()
    assert.equal(taskValue(fake.writes, 'rolling_summary').summary,
      `db_port=${port} | version=1.2.3 | ultima_intencion: ${prompt}`)
    assert.deepEqual(factValues(fake.writes), index === 0
      ? { fact_db_port: port, fact_version: '1.2.3' }
      : index === 2 ? {} : { fact_db_port: port })
    for (const write of fake.writes) {
      assert.equal(write.scope, 'code')
      assert.equal(write.ttlSeconds, 604800)
    }
  }
  assert.equal(fake.requests.length, steps.length)
  assert.ok(fake.memoryCalls.includes('memoryContext'))
  assert.ok(fake.memoryCalls.includes('memoryConsolidate'))
  const histories = JSON.parse(fake.storage.get('aria-chat-history-v1')!)
  // Revisión A4: la clave del historial lleva el operador confirmado como
  // prefijo (owner:OpenAiCompatible:code) — el L0 del proveedor es por-operador.
  assert.equal(histories['owner:OpenAiCompatible:code'].length, steps.length * 2)
})

for (const failure of ['disabled', 'config-rejected'] as const) {
  test(`real chat API still replies and saves L0 with zero memory IPC when ${failure}`, async (t) => {
    const fake = fakeWindow(t, {
      getRuntimeConfig: async () => {
        if (failure === 'config-rejected') throw new Error('config unavailable')
        return { memory: { enabled: false } }
      },
    })
    fake.state.reply = 'Respuesta sin memoria: puerto 8080'
    const prompt = 'Dame el puerto exacto: puerto 9090'
    assert.equal(await sendWithOpenAiProvider('code', prompt), fake.state.reply)
    await nextTurn()
    assert.equal(fake.requests.length, 1)
    assert.deepEqual(fake.memoryCalls, [])
    assert.deepEqual(fake.writes, [])
    const histories = JSON.parse(fake.storage.get('aria-chat-history-v1')!)
    assert.deepEqual(histories['owner:OpenAiCompatible:code'], [
      { role: 'user', content: prompt }, { role: 'assistant', content: fake.state.reply },
    ])
  })
}
