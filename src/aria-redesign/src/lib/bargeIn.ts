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
