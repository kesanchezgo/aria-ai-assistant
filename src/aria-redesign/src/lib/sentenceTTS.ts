/**
 * Sentence-level TTS pipeline — instead of waiting for the full response and
 * generating one long audio clip, detects sentence boundaries in the streaming
 * text and generates TTS per sentence. The first sentence starts playing while
 * the rest of the response is still streaming.
 *
 * Perceived latency drops from (full_response_time + full_tts_time) to
 * (first_sentence_time + first_tts_time) ≈ 3x faster voice conversation.
 */

import { AudioPlaybackQueue } from './audioPlaybackQueue'

export type SentenceTTSState = 'idle' | 'speaking' | 'done'

type QueuedClip = {
  text: string
  audioUrl: string | null
  audio: HTMLAudioElement | null
  generating: boolean
  /** ya reproducido — nunca se vuelve a seleccionar */
  played?: boolean
  /** síntesis falló — se omite para no trabar la cola */
  failed?: boolean
}

/** Split streaming text into complete sentences. Returns [sentences, remainder]. */
function extractSentences(buffer: string): [string[], string] {
  const sentences: string[] = []
  let remainder = buffer
  // Match sentences ending in . ! ? followed by whitespace or end
  const re = /([.!?…]+)\s/g
  let lastEnd = 0
  let match: RegExpExecArray | null
  while ((match = re.exec(remainder)) !== null) {
    const end = match.index + match[0].length
    const sentence = remainder.slice(lastEnd, end).trim()
    if (sentence.length > 3) {
      sentences.push(sentence)
      lastEnd = end
    }
  }
  remainder = remainder.slice(lastEnd)
  return [sentences, remainder]
}

export class SentenceTTSScheduler {
  private queue: QueuedClip[] = []
  private playing = false
  private synth: (text: string) => Promise<{ ok: boolean; audioBase64?: string }>
  private volume: number
  private onStateChange: (state: SentenceTTSState, currentText: string) => void
  private stopped = false

  private readonly playback: AudioPlaybackQueue

  constructor(
    synth: (text: string) => Promise<{ ok: boolean; audioBase64?: string }>,
    volume: number,
    onStateChange: (state: SentenceTTSState, currentText: string) => void,
    playbackDeps?: { createAudio: (src: string) => HTMLAudioElement; onAbortInFlight?: () => void },
  ) {
    this.synth = synth
    this.volume = volume
    this.onStateChange = onStateChange
    // FIFO propio: la oración 2 espera en buffer hasta que la 1 haya sonado.
    // abortPlayback corta el clip activo Y dispara voiceStop (síntesis en vuelo).
    this.playback = new AudioPlaybackQueue({
      createAudio: playbackDeps?.createAudio ?? ((src) => new Audio(src)),
      onAbortInFlight: () => {
        if (typeof window === 'undefined') return // tests en node
        void window.ariaDesktop?.voiceStop?.()
      },
    })
  }

  /** Feed a chunk of streaming text. Detects sentence boundaries and queues TTS. */
  feed(chunk: string) {
    if (this.stopped) return
    const [sentences, remainder] = extractSentences(this.buffer + chunk)
    this.buffer = remainder
    for (const sentence of sentences) {
      this.queue.push({ text: sentence, audioUrl: null, audio: null, generating: false })
      void this.generateNext()
    }
  }

  /** Call when the LLM response is complete. Processes the remaining buffer. */
  flush(remainingText: string) {
    if (this.stopped) return
    const final = (this.buffer + remainingText).trim()
    this.buffer = ''
    this.flushed = true
    if (final.length > 2) {
      this.queue.push({ text: final, audioUrl: null, audio: null, generating: false })
      void this.generateNext()
    }
    if (!this.playing) void this.playNext()
  }

  private buffer = ''
  private flushed = false

  /** Generate TTS for the next ungenerated clip in the queue. */
  private async generateNext(): Promise<void> {
    // failed excluye el clip: sin esto, un clip cuyo synth falló re-entra
    // en la cola y se reintenta infinitamente
    const clip = this.queue.find((c) => !c.generating && !c.audioUrl && !c.failed)
    if (!clip || this.stopped) return
    clip.generating = true
    try {
      const result = await this.synth(clip.text)
      if (result.ok && result.audioBase64 && !this.stopped) {
        const binary = atob(result.audioBase64)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        const blob = new Blob([bytes.buffer], { type: 'audio/wav' })
        clip.audioUrl = URL.createObjectURL(blob)
        if (!this.playing) void this.playNext()
      } else if (!this.stopped) {
        // síntesis sin audio: marcar fallido explícitamente ANTES de avanzar
        clip.generating = false
        clip.failed = true
        if (!this.playing) void this.playNext()
      }
    } catch {
      clip.generating = false
      clip.failed = true
      if (!this.playing) void this.playNext()
    }
  }

  /** Play queued clips in order. Waits for each clip's audio to be ready. */
  private async playNext(): Promise<void> {
    if (this.playing || this.stopped) return
    // ORDEN ESTRICTO: reproducir siempre la PRIMERA oración pendiente (orden
    // de llegada). Si su audio aún se está sintetizando, esperar: nunca
    // saltar a una oración posterior aunque ya esté lista (review: podía
    // sonar 2→1 cuando la 2 terminaba de sintetizarse antes).
    const clip = this.queue.find((c) => !c.played && !c.failed)
    if (!clip) {
      // 'done' solo tras flush() y con todo reproducido/fallido: antes podía
      // dispararse con clips aún sin generar o con texto en el buffer
      if (this.flushed && !this.buffer
        && this.queue.every((c) => c.played || c.failed || (c.audio && c.played))) {
        this.onStateChange('done', '')
      }
      return
    }
    if (!clip.audioUrl) {
      // la cabeza de la cola sigue sintetizándose: generateNext relanzará
      // playNext cuando su audio esté listo
      return
    }
    this.playing = true
    this.onStateChange('speaking', clip.text)
    try {
      // FIFO vía AudioPlaybackQueue: el elemento queda registrado como activo
      // para que el barge-in pueda cortarlo en <100ms
      await new Promise<void>((resolve) => {
        const audio = this.playback.enqueueActive(clip.audioUrl!, Math.min(1, Math.max(0.1, this.volume)), resolve, clip.text)
        clip.audio = audio
        audio.play().catch(() => resolve())
      })
      URL.revokeObjectURL(clip.audioUrl!)
      clip.audio = null
      clip.played = true
    } catch {
      /* continue to next clip */
    }
    this.playing = false
    void this.playNext()
  }

  /** Stop everything: cancel pending generations, stop playback, clear queue. */
  stop() {
    this.stopped = true
    this.buffer = ''
    // abort FIFO: corta el clip activo al instante, limpia pendientes y
    // dispara onAbortInFlight (voiceStop) para la síntesis en vuelo
    this.playback.abortPlayback()
    for (const clip of this.queue) {
      const audio = clip.audio
      if (audio) {
        // pausar puede perder la carrera contra un play() aún materializándose:
        // desconectar handlers y vaciar src garantiza el corte del clip activo
        audio.onended = null
        audio.onerror = null
        try {
          audio.pause()
          audio.src = ''
        } catch {
          /* clip ya cerrado */
        }
      }
      if (clip.audioUrl) URL.revokeObjectURL(clip.audioUrl)
    }
    this.queue = []
    this.playing = false
    this.onStateChange('idle', '')
  }
}
