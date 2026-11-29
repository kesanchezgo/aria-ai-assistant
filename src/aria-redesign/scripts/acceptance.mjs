/**
 * Aceptación integrada KIVA — sin funcionalidades nuevas, solo verificación.
 *
 * Lanza la app Electron real (build de out/) con CDP y ejecuta 5 escenarios
 * contra servicios REALES (proxy gmifree :6660, Kokoro :8021):
 *
 *   1. Chat en streaming: el marcador debe aparecer en la RESPUESTA del
 *      asistente (≥2 ocurrencias: burbuja del usuario + reply).
 *   2. Tool calling: fila NUEVA de list_files con ok=1 en tool_audit_log.
 *   3. Voz: audioBase64 decodificado como WAV/RIFF válido + reproducción real
 *      (hook sobre HTMLAudioElement.play) + STOP detiene audio y texto.
 *   4. Visión: captura armada + el modelo LEE un nonce dejado en pantalla
 *      (correspondencia descripción↔imagen).
 *   5. Operador: aislamiento de memoria CONFIDENTIAL_VAULT + 0 tools; estado
 *      RESTAURADO en finally (operador y episodio de prueba borrado).
 *
 * Ejecutar:  node scripts/acceptance.mjs            (desde src/aria-redesign)
 *            ACCEPT_ONLY=4 node scripts/acceptance.mjs   (un solo escenario)
 * Requiere:  build previo (npm run build:electron), proxy y Kokoro arriba.
 */
import { spawn, execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, rmSync } from 'node:fs'
import { isPortFree, launchRace } from './driver-lifecycle.mjs'

const CDP_PORT = 9333 + Math.floor(Math.random() * 500) // exclusivo por corrida
const CDP_BASE = `http://127.0.0.1:${CDP_PORT}`
const HERE = resolve(fileURLToPath(new URL('.', import.meta.url)))
const APP_DIR = resolve(HERE, '..') // src/aria-redesign
const RUN_DIR = join(tmpdir(), `kiva-acceptance-${Date.now()}`)
const DB_PATH = join(RUN_DIR, 'aria.db') // SANDBOX: nunca la DB real
const PROFILE_DIR = join(RUN_DIR, 'profile')
const RUN_ID = `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
// copia del appsettings real: la app lee y escribe config en el sandbox,
// nunca en el archivo compartido del repositorio (protege la migración de
// claves y los cambios de modelo/operador)
const SETTINGS_COPY = join(RUN_DIR, 'appsettings.json')
const ELECTRON_LOG = resolve(APP_DIR, '.acceptance-electron.log')

const results = []
const report = (scenario, ok, detail = '') => {
  results.push({ scenario, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${scenario}${detail ? ` — ${detail}` : ''}`)
}

/* ── CDP mínimo sobre WebSocket global (node ≥22) ─────────────────────────── */

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.nextId = 1
    this.pending = new Map()
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject, timer } = this.pending.get(msg.id)
        clearTimeout(timer)
        this.pending.delete(msg.id)
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
      }
    })
  }
  send(method, params = {}, timeoutMs = 30_000) {
    const id = this.nextId++
    return new Promise((res, rej) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        rej(new Error(`CDP ${method} sin respuesta en ${timeoutMs}ms`))
      }, timeoutMs)
      this.pending.set(id, { resolve: res, reject: rej, timer })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async eval(expression, timeoutMs = 30_000) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }, timeoutMs)
    if (res.exceptionDetails) {
      const d = res.exceptionDetails
      throw new Error(d.exception?.description || d.text || 'eval error')
    }
    return res.result?.value
  }
  async waitFor(label, expression, timeoutMs, everyMs = 300) {
    const t0 = Date.now()
    while (Date.now() - t0 < timeoutMs) {
      let v = false
      try { v = await this.eval(expression, Math.max(5_000, everyMs * 2)) } catch { /* aún no */ }
      if (v) return true
      await sleep(everyMs)
    }
    throw new Error(`timeout ${timeoutMs}ms esperando: ${label}`)
  }
  close() { try { this.ws.close() } catch { /* ya cerrado */ } }
}

/* ── utilidades de DB (auditoría de tools) ────────────────────────────────── */
// better-sqlite3 está compilado para el ABI de Electron: desde node sistema
// la auditoría se lee con el sqlite3 del Python del sistema.

const pySql = (sql) => {
  // SQL con triple-quote de Python (admite comillas simples del WHERE);
  // el caller decide qué imprimir.
  return execFileSync('python', [
    '-c',
    "import sqlite3;c=sqlite3.connect(r'" + DB_PATH.replace(/\\/g, '\\\\') + "');" + sql,
  ], { encoding: 'utf-8', timeout: 15_000 })
}

/** Filas que cumplan tool/ok (null = comodín). */
async function auditCount(tool = null, ok = null) {
  const conds = []
  if (tool) conds.push(`tool='${tool}'`)
  if (ok !== null) conds.push(`ok=${ok ? 1 : 0}`)
  const where = conds.length ? ` WHERE ${conds.join(' AND ')}` : ''
  try {
    const out = pySql(`print(c.execute('''SELECT COUNT(*) FROM tool_audit_log${where}''').fetchone())`)
    const m = out.match(/\((\d+),\)/) // fetchone() → (n,)
    return m ? Number(m[1]) : 0
  } catch { return 0 } // tabla puede no existir aún
}

/** Máximo id de filas de una tool (null si no hay). */
async function auditLastId(tool) {
  try {
    const out = pySql(`print(c.execute('''SELECT COALESCE(MAX(id), 0) FROM tool_audit_log WHERE tool='${tool}' AND ok=1''').fetchone())`)
    const m = out.match(/\((\d+),\)/)
    return m ? Number(m[1]) : 0
  } catch { return 0 }
}

/** Últimas filas de tool_audit_log para atribuir cambios de conteo. */
async function auditLast(n = 4) {
  try {
    const out = pySql(`print(c.execute('''SELECT tool, ok, timestamp FROM tool_audit_log ORDER BY id DESC LIMIT ${Number(n)}''').fetchall())`)
    return out.trim()
  } catch (e) { return `sin acceso: ${String(e).slice(0, 80)}` }
}

/* ── helpers del renderer (inyectados como expresiones) ───────────────────── */

const SET_VALUE = `(el, value) => {
  const proto = el instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}`

// typeInto(elementExpr, text): elementExpr es una expresión JS que resuelve
// al elemento (ej: "document.querySelector('textarea')", "document.activeElement").
const typeInto = (elementExpr, text) => `(async () => {
  const setVal = ${SET_VALUE}
  const el = (${elementExpr})
  if (!el) return false
  el.focus()
  setVal(el, ${JSON.stringify(text)})
  return true
})()`

const pressEnter = (elementExpr) => `(() => {
  const el = (${elementExpr})
  if (!el) return false
  el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  return true
})()`

const bodyText = `document.body.innerText`
const bodyLen = `document.body.innerText.length`
const countOccurrences = (t) => `document.body.innerText.split(${JSON.stringify(t)}).length - 1`
const stopVisible = `!!document.querySelector('[aria-label="Stop"]')`
const sendVisible = `!!document.querySelector('[aria-label="Send"]')`
const clickStop = `(() => { document.querySelector('[aria-label="Stop"]')?.click(); return true })()`
const TEXTAREA = `document.querySelector('textarea')`

/** Hook de reproducción real: cuenta audio.play() y guarda el último elemento. */
const installAudioHook = `(() => {
  if (window.__accAudioHooked) return true
  window.__accAudioHooked = true
  window.__accAudioPlays = 0
  const orig = HTMLAudioElement.prototype.play
  HTMLAudioElement.prototype.play = function (...args) {
    window.__accAudioPlays++
    window.__accLastAudio = this
    return orig.apply(this, args)
  }
  return true
})()`
const audioPlays = `(window.__accAudioPlays ?? 0)`
const lastAudioState = `(() => {
  const a = window.__accLastAudio
  return a ? JSON.stringify({ paused: a.paused, src: (a.src || '').slice(0, 40) }) : 'null'
})()`

/** Si quedó un turno en curso de un escenario anterior, abortarlo y esperar calma. */
async function calmDown(cdp) {
  try {
    const busy = await cdp.eval(stopVisible, 5_000)
    if (busy) {
      await cdp.eval(clickStop, 5_000)
      await cdp.waitFor('SEND de vuelta (calma)', sendVisible, 20_000)
    }
  } catch { /* nada en curso */ }
  await sleep(500)
}

/** Diagnóstico para el reporte de un fallo. */
async function dumpState(cdp) {
  try {
    return await cdp.eval(`(() => {
      const t = document.body.innerText
      return JSON.stringify({
        tail: t.slice(-260).replace(/[\\s]+/g, ' '),
        busy: !!document.querySelector('[aria-label="Stop"]'),
        streamId: window.__activeChatStreamId ?? null,
      })
    })()`, 8_000)
  } catch { return '(sin diagnóstico)' }
}

/* ── lanzamiento y conexión ───────────────────────────────────────────────── */

async function launchApp() {
  // electron.exe directo: spawn de .cmd requiere shell en node moderno
  const electronBin = resolve(APP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe')
  const { openSync, appendFileSync } = await import('node:fs')
  const logFd = openSync(ELECTRON_LOG, 'a')
  if (!(await isPortFree(CDP_PORT))) {
    throw new Error(`Puerto ${CDP_PORT} ocupado: no se puede garantizar identidad de la conexión.`)
  }
  const child = spawn(electronBin, ['.', `--remote-debugging-port=${CDP_PORT}`], {
    cwd: APP_DIR,
    env: {
      ...process.env,
      KIVA_ACCEPTANCE: '1',
      KIVA_RUN_ID: RUN_ID,
      ARIA_DB_PATH: DB_PATH,
      KIVA_USER_DATA_DIR: PROFILE_DIR,
      ARIA_SETTINGS_PATH: SETTINGS_COPY,
    },
    stdio: ['ignore', logFd, logFd],
    detached: false,
    windowsHide: true,
  })
  child.on('error', (err) => {
    try { appendFileSync(ELECTRON_LOG, `[acceptance] spawn error: ${err}
`) } catch { /* best-effort */ }
  })
  child.on('exit', (code) => {
    try { appendFileSync(ELECTRON_LOG, `\n[acceptance] electron exit ${code}\n`) } catch { /* log best-effort */ }
  })
  return child
}

async function connectCdp() {
  const t0 = Date.now()
  while (Date.now() - t0 < 60_000) {
    try {
      const targets = await (await fetch(`${CDP_BASE}/json/list`)).json()
      const page = targets.find((t) => t.type === 'page' && /KIVA/i.test(t.title || ''))
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl)
        await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }) })
        const cdp = new Cdp(ws)
        await cdp.send('Runtime.enable')
        await cdp.send('Page.enable').catch(() => {})
        return cdp
      }
    } catch { /* app aún arrancando */ }
    await sleep(500)
  }
  throw new Error('No apareció la ventana KIVA por CDP en 60s')
}

/** Trae la ventana KIVA al frente: sin esto, la captura de pantalla graba
 *  la ventana que esté en primer plano del usuario (Figma, etc.). */
async function bringToFront(cdp) {
  await cdp.send('Page.bringToFront').catch(() => {})
  await cdp.eval(`(() => { window.focus(); return true })()`, 5_000).catch(() => {})
  await sleep(800)
}

/* ── escenarios ───────────────────────────────────────────────────────────── */

async function scenarioChat(cdp) {
  // marcador ÚNICO por corrida: el fijo podría matchear residuos de una
  // corrida anterior que queden en la sesión persistida
  const marker = `ECO${Date.now().toString(36).toUpperCase()}`
  await cdp.eval(typeInto(TEXTAREA, `Responde EXACTAMENTE con la palabra ${marker} y nada más.`))
  await cdp.eval(pressEnter(TEXTAREA))
  // La respuesta del asistente es la 2ª ocurrencia (1ª = la burbuja del prompt)
  await cdp.waitFor('respuesta del asistente con el marcador (≥2 ocurrencias)', `${countOccurrences(marker)} >= 2`, 150_000)
  await sleep(1_500)
  const n = await cdp.eval(countOccurrences(marker))
  if (n < 2) throw new Error(`solo ${n} ocurrencia(s) de ${marker} — el asistente no repitió el marcador — ${await dumpState(cdp)}`)
}

async function scenarioTools(cdp) {
  const before = await auditCount('list_files', true)
  // el modelo puede no llamar la tool en un turno lento o redactar la lista
  // sin citar el archivo esperado: el wait solo exige respuesta terminada; la
  // aserción dura es la fila list_files ok=1 en la auditoría
  for (let attempt = 1; attempt <= 3; attempt++) {
    const lenBefore = await cdp.eval(bodyLen)
    await cdp.eval(typeInto(TEXTAREA, `Usa la herramienta list_files sobre la ruta "." y responde con la lista de archivos que veas.${attempt > 1 ? ' (intenta de nuevo la herramienta)' : ''}`))
    await cdp.eval(pressEnter(TEXTAREA))
    try {
      await cdp.waitFor('respuesta del turno terminada', `document.body.innerText.length > ${lenBefore} + 40 && !${stopVisible}`, 150_000)
      break
    } catch (e) {
      if (attempt === 3) throw e
      await calmDown(cdp)
    }
  }
  await sleep(1_500)
  const after = await auditCount('list_files', true)
  // con reintentos autorizados puede ejecutarse más de una vez; lo que la
  // prueba exige es que la tool se EJECUTÓ y se AUDITÓ con ok=1
  if (after <= before) {
    throw new Error(`filas list_files ok=1 ${before}→${after} (debe crecer) · últimas: ${await auditLast(4)}`)
  }
  return `list_files ok=1 ${before}→${after}`
}

async function scenarioToolsMultiRound(cdp) {
  // Ronda 2 REAL: el archivo a leer tiene nombre y token ALEATORIOS creados
  // por el driver — el modelo NO puede conocerlos sin ver el resultado de
  // list_files, así que read_file necesariamente ocurre en una ronda
  // posterior a la primera (dos llamadas paralelas en una ronda no pueden
  // superar esta prueba).
  const { mkdir, writeFile, rm } = await import('node:fs/promises')
  const agentDir = resolve(APP_DIR, '.test-agent-dir')
  const token = `TOKEN-${Math.random().toString(36).slice(2, 10).toUpperCase()}`
  const fileName = `nota-${Math.random().toString(36).slice(2, 8)}.txt`
  await rm(agentDir, { recursive: true, force: true })
  await mkdir(agentDir, { recursive: true })
  await writeFile(resolve(agentDir, fileName), `El código secreto es ${token}`, 'utf-8')
  try {
    const beforeList = await auditCount('list_files', true)
    const beforeRead = await auditCount('read_file', true)
    const lastListIdBefore = await auditLastId('list_files')
    const lenBefore = await cdp.eval(bodyLen)
    await cdp.eval(typeInto(TEXTAREA, `Usa list_files sobre la ruta ".test-agent-dir": verás UN archivo de texto. Después usa read_file sobre ese archivo y transcribe su contenido completo.`))
    await cdp.eval(pressEnter(TEXTAREA))
    await cdp.waitFor('respuesta con el token secreto', `document.body.innerText.includes(${JSON.stringify(token)}) && !${stopVisible}`, 240_000)
    await sleep(2_000)
    const afterList = await auditCount('list_files', true)
    const afterRead = await auditCount('read_file', true)
    if (afterList <= beforeList) {
      throw new Error(`list_files no se ejecutó (${beforeList}→${afterList}) · últimas: ${await auditLast(4)}`)
    }
    if (afterRead <= beforeRead) {
      throw new Error(`read_file no llegó a ejecutarse (read_file ok=1 ${beforeRead}→${afterRead}) · últimas: ${await auditLast(4)}`)
    }
    // orden: la fila de read_file debe ser posterior a la de list_files
    const lastReadId = await auditLastId('read_file')
    const lastListId = await auditLastId('list_files')
    if (!(lastReadId > Math.max(lastListId, lastListIdBefore))) {
      throw new Error(`orden inválido: read_file (id=${lastReadId}) no es posterior a list_files (id=${lastListId})`)
    }
    if (await cdp.eval(bodyLen) <= lenBefore) throw new Error('sin respuesta visible')
    return `rondas: list_files +${afterList - beforeList} → read_file +${afterRead - beforeRead} (orden verificado) · token=${token} leído del contenido`
  } finally {
    await rm(agentDir, { recursive: true, force: true })
  }
}

async function scenarioVoiceAndInterrupt(cdp) {
  // 3a: síntesis Kokoro por la cadena real renderer → main → :8021, y el
  // audioBase64 debe decodificarse como WAV RIFF/WAVE con contenido real.
  // El main rechaza síntesis concurrentes: la cola TTS de un turno anterior
  // puede estar drenando → reintentar con backoff.
  let synth = null
  let synthRaw = null
  // El main rechaza síntesis concurrentes; el abort de un turno anterior deja
  // el clip en vuelo sintetizando en Kokoro (CPU, proporcional al texto,
  // hasta el TimeoutSeconds=300 de la config de voz).
  for (let attempt = 1; attempt <= 30; attempt++) {
    // timeout del eval 240s: el intento que TOMA el lock sintetiza de verdad
    // (CPU, puede tardar); el rechazo por lock ocupado es inmediato
    synthRaw = await cdp.eval(`(async () => {
      const r = await window.ariaDesktop.voiceSynthesize({ text: 'Aceptación de voz KIVA cuatro cuatro seis seis.', engine: 'Kokoro' })
      if (!r || r.ok === false) return JSON.stringify({ error: r?.error || 'ok=false' })
      const bin = atob(r.audioBase64 || '')
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      const riff = String.fromCharCode(...bytes.slice(0, 4))
      const wave = String.fromCharCode(...bytes.slice(8, 12))
      const sampleRate = bytes.length > 28 ? new DataView(bytes.buffer).getUint32(24, true) : 0
      return JSON.stringify({ riff, wave, bytes: bytes.length, sampleRate })
    })()`, 240_000)
    synth = JSON.parse(synthRaw)
    if (!synth.error) break
    await sleep(8_000)
  }
  if (synth.error) throw new Error(`síntesis rechazada tras 30 intentos (~4min): ${synthRaw}`)
  if (synth.riff !== 'RIFF' || synth.wave !== 'WAVE') {
    throw new Error(`audio no es WAV RIFF/WAVE: ${JSON.stringify(synth)}`)
  }
  if (synth.bytes < 50_000) throw new Error(`WAV demasiado pequeño: ${synth.bytes} bytes`)
  if (synth.sampleRate < 16_000 || synth.sampleRate > 48_000) {
    throw new Error(`sampleRate implausible: ${synth.sampleRate}Hz (Kokoro genera 24kHz)`)
  }
  report('3a. Voz: síntesis Kokoro + WAV RIFF válido', true, `${(synth.bytes / 1024).toFixed(0)}KB @ ${synth.sampleRate}Hz`)

  // 3b: interrupción con reproducción REAL — hook sobre audio.play().
  // El proxy puede quedarse mudo y el idle timeout del renderer aborta el
  // turno ('No pude responder…'): se reintenta el turno; el fallo real solo
  // es llegar a Stop sin haber tenido audio activo.
  await cdp.eval(installAudioHook)
  const playsBefore = await cdp.eval(audioPlays)
  let audioReady = false
  for (let attempt = 1; attempt <= 3 && !audioReady; attempt++) {
    await cdp.eval(typeInto(TEXTAREA, 'Di exactamente: prueba de audio. Y luego escribe un ensayo muy largo de más de 900 palabras sobre la historia de la computación, sin parar.'))
    await cdp.eval(pressEnter(TEXTAREA))
    try {
      await cdp.waitFor('botón STOP visible (stream en curso)', stopVisible, 30_000)
      // una oración SONANDO de verdad: play() llamado Y el último audio
      // activo (paused:false). El ensayo encadena clips, así que el poll
      // siempre alcanza un momento de reproducción real.
      await cdp.waitFor('reproducción TTS real (audio activo, no pausado)', `(() => {
        const a = window.__accLastAudio
        return a && ${audioPlays} > ${playsBefore} && a.paused === false
      })()`, 180_000)
      audioReady = true
    } catch (e) {
      const diag = await cdp.eval(`(() => JSON.stringify({
        plays: window.__accAudioPlays ?? 0,
        lastAudio: window.__accLastAudio ? { paused: window.__accLastAudio.paused, readyState: window.__accLastAudio.readyState, errCode: window.__accLastAudio.error?.code ?? null } : null,
        tail: document.body.innerText.slice(-200).replace(/[\\s]+/g, ' '),
      }))()`, 8_000).catch(() => '(sin diag)')
      const proxyDied = /No pude responder|idle timeout/i.test(String(diag))
      if (attempt === 3 || !proxyDied) {
        throw new Error(`${String(e).slice(0, 100)} — diag: ${diag}`)
      }
      console.log(`[acceptance] turno mudo del proxy (intento ${attempt}) — reintentando`)
      await calmDown(cdp)
    }
  }
  const playingRaw = await cdp.eval(lastAudioState)
  const playing = JSON.parse(playingRaw)
  if (!playing || playing.paused !== false) {
    throw new Error(`el TTS no está sonando antes del STOP (paused=${playing?.paused}) — no hay interrupción que probar`)
  }
  const lenAtStop = (await cdp.eval(bodyText)).length
  const playsAtStop = await cdp.eval(audioPlays)
  await cdp.eval(clickStop)
  let stopped = false
  try {
    await cdp.waitFor('botón SEND de vuelta (stream interrumpido)', sendVisible, 12_000)
    stopped = true
  } catch {
    await cdp.eval(clickStop)
    try { await cdp.waitFor('botón SEND de vuelta (2º click)', sendVisible, 12_000); stopped = true } catch { /* sigue */ }
  }
  if (!stopped) throw new Error(`STOP no interrumpió — ${await dumpState(cdp)}`)
  await sleep(3_000)
  // el audio activo debe quedar pausado y sin reproducciones nuevas
  const afterAudio = await cdp.eval(lastAudioState)
  const playsAfter = await cdp.eval(audioPlays)
  const lenAfter = (await cdp.eval(bodyText)).length
  const audioPaused = JSON.parse(afterAudio).paused
  if (!audioPaused) throw new Error(`el TTS siguió sonando tras STOP — audio: ${afterAudio} — ${await dumpState(cdp)}`)
  if (playsAfter > playsAtStop) throw new Error(`nuevas reproducciones tras STOP (${playsAtStop}→${playsAfter})`)
  if (lenAfter > lenAtStop + 400) throw new Error(`el texto siguió creciendo tras STOP (+${lenAfter - lenAtStop} chars) — ${await dumpState(cdp)}`)
  // Regresión de la cancelación de trabajos TTS: tras STOP el lock del MAIN
  // debe estar LIBRE. Dos errores distintos: 'Ya hay una síntesis en curso' =
  // lock del main atascado (FALLO de esta regresión); 'Voz ocupada' (429) =
  // lock del SERVER sostenido por el request abortado aún computando —
  // residual documentado, se reintenta hasta que el server respire.
  const t0 = Date.now()
  let postStopRaw = ''
  for (;;) {
    postStopRaw = await cdp.eval(`(async () => {
      const r = await window.ariaDesktop.voiceSynthesize({ text: 'Síntesis de verificación tras interrupción.', engine: 'Kokoro' })
      return JSON.stringify({ ok: r?.ok !== false, error: r?.error ?? null })
    })()`, 60_000).catch((e) => JSON.stringify({ ok: false, error: String(e).slice(0, 120) }))
    const post = JSON.parse(postStopRaw)
    if (/en curso/i.test(String(post.error ?? ''))) {
      throw new Error(`LOCK DEL MAIN ATASCADO tras STOP (${Date.now() - t0}ms): ${postStopRaw}`)
    }
    if (post.ok || !/ocupada/i.test(String(post.error ?? ''))) break
    if (Date.now() - t0 > 60_000) break
    await sleep(2_000)
  }
  const postStop = JSON.parse(postStopRaw)
  const elapsed = Date.now() - t0
  if (!postStop.ok) throw new Error(`síntesis tras STOP falló (${elapsed}ms): ${postStopRaw}`)
  if (elapsed > 90_000) throw new Error(`la síntesis tras STOP tardó ${elapsed}ms — residual del server fuera de rango`)
  report('3c. Cancelación TTS: lock liberado tras STOP', true, `síntesis nueva OK en ${elapsed}ms (residual del server ya medido aparte en 3e)`)

  // 3d: regresión del lock con referencia inválida — el error de refAudio
  // no debe dejar voiceSynthJob tomado (si no, TODAS las síntesis siguientes
  // quedan rechazadas con "en curso" para siempre).
  // null = snapshot no obtenido (no se puede restaurar con seguridad);
  // string, incluida la cadena vacía, = snapshot válido que SÍ se restaura.
  let refSnapshot = null
  try {
    refSnapshot = JSON.parse(await cdp.eval(`(async () => {
      const c = await window.ariaDesktop.getRuntimeConfig()
      return JSON.stringify({ ref: c.voice?.refAudio ?? '' })
    })()`)).ref ?? ''
  } catch { refSnapshot = null }
  try {
    const badRaw = await cdp.eval(`(async () => {
      await window.ariaDesktop.saveRuntimeConfig({ voice: { refAudio: 'no-existe-aceptacion.WAV' } })
      const r1 = await window.ariaDesktop.voiceSynthesize({ text: 'Prueba con referencia inválida.', engine: 'Kokoro' })
      const r2 = await window.ariaDesktop.voiceSynthesize({ text: 'Segunda síntesis tras el error de referencia.', engine: 'Kokoro' })
      return JSON.stringify({ e1: r1?.error ?? (r1?.ok !== false ? 'OK' : 'ok:false'), e2: r2?.error ?? (r2?.ok !== false ? 'OK' : 'ok:false') })
    })()`, 60_000)
    const bad = JSON.parse(badRaw)
    if (!/no encontrado/i.test(bad.e1)) throw new Error(`síntesis con ref inválida debía fallar con 'no encontrado', dio: ${bad.e1}`)
    if (/en curso/i.test(bad.e2)) throw new Error('LOCK ATASCADO: la segunda síntesis sigue rechazada por "síntesis en curso" tras el error de referencia')
    if (!/no encontrado/i.test(bad.e2)) throw new Error(`la segunda síntesis dio un error inesperado: ${bad.e2}`)
    report('3d. Lock liberado tras error de referencia inválida', true, 'error reproducible, sin "síntesis en curso" posterior')
  } finally {
    if (refSnapshot !== null) {
      // restaurar SIEMPRE, también cuando el original era la cadena vacía
      const restored = await cdp.eval(`(async () => {
        await window.ariaDesktop.saveRuntimeConfig({ voice: { refAudio: ${JSON.stringify(refSnapshot)} } })
        return true
      })()`, 15_000).catch(() => false)
      if (!restored) {
        report('3z. Restauración de refAudio', false, 'no se pudo restaurar la referencia original — revisar Voz → Ref audio en Settings')
      }
    } else {
      report('3z. Restauración de refAudio', false, 'snapshot no obtenido: revisar manualmente Voz → Ref audio')
    }
  }

  // 3e: estabilidad — ciclos interrumpir→sintetizar SIN reiniciar el server.
  // Cada abort deja un hilo del server aún computando ese request: la app
  // sigue respondiendo, pero la latencia degrada por contención de CPU.
  // El techo por ciclo convierte esa degradación en señal visible.
  const POST_ABORT_LATENCY_CAP_MS = 90_000
  const latencies = []
  const stabilityRepeat = process.env.KIVA_STABILITY_LONG === '1' ? 20 : 6
  for (let cycle = 1; cycle <= 4; cycle++) {
    let attempt = 0
    let c = null
    for (;;) {
      attempt++
    const cycleRaw = await cdp.eval(`(async () => {
      const longText = 'Ensayo de estabilidad de la cancelación de trabajos de voz, con texto suficiente para computar varios segundos en CPU. '.repeat(20)
      // esperar a que el SERVER respire: los zombies de ciclos previos dan 429
      // inmediato y el largo moriría antes de confirmarse en vuelo
      const warm = await window.ariaDesktop.voiceSynthesize({ text: 'calentamiento previo al ciclo.', engine: 'Kokoro' })
      if (warm?.ok === false && /ocupada/i.test(String(warm.error ?? ''))) {
        return JSON.stringify({ race: true, busy: true })
      }
      const pending = window.ariaDesktop.voiceSynthesize({ text: longText, engine: 'Kokoro' }).catch(() => 'aborted')
      // En-vuelo DETERMINISTA: un synth corto es rechazado por el single-flight
      // del main mientras el largo vive ('Ya hay una síntesis en curso').
      let inflight = false
      for (let i = 0; i < 50 && !inflight; i++) {
        await new Promise((r) => setTimeout(r, 100))
        const probe = await window.ariaDesktop.voiceSynthesize({ text: 'probe', engine: 'Kokoro' })
        inflight = probe?.ok === false && /en curso/i.test(String(probe?.error ?? ''))
      }
      if (!inflight) return JSON.stringify({ race: true })
      const stop = await window.ariaDesktop.voiceStop()
      await pending
      // Residual conocido: el hilo del server sigue computando el request
      // abortado y sostiene SU lock (429) hasta terminar. Se mide aparte.
      const residualStart = Date.now()
      let firstOk = null
      for (;;) {
        firstOk = await window.ariaDesktop.voiceSynthesize({ text: 'Ciclo de verificación de estabilidad.', engine: 'Kokoro' })
        if (firstOk?.ok !== false) break
        if (!/ocupada/i.test(String(firstOk?.error ?? ''))) break
        if (Date.now() - residualStart > 240_000) break
        await new Promise((r) => setTimeout(r, 2_000))
      }
      if (firstOk?.ok === false) {
        return JSON.stringify({ ok: false, error: firstOk?.error ?? 'sin éxito tras el residual', ms: Date.now() - residualStart })
      }
      // Métrica limpia de rendimiento: una síntesis corta con el lock ya libre
      // (sin zombie nuevo). Esta es la comparable con el techo.
      const p1 = Date.now()
      const second = await window.ariaDesktop.voiceSynthesize({ text: 'Métrica limpia de latencia post-interrupción.', engine: 'Kokoro' })
      return JSON.stringify({ cancelled: stop?.cancelled === true, ok: second?.ok !== false, error: second?.error ?? null, ms: Date.now() - p1, residualMs: residualStart === 0 ? 0 : Date.now() - residualStart })
    })()`, 400_000)
    c = JSON.parse(cycleRaw)
    if (c.race) {
      if (attempt < 5) { console.log(`[acceptance] ciclo ${cycle} intento ${attempt}: server ocupado o carrera benigna, repitiendo`); await sleep(5_000); continue }
      throw new Error(`ciclo ${cycle}: la síntesis larga terminó antes de poder confirmarla en vuelo (5 intentos)`)
    }
    if (!c.cancelled && attempt < 3) {
      console.log(`[acceptance] ciclo ${cycle} intento ${attempt}: carrera benigna, repitiendo`)
      continue
    }
      break
    }
    if (!c.cancelled) throw new Error(`ciclo ${cycle}: voiceStop no canceló ningún job activo`)
    if (!c.ok) throw new Error(`ciclo ${cycle}: la síntesis post-interrupción falló (${c.ms}ms): ${c.error}`)
    if (c.ms > POST_ABORT_LATENCY_CAP_MS) {
      throw new Error(`ciclo ${cycle}: latencia limpia post-interrupción ${c.ms}ms supera el techo de ${POST_ABORT_LATENCY_CAP_MS}ms — degradación no aceptable para un asistente rápido`)
    }
    latencies.push(c.ms)
  }
  report('3e. Estabilidad: 4 ciclos interrumpir→sintetizar sin reiniciar', true, `latencias post-stop: ${latencies.join(' / ')} ms (techo ${POST_ABORT_LATENCY_CAP_MS}ms/ciclo; hilos del server aún computando requests abortados: ${latencies.length})`)
  report('3b. Interrupción: STOP detiene stream + TTS', true, `audio pausado ✓, plays estables ${playsAtStop}→${playsAfter}, texto estable (${lenAfter} chars)`)
}

async function scenarioVision(cdp) {
  // El driver ya fija y restaura el modelo de visión (KIVA_ACCEPTANCE_VISION_MODEL,
  // default deepseek-v4-flash-vision-exp): aquí solo se ejecutan los escenarios,
  // sin un segundo switch de modelo que pise el del driver.
  await runVisionScenarios(cdp)
}

async function runVisionScenarios(cdp) {
  // 4a: arm + captura REAL por los IPC de la app (mismo camino que el comando
  // "Ver mi pantalla").
  let capInfo = null
  for (let attempt = 1; attempt <= 3; attempt++) {
    await bringToFront(cdp)
    const cap = await cdp.eval(`(async () => {
      await window.ariaDesktop.armDisplayCapture()
      const c = await window.ariaDesktop.visionCapture()
      return JSON.stringify({ ok: c?.ok === true, len: c?.imageBase64?.length ?? 0, error: c?.error ?? null })
    })()`)
    capInfo = JSON.parse(cap)
    if (capInfo.ok && capInfo.len >= 20_000) break
    await sleep(3_000)
  }
  if (!capInfo.ok || capInfo.len < 20_000) {
    throw new Error(`captura sin imagen usable tras 3 intentos (¿pantalla bloqueada?): ${JSON.stringify(capInfo)}`)
  }
  report('4a. Visión: arm + captura de pantalla real', true, `PNG base64 ${capInfo.len} chars`)

  // 4b preparación: el overlay de Welcome cubre el feed en un perfil fresco
  // (sandbox) y escondió el nonce en corridas previas. Marcarlo como visto y
  // recargar ANTES de escribir el nonce (4a ya se completó; el reload es
  // inofensivo para 1/2/5 porque ocurre dentro del escenario 4).
  await cdp.eval(`(async () => {
    try { window.localStorage.setItem('kiva-welcomed', '1') } catch { /* sin storage */ }
    window.location.reload()
    return true
  })()`).catch(() => {})
  await cdp.waitFor('app lista tras descartar Welcome', `document.querySelector('textarea') !== null`, 30_000)
  await sleep(1_500)

  // 4b: correspondencia imagen↔descripción. Dejar un nonce visible en el feed
  // (por el chat real), traer la ventana KIVA al frente (si otra ventana del
  // usuario está en primer plano, la captura no muestra el nonce) y pedirle
  // al modelo que lo LEA de la captura. Reintento con capturas nuevas.
  const nonce = `K4-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
  await cdp.eval(typeInto(TEXTAREA, `Memoriza este código de verificación visual: ${nonce}`))
  await cdp.eval(pressEnter(TEXTAREA))
  await cdp.waitFor('nonce visible en el feed', `${countOccurrences(nonce)} >= 1`, 30_000)
  await cdp.waitFor('turno del nonce terminado', sendVisible, 60_000)
  await sleep(2_000)

  let lastText = ''
  let read = false
  let diff = 0
  let source = 'desktopCapturer'
  const levenshtein = (a, b) => {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
    for (let j = 0; j <= b.length; j++) d[0][j] = j
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      }
    }
    return d[a.length][b.length]
  }
  // Intentos 1-2 con desktopCapturer (el camino habitual de la app, con la
  // ventana KIVA al frente); el viewport vía CDP es solo fallback (la captura
  // completa puede dejar que el modelo lea un chat vecino en su lugar).
  for (let attempt = 1; attempt <= 4 && !read; attempt++) {
    await bringToFront(cdp)
    // el nonce es lo ÚLTIMO del feed: forzar scroll al fondo de cualquier
    // contenedor con overflow para que quede dentro del viewport capturado
    await cdp.eval(`(() => {
      for (const el of document.querySelectorAll('*')) {
        if (el.scrollHeight > el.clientHeight + 10) el.scrollTop = el.scrollHeight
      }
      window.scrollTo(0, document.body.scrollHeight)
      return true
    })()`, 8_000).catch(() => {})
    await sleep(600)
    // Flujo REAL de la app (revisión A6): botón Camera del composer ->
    // ConsentDialog kind=capture -> tira adjunta -> envío del turno desde el
    // textarea. Así el test valida TacticalOmnibar + useTurnStream +
    // chatProvider + chatCompat, no un chatResponseStream a mano.
    source = 'flujo real (composer + ConsentDialog)'
    const promptText = 'Transcribe el código de verificación con formato K4-XXXX que aparece en la conversación de esta captura de pantalla. Responde únicamente con el código.'
    const streamRes = await cdp.eval(`(async (promptText) => {
      const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms))
      const camBtn = document.querySelector('[aria-label="Adjuntar captura de pantalla"]')
      if (!camBtn) return JSON.stringify({ err: 'botón de captura no disponible en el composer' })
      camBtn.click()
      let confirmBtn = null
      for (let i = 0; i < 25 && !confirmBtn; i++) {
        await sleepMs(200)
        confirmBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('CAPTURAR Y ADJUNTAR'))
      }
      if (!confirmBtn) return JSON.stringify({ err: 'ConsentDialog de captura no apareció' })
      confirmBtn.click()
      // la captura ocurre en main tras el consentimiento: esperar la tira
      let strip = null
      for (let i = 0; i < 60 && !strip; i++) {
        await sleepMs(250)
        strip = document.querySelector('img[alt*="Captura de pantalla adjunta"]')
      }
      if (!strip) return JSON.stringify({ err: 'la captura no se adjuntó al compositor' })
      let text = ''
      let done = false
      let err = null
      const unsub = window.ariaDesktop.onChatStreamEvent((ev) => {
        if (ev.type === 'chunk' && ev.chunk) text += ev.chunk
        else if (ev.type === 'done') { done = true; if (ev.error) err = ev.error }
      })
      try {
        const ta = document.querySelector('textarea[aria-label="Directriz para KIVA"]')
        if (!ta) return JSON.stringify({ err: 'composer no disponible' })
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
        setter.call(ta, promptText)
        ta.dispatchEvent(new Event('input', { bubbles: true }))
        await sleepMs(200)
        ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
        const t0 = Date.now()
        while (!done && Date.now() - t0 < 120_000) await sleepMs(150)
        return JSON.stringify({ text: text.slice(0, 500), done, err })
      } finally {
        unsub()
      }
    })(${JSON.stringify(promptText)})`, 200_000)
    const v = JSON.parse(streamRes)
    if (v.err) throw new Error(`stream de visión con error: ${v.err}`)
    if (!v.done || !v.text.trim()) throw new Error(`sin respuesta del modelo: ${JSON.stringify(v).slice(0, 200)}`)
    if (/No pude responder|Error de visión/i.test(v.text)) throw new Error(`respuesta de error: ${v.text.slice(0, 160)}`)
    lastText = v.text
    const m = v.text.match(/K4-[A-Z0-9]{4}/)
    if (m) {
      diff = levenshtein(m[0], nonce)
      // un nonce aleatorio no se adivina a distancia ≤1 de 7 caracteres:
      // leerlo de la imagen (aunque el OCR cambie 1 carácter) demuestra la
      // correspondencia imagen↔respuesta
      read = diff <= 1
    }
  }
  if (!read) {
    throw new Error(`el modelo NO leyó el nonce ${nonce} de la captura — respondió: ${lastText.slice(0, 220)}`)
  }
  const detail = (diff === 0
    ? `nonce ${nonce} transcrito exacto ✓`
    : `nonce ${nonce} leído con ${diff} carácter de diferencia de OCR`) + ` · fuente: ${source}`
  report('4b. Visión: el modelo lee el nonce de la captura', true, detail)
}

async function scenarioOperator(cdp) {
  // snapshot para restauración garantizada en finally
  const snapshot = await cdp.eval(`(async () => {
    const c = await window.ariaDesktop.getRuntimeConfig()
    return c.memory?.active_operator || 'owner'
  })()`)
  let episodeId = null
  let marker = null
  try {
    // hecho CONFIDENTIAL del owner (visible solo para CREATOR por diseño)
    marker = `HECHO-ACEPTACION-OWNER-${Date.now()}`
    const logged = await cdp.eval(`(async () => {
      const r = await window.ariaDesktop.memoryLog({ category: 'decision', privacyTier: 'CONFIDENTIAL_VAULT', summary: ${JSON.stringify(marker)}, content: ${JSON.stringify(marker)} })
      return JSON.stringify(r)
    })()`)
    const logRes = JSON.parse(logged)
    if (logRes.ok === false) throw new Error(`memoryLog rechazado: ${logged.slice(0, 160)}`)
    episodeId = logRes.data?.id ?? null
    const foundOwner = await cdp.eval(`(async () => {
      const r = await window.ariaDesktop.memorySearch({ query: ${JSON.stringify(marker)} })
      return JSON.stringify(r)
    })()`)
    if (!foundOwner.includes(marker)) throw new Error(`el owner no encontró su propio hecho: ${foundOwner.slice(0, 120)}`)
    report('5a. Memoria owner: CONFIDENTIAL registrado y encontrado', true, `id=${episodeId ?? '?'}`)

    // switch a operator (restore garantizado en finally): la identidad es
    // controlada por sesión — el cambio SOLO pasa por setOperator
    // (save-runtime-config strips activeOperator desde el hardening).
    const switchRes = await cdp.eval(`(async () => {
      const r = await window.ariaDesktop.setOperator('operator')
      return JSON.stringify(r)
    })()`)
    if (!JSON.parse(switchRes).ok) throw new Error(`setOperator('operator') rechazado: ${switchRes.slice(0, 140)}`)
    await cdp.waitFor('config refleja operator', `(async () => {
      const rt = await window.ariaDesktop.getRuntimeConfig()
      return rt.memory?.active_operator === 'operator'
    })()`, 15_000)

    const foundOperator = await cdp.eval(`(async () => {
      const r = await window.ariaDesktop.memorySearch({ query: ${JSON.stringify(marker)} })
      return JSON.stringify(r)
    })()`)
    if (foundOperator.includes(marker)) {
      throw new Error(`FUGA: operator vio el hecho CONFIDENTIAL del owner — ${foundOperator.slice(0, 140)}`)
    }
    report('5b. Aislamiento: operator no ve memoria CONFIDENTIAL del owner', true)

    // tools desactivadas para operator: ninguna fila ok=1 nueva
    const beforeOk = await auditCount(null, true)
    const before = await auditCount()
    const lenBefore = await cdp.eval(bodyLen)
    await cdp.eval(typeInto(TEXTAREA, 'Lista los archivos del proyecto actual con la herramienta que tengas.'))
    await cdp.eval(pressEnter(TEXTAREA))
    await cdp.waitFor('respuesta como operator', `document.body.innerText.length > ${lenBefore} + 40 && !${stopVisible}`, 120_000)
    await sleep(1_500)
    const afterOk = await auditCount(null, true)
    const after = await auditCount()
    if (afterOk !== beforeOk) {
      throw new Error(`SE EJECUTARON tools como operator (${beforeOk}→${afterOk}) · últimas: ${await auditLast(4)}`)
    }
    report('5c. Tools desactivadas para operator', true, `ejecutadas ok=1 estables ${beforeOk}→${afterOk}; total ${before}→${after}`)
  } finally {
    // restauración garantizada: operador original + episodio de prueba borrado
    try {
      await cdp.eval(`(async () => {
        const r = await window.ariaDesktop.setOperator(${JSON.stringify(snapshot)})
        return JSON.stringify(r)
      })()`)
      await cdp.waitFor('operador restaurado', `(async () => {
        const rt = await window.ariaDesktop.getRuntimeConfig()
        return rt.memory?.active_operator === ${JSON.stringify(snapshot)}
      })()`, 15_000)
    } catch (e) {
      report('5z. Restauración del operador', false, String(e).slice(0, 120))
    }
    if (episodeId && marker) {
      try {
        const eraseRaw = await cdp.eval(`(async () => {
          const r = await window.ariaDesktop.memoryErase({ id: ${JSON.stringify(episodeId)}, reason: 'acceptance-test' })
          return JSON.stringify(r)
        })()`)
        const erase = JSON.parse(eraseRaw)
        if (erase.ok !== true) {
          report('5z. Borrado del episodio de prueba', false, `memoryErase sin ok:true: ${eraseRaw.slice(0, 120)}`)
        } else {
          // el operador ya está restaurado: si el episodio siguiera
          // recuperable para el owner, el erase no funcionó
          const afterErase = await cdp.eval(`(async () => {
            const r = await window.ariaDesktop.memorySearch({ query: ${JSON.stringify(marker)} })
            return JSON.stringify(r)
          })()`)
          if (afterErase.includes(marker)) {
            report('5z. Borrado del episodio de prueba', false, 'el episodio sigue recuperable tras memoryErase')
          } else {
            report('5z. Borrado del episodio de prueba', true, 'erase ok y episodio irrecuperable')
          }
        }
      } catch (e) {
        report('5z. Borrado del episodio de prueba', false, String(e).slice(0, 120))
      }
    }
  }
}

/* ── orquestación ─────────────────────────────────────────────────────────── */

const ONLY = (process.env.ACCEPT_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean)
const want = (n) => ONLY.length === 0 || ONLY.includes(n)

/** Mantiene la pantalla encendida durante la corrida: el driver no mueve el
 *  cursor real, y con el monitor apagado por inactividad desktopCapturer
 *  devuelve frames uniformes (rompe los escenarios de visión). */
async function keepDisplayAwake() {
  const code = [
    "import ctypes, time",
    "ctypes.windll.kernel32.SetThreadExecutionState(0x80000003)", // ES_CONTINUOUS|ES_DISPLAY_REQUIRED
    "time.sleep(3600)",
  ].join('; ')
  const child = spawn('python', ['-c', code], { stdio: 'ignore', windowsHide: true })
  child.unref?.()
  return child
}

/** Reinicia el server de Kokoro: los aborts dejan threads zombie computando
 *  en el server (werkzeug no cancela el pipeline) y la contención de CPU de
 *  varias corridas dispara los tiempos de síntesis. Un server fresco por
 *  corrida elimina esa varianza. */
async function ensureKokoroFresh() {
  const { execFileSync } = await import('node:child_process')
  const health = async (timeoutMs = 3_000) => {
    try {
      const r = await fetch('http://127.0.0.1:8021/health', { signal: AbortSignal.timeout(timeoutMs) })
      return r.ok
    } catch { return false }
  }
  // matar el proceso que escucha en 8021 (si lo hay)
  try {
    const out = execFileSync('netstat', ['-ano'], { encoding: 'utf-8', timeout: 15_000 })
    const pids = new Set(
      out.split('\n')
        .filter((l) => l.includes(':8021') && l.includes('LISTENING'))
        .map((l) => l.trim().split(/\s+/).pop())
        .filter((pid) => /^\d+$/.test(pid ?? '')),
    )
    for (const pid of pids) {
      try { execFileSync('taskkill', ['/F', '/PID', pid], { stdio: 'ignore', timeout: 10_000 }) } catch { /* ya muerto */ }
    }
    if (pids.size > 0) console.log(`[acceptance] Kokoro reiniciado (pids: ${[...pids].join(', ')})`)
  } catch { /* sin server previo */ }
  // relanzar con el venv del repo
  const venvPython = resolve(APP_DIR, '..', '..', '.venv-voice', 'Scripts', 'python.exe')
  const serverScript = resolve(APP_DIR, '..', '..', 'voice', 'voice_server.py')
  const { spawn: sp } = await import('node:child_process')
  const { openSync } = await import('node:fs')
  const logFd = openSync(ELECTRON_LOG, 'a')
  const server = sp(venvPython, [serverScript], {
    cwd: resolve(APP_DIR, '..', '..'),
    stdio: ['ignore', logFd, logFd],
    detached: true,
    windowsHide: true,
  })
  server.unref()
  const t0 = Date.now()
  while (!(await health(2_000))) {
    if (Date.now() - t0 > 120_000) throw new Error('Kokoro no levantó en 120s tras el reinicio')
    await sleep(1_000)
  }
  console.log(`[acceptance] Kokoro listo en 8021 (${Date.now() - t0}ms)`)
}

const main = async () => {
  let originalModel = null // se fija tras conectar
  let child = null
  let awaker = null
  let cdp = null
  let childExited = false
  let childExitSignal = null
  let childSpawnError = null

  try {
    // TODO el ciclo de recursos dentro del try: cualquier fallo cae al finally
    console.log(`[acceptance] DB auditoría: ${DB_PATH}`)
    console.log(`[acceptance] log de electron: ${ELECTRON_LOG}`)

    // sandbox: DB temporal, settings copia, perfil aislado
    const { mkdirSync, copyFileSync } = await import('node:fs')
    mkdirSync(RUN_DIR, { recursive: true })
    const repoSettings = resolve(APP_DIR, '..', 'AIAssistant.ClientApp', 'appsettings.json')
    copyFileSync(repoSettings, SETTINGS_COPY)
    console.log(`[acceptance] settings sandbox: ${SETTINGS_COPY}`)

    await ensureKokoroFresh()
    awaker = process.platform === 'win32' ? await keepDisplayAwake() : null

    // puerto libre + lanzar Electron
    if (!(await isPortFree(CDP_PORT))) {
      throw new Error(`Puerto CDP ${CDP_PORT} ocupado: no se puede garantizar identidad.`)
    }
    const electronBin = resolve(APP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe')
    const { openSync, appendFileSync } = await import('node:fs')
    const logFd = openSync(ELECTRON_LOG, 'a')
    child = spawn(electronBin, ['.', `--remote-debugging-port=${CDP_PORT}`], {
      cwd: APP_DIR,
      env: {
        ...process.env,
        KIVA_ACCEPTANCE: '1',
        KIVA_RUN_ID: RUN_ID,
        ARIA_DB_PATH: DB_PATH,
        KIVA_USER_DATA_DIR: PROFILE_DIR,
        ARIA_SETTINGS_PATH: SETTINGS_COPY,
      },
      stdio: ['ignore', logFd, logFd],
      detached: false,
      windowsHide: true,
    })
    child.on('error', (err) => {
      childSpawnError = err
      console.error(`[acceptance] electron spawn error: ${err}`)
    })
    child.on('exit', (code, signal) => {
      childExited = true
      childExitSignal = signal
      try { appendFileSync(ELECTRON_LOG, `\n[acceptance] electron exit ${code} signal ${signal}\n`) } catch { /* best-effort */ }
    })

    // Esperar el PRIMER evento significativo: error de spawn, salida
    // prematura, o que el CDP responda. Deadline de 60s: si Electron está
    // vivo pero nunca publica una página KIVA, ninguna rama del race
    // resolvería sin este timeout.
    const LAUNCH_DEADLINE_MS = 60_000
    let launchPollInterval = null
    let launchCheckInterval = null
    const { outcome: launchOutcome, timers: launchTimers } = await launchRace({
      pollCdp: async () => {
        const targets = await (await fetch(`${CDP_BASE}/json/list`, { signal: AbortSignal.timeout(1_000) })).json()
        return targets.some((t) => t.type === 'page' && /KIVA/i.test(t.title || ''))
      },
      childSpawnError: () => childSpawnError,
      childExited: () => childExited,
      deadlineMs: 60_000,
      pollIntervalMs: 1_000,
      checkIntervalMs: 300,
    })
    if (launchOutcome === 'spawn-error') {
      throw new Error(`Fallo de lanzamiento de Electron: ${childSpawnError}`)
    }
    if (launchOutcome === 'deadline') {
      throw new Error('Electron no publicó una página KIVA en 60s (deadline de arranque)')
    }
    if (launchOutcome === 'exited-early') {
      throw new Error('Electron salió prematuramente durante el arranque')
    }
    // ── conexión CDP + identidad ──
    cdp = await connectCdp()
    await cdp.waitFor('bridge ariaDesktop disponible', `!!window.ariaDesktop`, 30_000)
    const ident = JSON.parse(await cdp.eval(`(async () => {
      const r = await window.ariaDesktop.acceptanceIdentity()
      return JSON.stringify(r)
    })()`, 10_000).catch(() => '{"runId":null}'))
    if (ident.runId !== RUN_ID) {
      throw new Error(`CDP identity mismatch: runId=${ident.runId} expected=${RUN_ID}`)
    }
    console.log(`[acceptance] identidad verificada: runId=${RUN_ID}`)
    const rt = await cdp.eval(`(async () => {
      const c = await window.ariaDesktop.getRuntimeConfig()
      return { provider: c.chat?.provider, model: c.chat?.model, endpoint: c.chat?.endpoint, operator: c.memory?.active_operator }
    })()`)
    console.log(`[acceptance] runtime real: ${JSON.stringify(rt)}`)

    // migracion: leer SETTINGS_COPY (no el appsettings del repo)
    const settingsOnDisk = JSON.parse(readFileSync(SETTINGS_COPY, 'utf-8'))
    const legacyKey = settingsOnDisk?.Transcription?.ApiKey
    if (legacyKey) {
      throw new Error(`FUGA: la ApiKey de transcripcion sigue en claro en appsettings.json (${String(legacyKey).slice(0, 6)}...)`)
    }
    report('0. Migracion: sin ApiKey en claro en appsettings', true)

    // modelo de pruebas
    const testModel = process.env.KIVA_ACCEPTANCE_MODEL || 'deepseek-v4.1-flash:free'
    originalModel = rt.model
    if (testModel && rt.model !== testModel) {
      await cdp.eval(`(async () => {
        await window.ariaDesktop.saveRuntimeConfig({ chat: { model: ${JSON.stringify(testModel)} } })
        return true
      })()`)
      console.log(`[acceptance] modelo de pruebas: ${testModel} (original: ${rt.model})`)
    }

    // sonda de captura
    const probe = await cdp.eval(`(async () => {
      await window.ariaDesktop.armDisplayCapture()
      const c = await window.ariaDesktop.visionCapture()
      return c?.imageBase64?.length ?? 0
    })()`)
    if (probe < 20_000) {
      console.log(`[acceptance] sonda de captura: ${probe} bytes - pantalla uniforme`)
      throw new Error('SESION BLOQUEADA: desbloquea el escritorio y reintenta')
    }
    console.log(`[acceptance] sonda de captura: ${probe} bytes - escritorio disponible`)

    // escenarios
    if (want('3')) try { await calmDown(cdp); await scenarioVoiceAndInterrupt(cdp) } catch (e) { report('3. Voz/interrupcion', false, String(e).slice(0, 260)) }
    if (want('1')) try { await calmDown(cdp); await scenarioChat(cdp); report('1. Chat streaming por UI', true, 'marcador presente en el prompt Y en la respuesta del asistente') } catch (e) { report('1. Chat streaming por UI', false, String(e).slice(0, 260)) }
    if (want('2')) try { await calmDown(cdp); const d = await scenarioTools(cdp); report('2. Tool calling + auditoria', true, d) } catch (e) { report('2. Tool calling + auditoria', false, String(e).slice(0, 260)) }
    if (want('2')) try { await calmDown(cdp); const d = await scenarioToolsMultiRound(cdp); report('2b. Loop multi-ronda (list-read)', true, d) } catch (e) { report('2b. Loop multi-ronda (list-read)', false, String(e).slice(0, 260)) }
    if (want('4')) try {
      await calmDown(cdp)
      // La visión exige un modelo multimodal: la ruta image_url del pool de
      // texto (p.ej. deepseek-v4.1-flash:free) cae a un upstream sin saldo
      // (402 insufficient_credits) aunque el texto del mismo modelo funcione.
      const visionModel = process.env.KIVA_ACCEPTANCE_VISION_MODEL || 'cline-free/nemotron-3.5-super-vl'
      if (visionModel && visionModel !== testModel) {
        await cdp.eval(`(async () => {
          await window.ariaDesktop.saveRuntimeConfig({ chat: { model: ${JSON.stringify(visionModel)} } })
          return true
        })()`)
        console.log(`[acceptance] modelo de visión: ${visionModel}`)
      }
      await scenarioVision(cdp)
    } catch (e) {
      report('4. Vision', false, String(e).slice(0, 260))
    } finally {
      // restaurar el modelo de texto para los escenarios restantes
      try {
        await cdp.eval(`(async () => {
          await window.ariaDesktop.saveRuntimeConfig({ chat: { model: ${JSON.stringify(testModel)} } })
          return true
        })()`, 15_000)
      } catch { /* best-effort */ }
    }
    if (want('5')) try { await calmDown(cdp); await scenarioOperator(cdp) } catch (e) { report('5. Operador', false, String(e).slice(0, 260)) }
  } catch (e) {
    report('arranque/conexion', false, String(e))
  } finally {
    try {
      if (cdp && originalModel) {
        await cdp.eval(`(async () => {
          await window.ariaDesktop.saveRuntimeConfig({ chat: { model: ${JSON.stringify(originalModel)} } })
          return true
        })()`, 15_000)
      }
    } catch { /* best-effort */ }
    cdp?.close()
    try { child?.kill() } catch { /* ya muerto */ }
    try { awaker?.kill() } catch { /* ya muerto */ }
    let orphaned = true
    for (let i = 0; i < 20; i++) {
      try {
        await fetch(`${CDP_BASE}/json/version`, { signal: AbortSignal.timeout(500) })
        await sleep(500)
      } catch {
        orphaned = false
        break
      }
    }
    results.push({ scenario: 'Z. Sin procesos huerfanos', ok: !orphaned, detail: orphaned ? 'CDP seguia respondiendo tras cerrar electron' : '' })
    if (orphaned) {
      console.log('FAIL  Z. Sin procesos huerfanos — CDP seguia respondiendo tras cerrar electron')
    }
    if (child && child.exitCode === null && !childExited) {
      // distinguir exit real de timeout: si vence el plazo, reportar
      const exitedNormally = await new Promise((res) => {
        child.once('exit', () => res(true))
        setTimeout(() => res(false), 5_000)
      })
      if (!exitedNormally) {
        try { child.kill('SIGKILL') } catch { /* ya muerto */ }
        // esperar la terminación forzada antes de borrar los archivos
        await new Promise((res) => {
          child.once('exit', res)
          setTimeout(res, 5_000).unref?.()
        })
        results.push({ scenario: 'Z. Cierre del proceso electron', ok: false, detail: 'el hijo no termino tras 5s (SIGKILL enviado)' })
        console.log('FAIL  Z. Cierre del proceso electron — SIGKILL enviado')
      } else {
        results.push({ scenario: 'Z. Cierre del proceso electron', ok: true })
      }
    } else {
      results.push({ scenario: 'Z. Cierre del proceso electron', ok: true, detail: 'no aplicable (proceso ya terminado)' })
    }
    let cleanupOk = true
    let cleanupDetail = ''
    try {
      rmSync(RUN_DIR, { recursive: true, force: true })
    } catch (cleanupErr) {
      cleanupOk = false
      cleanupDetail = String(cleanupErr)
    }
    results.push({ scenario: 'Z. Limpieza del sandbox', ok: cleanupOk, detail: cleanupDetail })
    if (!cleanupOk) {
      console.log('FAIL  Z. Limpieza del sandbox')
    }
  }
  const pass = results.filter((r) => r.ok).length
  console.log(`\n=== ${pass}/${results.length} escenarios PASS ===`)
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.scenario}${r.detail ? ` -- ${r.detail}` : ''}`)
  process.exit(pass === results.length ? 0 : 1)
}

main()
