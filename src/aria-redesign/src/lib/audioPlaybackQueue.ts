/**
 * AudioPlaybackQueue — despachador FIFO de clips de audio con abort
 * instantáneo (paquete 3, barge-in).
 *
 * - enqueue(src): reproduce los clips EN ORDEN estricto; si la síntesis de la
 *   oración 2 termina antes que la 1, la 2 espera en buffer hasta que la 1
 *   haya sonado.
 * - abortPlayback(): corta el elemento EN CURSO al instante, limpia los clips
 *   pendientes y dispara el hook onAbortInFlight (que cancela las síntesis
 *   TTS en vuelo hacia el servicio de voz).
 *
 * createAudio es inyectable para poder probar la cola sin DOM.
 */

export interface AudioPlaybackQueueDeps {
  createAudio: (src: string, tag?: string) => HTMLAudioElement
  /** Aborta las solicitudes de síntesis TTS en vuelo (ej. voiceStop IPC). */
  onAbortInFlight?: () => void
}

interface ActivePlayback {
  el: HTMLAudioElement
  finish: () => void
}

export class AudioPlaybackQueue {
  private readonly deps: AudioPlaybackQueueDeps
  private tail: Promise<void> = Promise.resolve()
  private active: ActivePlayback | null = null
  private generation = 0

  constructor(deps: AudioPlaybackQueueDeps) {
    this.deps = deps
  }

  /** Encola un clip: se reproduce cuando todos los anteriores terminen. */
  enqueue(src: string, volume = 1): Promise<void> {
    const generation = this.generation
    const play = async (): Promise<void> => {
      if (generation !== this.generation) {
        return // la cola fue abortada: este clip ya no suena
      }
      await new Promise<void>((resolve) => {
        const el = this.deps.createAudio(src)
        el.volume = Math.min(1, Math.max(0.1, volume))
        let settled = false
        const finish = () => {
          if (settled) return
          settled = true
          if (this.active?.el === el) this.active = null
          resolve()
        }
        this.active = { el, finish }
        el.onended = finish
        el.onerror = finish
        el.play().catch(finish)
      })
    }
    const run = this.tail.then(play, play)
    // el fallo de un clip no rompe la cadena FIFO de los siguientes
    this.tail = run.then(() => undefined, () => undefined)
    return run
  }

  /**
   * Barge-in: corta el clip en curso (<100ms), vacía el buffer de clips
   * pendientes (los que aún no empezaron a sonar) y aborta las síntesis
   * TTS en vuelo. Incrementa la generación para invalidar la cadena FIFO.
   */
  abortPlayback(): void {
    this.generation += 1
    this.tail = Promise.resolve()

    const active = this.active
    this.active = null
    if (active) {
      active.el.onended = null
      active.el.onerror = null
      try {
        active.el.pause()
        active.el.src = ''
      } catch {
        /* elemento ya cerrado */
      }
      active.finish()
    }

    this.deps.onAbortInFlight?.()
  }

  /**
   * Registra un elemento como ACTIVO para que abortPlayback() pueda cortarlo.
   * El llamador reproduce el elemento y resuelve su propia promesa vía
   * onSettled (invocado tanto al terminar naturalmente como al abortar).
   */
  enqueueActive(src: string, volume: number, onSettled: () => void, tag?: string): HTMLAudioElement {
    const el = this.deps.createAudio(src, tag)
    el.volume = Math.min(1, Math.max(0.1, volume))
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      if (this.active?.el === el) this.active = null
      onSettled()
    }
    el.onended = finish
    el.onerror = finish
    this.active = { el, finish }
    return el
  }

  /** ¿Hay un clip sonando en este instante? */
  isPlaying(): boolean {
    return this.active !== null
  }
}
