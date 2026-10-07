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
    return { fire, armed: false }
  }
  return { fire: false, armed: true }
}
