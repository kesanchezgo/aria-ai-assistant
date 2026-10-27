/**
 * evalBargeIn — función pura de detección de barge-in.
 * Compartida entre el hook (renderer) y las pruebas.
 */

export interface BargeInState {
  fire: boolean
  armed: boolean
}

/** Evalúa el flanco de barge-in: función pura, testeable sin DOM ni audio. */
export function evalBargeIn(
  micRms: number,
  threshold: number,
  isKivaSpeaking: boolean,
  bargeInArmed: boolean,
): BargeInState {
  if (micRms >= threshold) {
    const fire = bargeInArmed && isKivaSpeaking
    // el desarme ocurre SOLO cuando el barge-in dispara; si el usuario habla
    // pero KIVA no está en TTS, el estado armado se conserva para que el
    // barge-in pueda disparar cuando KIVA empiece a reproducir
    return { fire, armed: fire ? false : bargeInArmed }
  }
  return { fire: false, armed: true }
}

/** Medición real de latencia de barge-in (fin de la afirmación "<100ms"):
 *  la latencia total = tick de detección (cuantización del monitor de 90ms)
 *  + ejecución del stop() de TTS. Se registra en cada barge-in real para
 *  que el claim sea empírico, no de diseño. */
export interface BargeInLatencyReport {
  /** performance.now() del flanco detectado en el hook de captura. */
  flankAt: number
  /** performance.now() cuando stop() de TTS terminó. */
  stoppedAt: number
  /** Duración sincrónica de stop() (corte de clip activo + voiceStop). */
  stopExecMs: number
  /** Cuantización del tick de monitor (peor caso añadido por el polling). */
  tickQuantumMs: number
  /** flankAt→stoppedAt: latencia medible dentro del renderer. */
  totalMs: number
}

export function buildBargeInLatencyReport(
  flankAt: number,
  stoppedAt: number,
  stopExecMs: number,
  tickQuantumMs: number,
): BargeInLatencyReport {
  const totalMs = Math.max(0, stoppedAt - flankAt)
  return { flankAt, stoppedAt, stopExecMs, tickQuantumMs, totalMs }
}
