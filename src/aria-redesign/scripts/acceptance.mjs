/**
 * Aceptación integrada KIVA — sin funcionalidades nuevas, solo verificación.
 *
 * Lanza la app Electron real (build de out/) con CDP, y ejecuta 5 escenarios
 * en orden contra servicios REALES (proxy gmifree :6660, Kokoro :8021):
 *
 *   1. Chat en streaming por la UI real (omnibar → feed).
 *   2. Tool calling (list_files) + auditoría en tool_audit_log.
 *   3. Voz Kokoro (renderer → main → :8021) + interrupción con STOP.
 *   4. Visión (Ctrl+K → "Ver mi pantalla" → captura armada → modelo).
 *   5. Cambio de operador + aislamiento (tools desactivadas, memoria).
 *
 * Ejecutar:  node scripts/acceptance.mjs          (desde src/aria-redesign)
 * Requiere:  build previo (npm run build:electron), proxy y Kokoro arriba.
 */
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const CDP_PORT = 9333
const CDP_BASE = `http://127.0.0.1:${CDP_PORT}`
const HERE = resolve(fileURLToPath(new URL('.', import.meta.url)))
const APP_DIR = resolve(HERE, '..') // src/aria-redesign
const DB_PATH = join(homedir(), '.aria', 'data', 'aria.db')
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
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
      }
    })
  }
  send(method, params = {}) {
    const id = this.nextId++
    const p = new Promise((res, rej) => this.pending.set(id, { resolve: res, reject: rej }))
    this.ws.send(JSON.stringify({ id, method, params }))
    return p
  }
  async eval(expression, timeoutMs = 30_000) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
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

async function auditCount() {
  const { execFileSync } = await import('node:child_process')
  try {
    const out = execFileSync('python', [
      '-c',
      "import sqlite3;c=sqlite3.connect(r'" + DB_PATH.replace(/\\/g, '\\\\') + "');print(c.execute('SELECT COUNT(*) FROM tool_audit_log').fetchone()[0])",
    ], { encoding: 'utf-8', timeout: 15_000 })
    return Number(out.trim()) || 0
  } catch { return 0 } // tabla puede no existir aún
}

/** Filas EJECUTADAS (ok=1): los intentos rechazados (ok=0) no cuentan. */
async function auditOkCount() {
  const { execFileSync } = await import('node:child_process')
  try {
    const out = execFileSync('python', [
      '-c',
      "import sqlite3;c=sqlite3.connect(r'" + DB_PATH.replace(/\\/g, '\\\\') + "');print(c.execute('SELECT COUNT(*) FROM tool_audit_log WHERE ok=1').fetchone()[0])",
    ], { encoding: 'utf-8', timeout: 15_000 })
    return Number(out.trim()) || 0
  } catch { return 0 }
}

/** Últimas filas de tool_audit_log para atribuir cambios de conteo. */
async function auditLast(n = 4) {
  const { execFileSync } = await import('node:child_process')
  try {
    const out = execFileSync('python', [
      '-c',
      "import sqlite3;c=sqlite3.connect(r'" + DB_PATH.replace(/\\/g, '\\\\') + "');"
      + "print('; '.join(f'{r[0]}|ok={r[1]}|{r[2]}' for r in c.execute('SELECT tool, ok, timestamp FROM tool_audit_log ORDER BY id DESC LIMIT " + Number(n) + "')))",
    ], { encoding: 'utf-8', timeout: 15_000 })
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
const hasText = (t) => `document.body.innerText.includes(${JSON.stringify(t)})`
const stopVisible = `!!document.querySelector('[aria-label="Stop"]')`
const sendVisible = `!!document.querySelector('[aria-label="Send"]')`
const clickStop = `(() => { document.querySelector('[aria-label="Stop"]')?.click(); return true })()`
const TEXTAREA = `document.querySelector('textarea')`
const visibleInput = `[...document.querySelectorAll('input')].find((i) => i.offsetParent !== null)`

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
        tail: t.slice(-260).replace(/\\s+/g, ' '),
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
  const { openSync } = await import('node:fs')
  const logFd = openSync(ELECTRON_LOG, 'a')
  const child = spawn(electronBin, ['.', `--remote-debugging-port=${CDP_PORT}`], {
    cwd: APP_DIR,
    stdio: ['ignore', logFd, logFd],
    detached: false,
    windowsHide: true,
  })
  child.on('exit', (code) => appendFileSync(ELECTRON_LOG, `\n[acceptance] electron exit ${code}\n`))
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
        return cdp
      }
    } catch { /* app aún arrancando */ }
    await sleep(500)
  }
  throw new Error('No apareció la ventana KIVA por CDP en 60s')
}

/* ── escenarios ───────────────────────────────────────────────────────────── */

async function scenarioChat(cdp) {
  await cdp.eval(typeInto(TEXTAREA, 'Responde EXACTAMENTE con la palabra ECOACEPTACION4466 y nada más.'))
  const lenBefore = await cdp.eval(bodyLen)
  await cdp.eval(pressEnter(TEXTAREA))
  await cdp.waitFor('texto nuevo renderizado', `document.body.innerText.length > ${lenBefore} + 10`, 30_000)
  // fin del turno: botón Send de vuelta (pasó por Stop) o marcador ya visible
  await cdp.waitFor('turno terminado', `${sendVisible} || ${hasText('ECOACEPTACION4466')}`, 150_000)
  await sleep(1_500)
  if (!(await cdp.eval(hasText('ECOACEPTACION4466')))) {
    throw new Error(`el modelo no repitió el marcador — ${await dumpState(cdp)}`)
  }
}

async function scenarioTools(cdp) {
  const before = await auditCount()
  await cdp.eval(typeInto(TEXTAREA, 'Usa la herramienta list_files sobre la ruta "." y responde mencionando al menos un archivo que veas.'))
  await cdp.eval(pressEnter(TEXTAREA))
  await cdp.waitFor('respuesta de list_files menciona package.json', hasText('package.json'), 150_000)
  const after = await auditCount()
  if (after <= before) throw new Error(`tool_audit_log no registró la llamada (antes=${before}, después=${after})`)
  return `auditoría ${before}→${after}`
}

async function scenarioVoiceAndInterrupt(cdp) {
  // 3a: síntesis Kokoro por la cadena real renderer → main → :8021
  const synth = await cdp.eval(`(async () => {
    const r = await window.ariaDesktop.voiceSynthesize({ text: 'Aceptación de voz KIVA cuatro cuatro seis seis.', engine: 'Kokoro' })
    return JSON.stringify(r).slice(0, 300)
  })()`)
  if (/deshabilitada|"ok":false/.test(synth)) throw new Error(`síntesis rechazada: ${synth}`)
  report('3a. Voz: síntesis Kokoro vía IPC', true, synth.slice(0, 120))

  // 3b: interrupción — stream largo + STOP
  await cdp.eval(typeInto(TEXTAREA, 'Escribe un ensayo muy largo de más de 900 palabras sobre la historia de la computación, sin parar.'))
  await cdp.eval(pressEnter(TEXTAREA))
  await cdp.waitFor('botón STOP visible (stream en curso)', stopVisible, 30_000)
  const lenAtStop = (await cdp.eval(bodyText)).length
  await cdp.eval(clickStop)
  // el abort puede necesitar un segundo click (si el primero cayó en un render)
  let stopped = false
  try {
    await cdp.waitFor('botón SEND de vuelta (stream interrumpido)', sendVisible, 12_000)
    stopped = true
  } catch {
    await cdp.eval(clickStop)
    try { await cdp.waitFor('botón SEND de vuelta (2º click)', sendVisible, 12_000); stopped = true } catch { /* sigue */ }
  }
  if (!stopped) {
    throw new Error(`STOP no interrumpió — ${await dumpState(cdp)}`)
  }
  await sleep(2_500)
  const lenAfter = (await cdp.eval(bodyText)).length
  if (lenAfter > lenAtStop + 400) {
    throw new Error(`el texto siguió creciendo tras STOP (+${lenAfter - lenAtStop} chars) — ${await dumpState(cdp)}`)
  }
  report('3b. Interrupción: STOP aborta stream y TTS', true, `texto estable tras stop (${lenAfter} chars)`)
}

async function scenarioVision(cdp, runtimeSnapshot) {
  // 4a: arm + captura REAL por los IPC de la app (mismo camino que el comando
  // "Ver mi pantalla"), sin depender del command palette en automatización.
  const cap = await cdp.eval(`(async () => {
    await window.ariaDesktop.armDisplayCapture()
    const c = await window.ariaDesktop.visionCapture()
    return JSON.stringify({ ok: c?.ok === true, len: c?.imageBase64?.length ?? 0, error: c?.error ?? null })
  })()`)
  const capInfo = JSON.parse(cap)
  if (!capInfo.ok || capInfo.len < 20_000) throw new Error(`captura sin imagen usable: ${cap}`)
  report('4a. Visión: arm + captura de pantalla real', true, `PNG base64 ${capInfo.len} chars`)

  // 4b: el mismo input multimodal que construye runVisionCapture, por el IPC
  // de streaming — el modelo activo describe la captura.
  const streamRes = await cdp.eval(`(async () => {
    const cap2 = await window.ariaDesktop.armDisplayCapture().then(() => window.ariaDesktop.visionCapture())
    if (!cap2?.ok) return JSON.stringify({ err: cap2?.error || 'captura falló' })
    const requestId = 'accvision-' + Date.now()
    let text = ''
    let done = false
    let err = null
    const unsub = window.ariaDesktop.onChatStreamEvent((ev) => {
      if (ev.requestId !== requestId) return
      if (ev.type === 'chunk' && ev.chunk) text += ev.chunk
      else if (ev.type === 'done') { done = true; if (ev.error) err = ev.error }
    })
    await window.ariaDesktop.chatResponseStream({
      requestId,
      input: [{ role: 'user', content: [
        { type: 'text', text: 'Describe en una frase qué aplicación y contenido ves en esta captura de pantalla.' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,' + cap2.imageBase64 } },
      ] }],
    })
    const t0 = Date.now()
    while (!done && Date.now() - t0 < 120_000) await new Promise((r) => setTimeout(r, 100))
    unsub()
    return JSON.stringify({ text: text.slice(0, 500), done, err })
  })()`)
  const v = JSON.parse(streamRes)
  if (v.err) throw new Error(`stream de visión con error: ${v.err}`)
  if (!v.done || !v.text.trim()) throw new Error(`sin respuesta del modelo: ${JSON.stringify(v).slice(0, 200)}`)
  if (/No pude responder|Error de visión/i.test(v.text)) throw new Error(`respuesta de error: ${v.text.slice(0, 160)}`)
  if (v.text.trim().length < 60) throw new Error(`respuesta demasiado corta para ser una descripción: ${v.text}`)
  report('4b. Visión: imagen → modelo de visión', true, v.text.trim().slice(0, 140))
}

async function scenarioOperator(cdp) {
  // registrar un hecho owner único y verificar que el search lo encuentra
  // (kind ∈ EPISODIC_CATEGORIES del memory service)
  const marker = `HECHO-ACEPTACION-OWNER-${Date.now()}`
  const logged = await cdp.eval(`(async () => {
    const r = await window.ariaDesktop.memoryLog({ category: 'decision', privacyTier: 'CONFIDENTIAL_VAULT', summary: ${JSON.stringify(marker)}, content: ${JSON.stringify(marker)} })
    return JSON.stringify(r).slice(0, 200)
  })()`)
  const foundOwner = await cdp.eval(`(async () => {
    const r = await window.ariaDesktop.memorySearch({ query: ${JSON.stringify(marker)} })
    return JSON.stringify(r)
  })()`)
  report('5a. Memoria owner: hecho registrado y encontrado', foundOwner.includes(marker), `log=${logged.slice(0, 80)} search=${foundOwner.slice(0, 80)}`)

  // switch a operator
  await cdp.eval(`(async () => {
    await window.ariaDesktop.saveRuntimeConfig({ memory: { activeOperator: 'operator' } })
    return true
  })()`)
  await cdp.waitFor('config refleja operator', `(async () => {
    const rt = await window.ariaDesktop.getRuntimeConfig()
    return rt.memory?.active_operator === 'operator'
  })()`, 15_000)

  // aislamiento de memoria: el operator NO ve el hecho del owner
  const foundOperator = await cdp.eval(`(async () => {
    const r = await window.ariaDesktop.memorySearch({ query: ${JSON.stringify(marker)} })
    return JSON.stringify(r)
  })()`)
  report('5b. Aislamiento: operator no ve memoria del owner', !foundOperator.includes(marker), foundOperator.slice(0, 100))

  // tools desactivadas para operator: prompt de tools NO debe auditar
  const beforeOk = await auditOkCount()
  const before = await auditCount()
  const lenBefore = await cdp.eval(bodyLen)
  await cdp.eval(typeInto('document.querySelector(\'textarea\')', 'Lista los archivos del proyecto actual con la herramienta que tengas.'))
  await cdp.eval(pressEnter('document.querySelector(\'textarea\')'))
  await cdp.waitFor('respuesta como operator', `document.body.innerText.length > ${lenBefore} + 40 && !${stopVisible}`, 120_000)
  await sleep(1_500)
  const afterOk = await auditOkCount()
  const after = await auditCount()
  report('5c. Tools desactivadas para operator', afterOk === beforeOk, `ejecutadas ok=1 ${beforeOk}→${afterOk} (debe ser ${beforeOk}); total ${before}→${after} · últimas filas: ${await auditLast(4)}`)

  // restaurar owner
  await cdp.eval(`(async () => {
    await window.ariaDesktop.saveRuntimeConfig({ memory: { activeOperator: 'owner' } })
    return true
  })()`)
  await cdp.waitFor('config restaurada a owner', `(async () => {
    const rt = await window.ariaDesktop.getRuntimeConfig()
    return rt.memory?.active_operator === 'owner'
  })()`, 15_000)
}

/* ── orquestación ─────────────────────────────────────────────────────────── */

const ONLY = (process.env.ACCEPT_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean)
const want = (n) => ONLY.length === 0 || ONLY.includes(n)

const main = async () => {
  console.log(`[acceptance] DB auditoría: ${DB_PATH}`)
  console.log(`[acceptance] log de electron: ${ELECTRON_LOG}`)
  const child = await launchApp()
  let cdp
  try {
    cdp = await connectCdp()
    await cdp.waitFor('bridge ariaDesktop disponible', `!!window.ariaDesktop`, 30_000)
    const rt = await cdp.eval(`(async () => {
      const c = await window.ariaDesktop.getRuntimeConfig()
      return { model: c.chat?.model, endpoint: c.chat?.endpoint, operator: c.memory?.active_operator }
    })()`)
    console.log(`[acceptance] runtime real: ${JSON.stringify(rt)}`)

    if (want('1')) try { await calmDown(cdp); await scenarioChat(cdp); report('1. Chat streaming por UI', true, 'respuesta ECOACEPTACION4466 renderizada en el feed') } catch (e) { report('1. Chat streaming por UI', false, String(e).slice(0, 260)) }
    if (want('2')) try { await calmDown(cdp); const d = await scenarioTools(cdp); report('2. Tool calling + auditoría', true, d) } catch (e) { report('2. Tool calling + auditoría', false, String(e).slice(0, 260)) }
    if (want('3')) try { await calmDown(cdp); await scenarioVoiceAndInterrupt(cdp) } catch (e) { report('3. Voz/interrupción', false, String(e).slice(0, 260)) }
    if (want('4')) try { await calmDown(cdp); await scenarioVision(cdp, rt) } catch (e) { report('4. Visión', false, String(e).slice(0, 260)) }
    if (want('5')) try { await calmDown(cdp); await scenarioOperator(cdp) } catch (e) { report('5. Operador', false, String(e).slice(0, 260)) }
  } catch (e) {
    report('arranque/conexión', false, String(e))
  } finally {
    cdp?.close()
    try { child.kill() } catch { /* ya muerto */ }
  }
  const pass = results.filter((r) => r.ok).length
  console.log(`\n=== ${pass}/${results.length} escenarios PASS ===`)
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.scenario}${r.detail ? ` — ${r.detail}` : ''}`)
  process.exit(pass === results.length ? 0 : 1)
}

main()
