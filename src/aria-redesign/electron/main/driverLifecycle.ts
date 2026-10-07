import net from 'node:net'

/**
 * Utilidades del driver de aceptación, extraídas para poder probarlas sin
 * Electron ni servicios reales (paquete 2, desacoplamiento del driver).
 */

/** Verifica si un puerto TCP está libre en 127.0.0.1. */
export function isPortFree(port: number, host = '127.0.0.1'): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket()
    const done = (free: boolean) => { socket.destroy(); resolve(free) }
    socket.once('connect', () => done(false))
    socket.once('error', () => done(true))
    socket.connect(port, host)
  })
}

export type LaunchOutcome = 'cdp-ready' | 'spawn-error' | 'exited-early' | 'deadline'

export interface LaunchRaceDeps {
  /** Devuelve true cuando el CDP del proceso está listo. */
  pollCdp: () => Promise<boolean>
  childSpawnError: () => Error | null
  childExited: () => boolean
  deadlineMs: number
  pollIntervalMs?: number
  checkIntervalMs?: number
}

/**
 * Race de arranque: resuelve con el PRIMER evento significativo.
 * Garantiza que los intervalos y el deadline se limpian al resolver.
 */
export async function launchRace(deps: LaunchRaceDeps): Promise<LaunchOutcome> {
  const pollMs = deps.pollIntervalMs ?? 1_000
  const checkMs = deps.checkIntervalMs ?? 300
  let pollInterval: ReturnType<typeof setInterval> | null = null
  let checkInterval: ReturnType<typeof setInterval> | null = null
  let deadlineTimer: ReturnType<typeof setTimeout> | null = null

  const cleanup = () => {
    if (pollInterval) clearInterval(pollInterval)
    if (checkInterval) clearInterval(checkInterval)
    if (deadlineTimer) clearTimeout(deadlineTimer)
  }

  return Promise.race([
    new Promise<LaunchOutcome>((res) => {
      pollInterval = setInterval(async () => {
        try {
          if (await deps.pollCdp()) {
            cleanup()
            res('cdp-ready')
          }
        } catch { /* aún no */ }
      }, pollMs)
    }),
    new Promise<LaunchOutcome>((res) => {
      checkInterval = setInterval(() => {
        if (deps.childSpawnError()) { cleanup(); res('spawn-error') }
        else if (deps.childExited()) { cleanup(); res('exited-early') }
      }, checkMs)
    }),
    new Promise<LaunchOutcome>((res) => {
      deadlineTimer = setTimeout(() => { cleanup(); res('deadline') }, deps.deadlineMs)
    }),
  ])
}
