import { useEffect, useRef } from 'react'

/**
 * Recuperación AUTOMÁTICA de sesión (auditoría S4): con fault activo y
 * sessionAutoRecover habilitado, programa un intento de onRecover cada
 * intervalo configurado (acotado a [5s, 600s]) mientras la condición siga
 * activa, reprogramando siempre el siguiente tick. Si `recovering` es true
 * al disparar el timer, el intento se omite pero el ciclo se reprograma
 * igual (sin solapes). La lógica de programación vive en
 * createAutoRecoverScheduler (pura, sin React) para poder testearla con
 * timers reales desde tests/session-auto-recover.test.ts.
 *
 * Se monta una sola vez desde MainWindow. Módulo lib para respetar
 * react-refresh (los archivos de componentes solo exportan componentes).
 * Nota: el reset de caché de sesión del backend (resetCachedBackendSession
 * en lib/backendSession.ts) lo maneja SettingsPanel en su propio flujo;
 * este hook no lo invoca.
 */

export interface AutoRecoverSchedulerOptions {
  /** Milisegundos entre intentos. El hook lo acota a [5000, 600000]. */
  intervalMs: number
  /** true mientras la condición de reintento siga activa (fault && autoRecover). */
  isDue: () => boolean
  /** Acción a disparar en cada tick con la condición activa. */
  onFire: () => void
}

export interface AutoRecoverScheduler {
  /** Cancela la cadena de setTimeout encadenados; idempotente. */
  stop: () => void
}

/** Programador puro de reintentos con setTimeout encadenado: cada tick
 *  reevalúa isDue; si sigue activa dispara onFire y reprograma, si no,
 *  limpia la cadena sin crear más timers. Un throw de onFire corta la
 *  cadena (el hook re-crea el scheduler cuando cambian fault/autoRecover). */
export function createAutoRecoverScheduler(options: AutoRecoverSchedulerOptions): AutoRecoverScheduler {
  const intervalMs = Math.max(1, Math.floor(options.intervalMs))
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false

  const tick = (): void => {
    timer = null
    if (stopped || !options.isDue()) return
    options.onFire()
    if (stopped) return
    // Reprograma SIEMPRE el siguiente tick mientras la condición siga activa;
    // el guard de recovering vive en onFire del hook, así que un tick omitido
    // no detiene el ciclo.
    timer = setTimeout(tick, intervalMs)
  }

  timer = setTimeout(tick, intervalMs)

  return {
    stop: () => {
      stopped = true
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
    },
  }
}

export function useSessionAutoRecover(options: {
  fault: unknown
  autoRecover: boolean
  intervalSeconds: number
  /** true mientras haya una recuperación en curso: evita solapar intentos. */
  recovering?: boolean
  onRecover: () => void
}) {
  const { fault, autoRecover, intervalSeconds, recovering, onRecover } = options
  const recoverRef = useRef(onRecover)
  const recoveringRef = useRef(false)
  useEffect(() => {
    recoverRef.current = onRecover
  }, [onRecover])
  useEffect(() => {
    recoveringRef.current = Boolean(recovering)
  }, [recovering])
  useEffect(() => {
    if (!fault || !autoRecover) return
    const intervalMs = Math.max(5, Math.min(600, intervalSeconds || 30)) * 1000
    // El cleanup (desmonte o condición falsa) corta la cadena de reintentos;
    // si la condición vuelve, el efecto monta un scheduler nuevo.
    return createAutoRecoverScheduler({
      intervalMs,
      isDue: () => Boolean(fault) && autoRecover,
      onFire: () => {
        // Sin solapes: si ya hay una recuperación en curso, este intento se
        // omite y el tick se reprograma igual.
        if (recoveringRef.current) return
        recoverRef.current()
      },
    }).stop
  }, [fault, autoRecover, intervalSeconds])
}
