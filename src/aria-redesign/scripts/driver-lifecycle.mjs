/**
 * Utilidades del driver de aceptación — implementación única compartida
 * entre acceptance.mjs y las pruebas. JavaScript puro (sin TypeScript)
 * para poder importarse desde Node sin transpilador.
 */
import net from 'node:net'

/** Evalúa el flanco de barge-in: función pura, testeable sin DOM ni audio. */
export function evalBargeIn(micRms, threshold, isKivaSpeaking, bargeInArmed) {
  if (micRms >= threshold) {
    const fire = bargeInArmed && isKivaSpeaking
    return { fire, armed: false }
  }
  return { fire: false, armed: true }
}

/** Verifica si un puerto TCP está libre en el host indicado. */
export function isPortFree(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = new net.Socket()
    const done = (free) => { socket.destroy(); resolve(free) }
    socket.once('connect', () => done(false))
    socket.once('error', () => done(true))
    socket.connect(port, host)
  })
}

/**
 * Race de arranque: resuelve con el PRIMER evento significativo.
 * Limpia todos los intervalos y el deadline al resolver.
 * deps: { pollCdp, childSpawnError, childExited, deadlineMs, pollIntervalMs?, checkIntervalMs? }
 * Devuelve: { outcome, timers } donde timers contiene los identificadores
 * para verificar que fueron limpiados.
 */
export async function launchRace(deps) {
  const pollMs = deps.pollIntervalMs ?? 1_000
  const checkMs = deps.checkIntervalMs ?? 300
  const timers = { pollInterval: null, checkInterval: null, deadlineTimer: null }
  let resolved = false

  const cleanup = () => {
    if (resolved) return
    resolved = true
    if (timers.pollInterval) { clearInterval(timers.pollInterval); timers.pollInterval = null }
    if (timers.checkInterval) { clearInterval(timers.checkInterval); timers.checkInterval = null }
    if (timers.deadlineTimer) { clearTimeout(timers.deadlineTimer); timers.deadlineTimer = null }
  }

  const outcome = await Promise.race([
    new Promise((res) => {
      timers.pollInterval = setInterval(async () => {
        try {
          if (await deps.pollCdp()) {
            cleanup()
            res('cdp-ready')
          }
        } catch { /* aún no */ }
      }, pollMs)
    }),
    new Promise((res) => {
      timers.checkInterval = setInterval(() => {
        if (deps.childSpawnError()) { cleanup(); res('spawn-error') }
        else if (deps.childExited()) { cleanup(); res('exited-early') }
      }, checkMs)
    }),
    new Promise((res) => {
      timers.deadlineTimer = setTimeout(() => { cleanup(); res('deadline') }, deps.deadlineMs)
    }),
  ])

  return { outcome, timers }
}
