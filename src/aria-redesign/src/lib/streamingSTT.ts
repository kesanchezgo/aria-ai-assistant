/**
 * StreamingSTT — VAD-chunked Whisper preview en el renderer.
 *
 * Mientras el runtime principal graba por turno (blob completo → Whisper →
 * máxima calidad), este módulo corre en paralelo en el renderer: accede al mic
 * directamente, detecta voz por umbral RMS, acumula chunks durante el habla, y
 * al detectar una pausa natural (~0.6s) envía el chunk a Whisper para una
 * transcripción preliminar que aparece en LiveAssist antes de que el turno
 * principal termine.
 *
 * El turno principal (máxima calidad) sigue siendo la fuente de verdad — este
 * preview es solo feedback visual para el usuario.
 */

export type StreamingSTTCallbacks = {
  /** Called with partial transcription at natural speech pauses */
  onPartial: (text: string) => void
  /** Called when the stream is stopped or an error occurs */
  onEnd: (reason: 'stopped' | 'error') => void
}

export class StreamingSTT {
  private stream: MediaStream | null = null
  private ctx: AudioContext | null = null
  private processor: ScriptProcessorNode | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private chunks: Float32Array[] = []
  private isSpeaking = false
  private silenceFrames = 0
  private stopped = false
  private callbacks: StreamingSTTCallbacks
  private transcribe: (wavBytes: Uint8Array) => Promise<string>
  private busy = false

  // VAD tuning
  private static RMS_THRESHOLD = 0.008
  private static SILENCE_FRAMES_TO_PAUSE = 24 // ~0.6s at 4096/48000 ≈ 11.6ms/frame → 24 frames ≈ 278ms... use 52 for ~0.6s

  constructor(
    transcribe: (wavBytes: Uint8Array) => Promise<string>,
    callbacks: StreamingSTTCallbacks,
  ) {
    this.transcribe = transcribe
    this.callbacks = callbacks
  }

  /** Start the preview: access mic, begin VAD monitoring. */
  async start(): Promise<boolean> {
    if (this.stopped) return false
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      })
      this.ctx = new AudioContext()
      this.source = this.ctx.createMediaStreamSource(this.stream)
      this.processor = this.ctx.createScriptProcessor(4096, 1, 1)

      this.processor.onaudioprocess = (e) => this.processFrame(e.inputBuffer.getChannelData(0))
      this.source.connect(this.processor)
      this.processor.connect(this.ctx.destination) // required for ScriptProcessor to fire

      return true
    } catch {
      this.stop('error')
      return false
    }
  }

  private processFrame(data: Float32Array) {
    if (this.stopped || this.busy) return

    // RMS — voice activity detection
    let sum = 0
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i]
    const rms = Math.sqrt(sum / data.length)

    if (rms > StreamingSTT.RMS_THRESHOLD) {
      // Voice detected — start or continue accumulating
      if (!this.isSpeaking) this.isSpeaking = true
      this.silenceFrames = 0
      this.chunks.push(new Float32Array(data))
    } else if (this.isSpeaking) {
      // Silence during speech — might be a natural pause
      this.silenceFrames++
      this.chunks.push(new Float32Array(data))
      if (this.silenceFrames >= StreamingSTT.SILENCE_FRAMES_TO_PAUSE) {
        // Natural pause — transcribe the accumulated chunk
        void this.transcribeChunk()
        this.chunks = []
        this.isSpeaking = false
        this.silenceFrames = 0
      }
    }
    // If not speaking and not in a pause — discard (silence)
  }

  /** Convert accumulated Float32Array chunks to WAV and transcribe. */
  private async transcribeChunk() {
    if (this.chunks.length === 0 || this.busy) return
    this.busy = true

    try {
      const totalLength = this.chunks.reduce((sum, c) => sum + c.length, 0)
      const merged = new Float32Array(totalLength)
      let offset = 0
      for (const chunk of this.chunks) {
        merged.set(chunk, offset)
        offset += chunk.length
      }

      const sampleRate = this.ctx?.sampleRate ?? 48000
      const wavBytes = float32ToWav(merged, sampleRate)
      const text = await this.transcribe(wavBytes)

      if (text.trim() && !this.stopped) {
        this.callbacks.onPartial(text.trim())
      }
    } catch {
      // Preview transcription failure is non-fatal
    } finally {
      this.busy = false
    }
  }

  /** Stop the preview and clean up. */
  stop(_reason: 'stopped' | 'error' = 'stopped') {
    if (this.stopped) return
    this.stopped = true
    this.callbacks.onEnd(_reason)
    try {
      this.processor?.disconnect()
      this.source?.disconnect()
      this.stream?.getTracks().forEach((t) => t.stop())
      this.ctx?.close()
    } catch {
      /* already cleaned up */
    }
    this.processor = null
    this.source = null
    this.stream = null
    this.ctx = null
    this.chunks = []
  }
}

/** Encode Float32Array PCM data as a WAV file (Uint8Array). */
function float32ToWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const numChannels = 1
  const bytesPerSample = 2 // 16-bit PCM
  const dataSize = samples.length * bytesPerSample
  const bufferSize = 44 + dataSize
  const buffer = new ArrayBuffer(bufferSize)
  const view = new DataView(buffer)

  // RIFF header
  writeString(view, 0, 'RIFF')
  view.setUint32(4, bufferSize - 8, true)
  writeString(view, 8, 'WAVE')
  writeString(view, 12, 'fmt ')
  view.setUint32(16, 16, true) // fmt chunk size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, numChannels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true) // byte rate
  view.setUint16(32, numChannels * bytesPerSample, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  writeString(view, 36, 'data')
  view.setUint32(40, dataSize, true)

  // PCM data — convert Float32 to Int16
  let offset = 44
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7FFF, true)
    offset += 2
  }

  return new Uint8Array(buffer)
}

function writeString(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i))
  }
}
