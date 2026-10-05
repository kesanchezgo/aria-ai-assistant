// consumeSseStream: stream activo largo NO debe morir por idle, un stream
// estancado SÍ, y la cancelación externa corta de inmediato.
// Ejecutar: npx tsx tests/sse-stream.test.ts  (desde src/aria-redesign)
import { consumeSseStream, extractSseDelta, SseIdleTimeoutError } from '../electron/main/sseStream'

let pass = 0
let fail = 0
const check = (n: string, ok: boolean, info = '') => {
  if (ok) pass++
  else { fail++; console.log(`FAIL ${n} — ${info}`) }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const enc = new TextEncoder()

/** Body SSE sintético: emite cada chunk con delay y cierra al final. */
function sseBody(chunks: string[], delayMs = 0): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async start(c) {
      for (const ch of chunks) {
        if (delayMs) await sleep(delayMs)
        c.enqueue(enc.encode(ch))
      }
      c.close()
    },
  })
}

/** Body que emite UNA vez y se queda mudo para siempre (upstream colgado). */
function stalledBody(first: string): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(c) { c.enqueue(enc.encode(first)) }, // nunca cierra
  })
}

const chatDelta = (t: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`

// ── TEST 1: stream activo largo (4s total) con idle 1s → completa, no aborta ──
// Si lastDataTime no se actualizara por chunk, el idle check mataría a los ~1s.
{
  const chunks = Array.from({ length: 40 }, (_, i) => chatDelta(`p${i} `))
  const controller = new AbortController()
  const deltas: string[] = []
  const t0 = Date.now()
  const r = await consumeSseStream(sseBody(chunks, 100), {
    onDelta: (d) => deltas.push(d),
    controller,
    idleTimeoutMs: 1_000,
    idleTickMs: 200,
  })
  check('stream largo activo: completa', deltas.length === 40, `deltas=${deltas.length}`)
  check('stream largo activo: texto íntegro', r.text === Array.from({ length: 40 }, (_, i) => `p${i} `).join(''), r.text.slice(0, 40))
  check('stream largo activo: no idleTimedOut', !r.idleTimedOut)
  check('stream largo activo: duró > idle (regresión real)', Date.now() - t0 > 1_500, `${Date.now() - t0}ms`)
}

// ── TEST 2: stream estancado → rechaza con SseIdleTimeoutError y aborta ──
{
  const controller = new AbortController()
  const deltas: string[] = []
  const t0 = Date.now()
  let rejected: Error | null = null
  try {
    await consumeSseStream(stalledBody(chatDelta('inicio ')), {
      onDelta: (d) => deltas.push(d),
      controller,
      idleTimeoutMs: 300,
      idleTickMs: 60,
    })
  } catch (e) { rejected = e as Error }
  check('stream estancado: rechaza', rejected instanceof SseIdleTimeoutError, String(rejected))
  check('stream estancado: rápido (<2s, no espera al stream)', Date.now() - t0 < 2_000, `${Date.now() - t0}ms`)
  check('stream estancado: señal abortada', controller.signal.aborted)
  check('stream estancado: primer delta sí llegó', deltas.length === 1 && deltas[0] === 'inicio ')
}

// ── TEST 3: cancelación externa (botón stop) → corta al instante, sin deltas extra ──
{
  const controller = new AbortController()
  let count = 0
  let afterAbort = 0
  let rejected: Error | null = null
  const body = sseBody(Array.from({ length: 100 }, () => chatDelta('x')), 25)
  const consume = consumeSseStream(body, {
    onDelta: () => { count++; if (controller.signal.aborted) afterAbort++ },
    controller,
  }).catch((e: Error) => { rejected = e; return null })
  // esperar a que lleguen algunos deltas y cancelar
  while (count < 3) await sleep(5)
  controller.abort()
  await consume
  check('cancelación: rechaza con AbortError', rejected !== null && rejected.name === 'AbortError', String(rejected))
  check('cancelación: ningún delta tras abort', afterAbort === 0, `afterAbort=${afterAbort}`)
}

// ── TEST 4: parseo mixto — Responses delta + Chat Completions + keepalive ──
{
  const controller = new AbortController()
  const body = sseBody([
    ': ping keepalive\n\n',
    'data: no-soy-json\n\n',
    `data: ${JSON.stringify({ delta: 'resp ' })}\n\n`,
    chatDelta('chat '),
  ])
  const r = await consumeSseStream(body, { onDelta: () => {}, controller })
  check('parseo mixto: concatena ambos formatos', r.text === 'resp chat ', r.text)
}

// ── TEST 5: [DONE] termina la lectura aunque el server siga emitiendo ──
{
  const controller = new AbortController()
  const body = sseBody([
    chatDelta('antes '),
    'data: [DONE]\n\n',
    chatDelta('NUNCA'),
    chatDelta('NUNCA2'),
  ])
  const deltas: string[] = []
  const r = await consumeSseStream(body, { onDelta: (d) => deltas.push(d), controller })
  check('[DONE]: corta y no entrega posteriores', r.text === 'antes ' && !deltas.some((d) => d.includes('NUNCA')), r.text)
}

// ── TEST 6: response.completed corta la lectura (Responses API) ──
{
  const controller = new AbortController()
  const body = sseBody([
    `data: ${JSON.stringify({ delta: 'final' })}\n\n`,
    `data: ${JSON.stringify({ type: 'response.completed' })}\n\n`,
    chatDelta('NUNCA'),
    chatDelta('NUNCA2'),
  ])
  const deltas: string[] = []
  const r = await consumeSseStream(body, { onDelta: (d) => deltas.push(d), controller })
  check('response.completed: corta y no entrega posteriores', r.text === 'final' && !deltas.some((d) => d.includes('NUNCA')), r.text)
}

// ── TEST 7: señal previamente abortada → rechazo inmediato, no idle timeout ──
{
  const controller = new AbortController()
  controller.abort()
  let deltas = 0
  let rejected: Error | null = null
  const t0 = Date.now()
  try {
    await consumeSseStream(sseBody([chatDelta('x')], 50), {
      onDelta: () => deltas++,
      controller,
      idleTimeoutMs: 60_000,
      idleTickMs: 500,
    })
  } catch (e) { rejected = e as Error }
  check('señal pre-abortada: rechaza con AbortError', rejected !== null && rejected.name === 'AbortError', String(rejected))
  check('señal pre-abortada: inmediato (<1s, sin esperar idle)', Date.now() - t0 < 1_000, `${Date.now() - t0}ms`)
  check('señal pre-abortada: ningún delta', deltas === 0, `deltas=${deltas}`)
}

// ── TEST 8: extractSseDelta unitario ──
{
  check('extractSseDelta: responses', extractSseDelta({ delta: 'hola' }) === 'hola')
  check('extractSseDelta: chat', extractSseDelta({ choices: [{ delta: { content: 'mundo' } }] }) === 'mundo')
  check('extractSseDelta: vacío', extractSseDelta({ choices: [{ delta: {} }] }) === null)
}

console.log(`\n${pass} pass, ${fail} fail`)
if (fail > 0) process.exit(1)
