/**
 * useAudioCapture — captura real de audio (SYS + MIC), análisis de amplitud
 * y grabadora de turnos por VAD. Desacoplado de MainWindow (paquete 2):
 * el hook posee el runtime de captura; lo que ocurre con el audio capturado
 * (pipeline STT → prompt) lo decide el llamador vía onTurnCaptured.
 */
import { useCallback, useEffect, useRef } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type { AudioRuntimeOptions } from '../../lib/runtimeBridge'

export interface ActiveCaptureRuntime {
  streams: MediaStream[]
  audioContext: AudioContext
  analyser: AnalyserNode
  /** Analyser conectado SOLO al mic: usado para barge-in (no confunde con SYS). */
  micAnalyser: AnalyserNode | null
  destination: MediaStreamAudioDestinationNode
  monitorTimer: number | null
  recorder: MediaRecorder | null
  chunks: Blob[]
  speaking: boolean
  lastSpeechAt: number
  turnStartedAt: number
}

export const dbToAmplitude = (dbThreshold: number) => Math.pow(10, dbThreshold / 20)

export const chooseRecorderMimeType = () => {
  if (typeof MediaRecorder === 'undefined') {
    return ''
  }

  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']
  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate)) {
      return candidate
    }
  }

  return ''
}

export const waitUntilAbort = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }

    signal.addEventListener('abort', () => resolve(), { once: true })
  })

export const mixToMono = (buffer: AudioBuffer) => {
  if (buffer.numberOfChannels === 1) {
    return buffer.getChannelData(0)
  }

  const channelData = Array.from({ length: buffer.numberOfChannels }, (_, index) =>
    buffer.getChannelData(index),
  )

  const mono = new Float32Array(buffer.length)
  for (let sample = 0; sample < buffer.length; sample += 1) {
    let acc = 0
    for (const channel of channelData) {
      acc += channel[sample]
    }

    mono[sample] = acc / channelData.length
  }

  return mono
}

export const resampleLinear = (source: Float32Array, sourceRate: number, targetRate: number) => {
  if (sourceRate === targetRate) {
    return source
  }

  const ratio = sourceRate / targetRate
  const outputLength = Math.max(1, Math.floor(source.length / ratio))
  const output = new Float32Array(outputLength)

  for (let index = 0; index < outputLength; index += 1) {
    const position = index * ratio
    const leftIndex = Math.floor(position)
    const rightIndex = Math.min(leftIndex + 1, source.length - 1)
    const weight = position - leftIndex
    output[index] = source[leftIndex] * (1 - weight) + source[rightIndex] * weight
  }

  return output
}

export const encodeWavePcm16 = (samples: Float32Array, sampleRate: number) => {
  const bytesPerSample = 2
  const dataLength = samples.length * bytesPerSample
  const buffer = new ArrayBuffer(44 + dataLength)
  const view = new DataView(buffer)

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i))
    }
  }

  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + dataLength, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * bytesPerSample, true)
  view.setUint16(32, bytesPerSample, true)
  view.setUint16(34, 16, true)
  writeAscii(36, 'data')
  view.setUint32(40, dataLength, true)

  let offset = 44
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]))
    const value = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff
    view.setInt16(offset, Math.round(value), true)
    offset += 2
  }

  return new Uint8Array(buffer)
}

export const decodeBlobToWaveBytes = async (blob: Blob, targetSampleRate = 16000) => {
  const arrayBuffer = await blob.arrayBuffer()
  const AudioContextCtor = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext

  if (!AudioContextCtor) {
    throw new Error('AudioContext no disponible en este runtime.')
  }

  const context = new AudioContextCtor()
  try {
    const decoded = await context.decodeAudioData(arrayBuffer.slice(0))
    const mono = mixToMono(decoded)
    const resampled = resampleLinear(mono, decoded.sampleRate, targetSampleRate)
    return encodeWavePcm16(resampled, targetSampleRate)
  } finally {
    await context.close()
  }
}

export interface UseAudioCaptureParams {
  micOn: boolean
  sysAudio: boolean
  setMicOn: Dispatch<SetStateAction<boolean>>
  setSysAudio: Dispatch<SetStateAction<boolean>>
  audioRuntime: AudioRuntimeOptions
  setApiStatusText: (text: string) => void
  setAudioAmplitude: (value: number) => void
  /** Llamado cuando el VAD cierra un turno de voz con audio utilizable. */
  onTurnCaptured: (turnBlob: Blob, signal: AbortSignal) => void
  /** ¿Está Kiva reproduciendo TTS en este instante? (barge-in) */
  isKivaSpeaking?: () => boolean
  /** Barge-in instantáneo: hablar mientras Kiva habla la calla en <100ms. */
  onVoiceBargeIn?: () => void
}

export function useAudioCapture(params: UseAudioCaptureParams) {
  const paramsRef = useRef(params)
  // sincronizar en effect (no durante render): los callbacks leen el ref
  // en tiempo de evento, así que un frame de desfase es irrelevante
  useEffect(() => {
    paramsRef.current = params
  })
  const captureRuntimeRef = useRef<ActiveCaptureRuntime | null>(null)

  const releaseCaptureRuntime = useCallback(async () => {
    const runtime = captureRuntimeRef.current
    if (!runtime) {
      return
    }

    captureRuntimeRef.current = null
    paramsRef.current.setAudioAmplitude(0)

    if (runtime.monitorTimer !== null) {
      window.clearInterval(runtime.monitorTimer)
      runtime.monitorTimer = null
    }

    if (runtime.recorder && runtime.recorder.state !== 'inactive') {
      try {
        runtime.recorder.stop()
      } catch {
        // no-op
      }
    }

    for (const stream of runtime.streams) {
      for (const track of stream.getTracks()) {
        track.stop()
      }
    }

    try {
      await runtime.audioContext.close()
    } catch {
      // no-op
    }
  }, [])

  const startRealAudioListening = useCallback(async (signal: AbortSignal): Promise<boolean> => {
    const { micOn, sysAudio, audioRuntime, setApiStatusText } = paramsRef.current

    if (!sysAudio && !micOn) {
      setApiStatusText('Activa Sistema o Mic para iniciar escucha real.')
      return false
    }

    const streams: MediaStream[] = []
    let systemCaptureFailed = false

    if (sysAudio) {
      try {
        await window.ariaDesktop?.armDisplayCapture?.()
        const systemStream = await navigator.mediaDevices.getDisplayMedia({
          audio: true,
          video: true,
        })

        if (systemStream.getAudioTracks().length === 0) {
          systemCaptureFailed = true
          for (const track of systemStream.getTracks()) {
            track.stop()
          }
          setApiStatusText(
            'La captura del sistema no trajo audio. Intentando respaldo por microfono...',
          )
        } else {
          streams.push(systemStream)
        }
      } catch {
        systemCaptureFailed = true
        setApiStatusText(
          'No se pudo capturar audio del sistema. Intentando respaldo por microfono...',
        )
      }
    }

    if (micOn || (systemCaptureFailed && !micOn)) {
      try {
        const micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
          video: false,
        })

        streams.push(micStream)

        if (systemCaptureFailed && !micOn) {
          paramsRef.current.setMicOn(true)
          paramsRef.current.setSysAudio(false)
          setApiStatusText('SYS no disponible. Se activo MIC como respaldo.')
        }
      } catch {
        if (systemCaptureFailed && !micOn) {
          setApiStatusText(
            'No se pudo capturar SYS ni MIC. Revisa permisos del sistema.',
          )
        } else {
          setApiStatusText(
            'No se pudo capturar microfono. Revisa permisos del dispositivo.',
          )
        }
      }
    }

    if (streams.length === 0) {
      return false
    }

    const AudioContextCtor =
      window.AudioContext ||
      (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext

    if (!AudioContextCtor) {
      // no dejar tracks vivos: el mic ya fue adquirido
      for (const stream of streams) {
        for (const track of stream.getTracks()) {
          track.stop()
        }
      }
      setApiStatusText('AudioContext no disponible para captura real.')
      return false
    }

    const audioContext = new AudioContextCtor()
    const analyser = audioContext.createAnalyser()
    analyser.fftSize = 2048
    analyser.smoothingTimeConstant = 0.72

    const destination = audioContext.createMediaStreamDestination()

    for (const stream of streams) {
      const source = audioContext.createMediaStreamSource(stream)
      const gain = audioContext.createGain()
      gain.gain.value = 1
      source.connect(gain)
      gain.connect(analyser)
      gain.connect(destination)
    }

    // analyser dedicado al MIC (barge-in): evita que el audio del sistema
    // dispare la interrupción. Solo se conecta al stream del mic.
    let micAnalyser: AnalyserNode | null = null
    // los streams están en orden [SYS?, MIC?]; el último siempre es MIC
    if (micOn && streams.length > 0) {
      const micStream = streams[streams.length - 1]
      micAnalyser = audioContext.createAnalyser()
      micAnalyser.fftSize = 2048
      micAnalyser.smoothingTimeConstant = 0.72
      const micSource = audioContext.createMediaStreamSource(micStream)
      micSource.connect(micAnalyser)
    }

    const runtime: ActiveCaptureRuntime = {
      streams,
      audioContext,
      analyser,
      micAnalyser,
      destination,
      monitorTimer: null,
      recorder: null,
      chunks: [],
      speaking: false,
      lastSpeechAt: 0,
      turnStartedAt: 0,
    }

    captureRuntimeRef.current = runtime

    const thresholdAmplitude = dbToAmplitude(audioRuntime.speechDbThreshold)
    const silenceToCloseMs = audioRuntime.silenceToCloseMs
    const minTurnDurationMs = audioRuntime.minTurnDurationMs
    const maxTurnDurationMs = audioRuntime.maxTurnSeconds * 1000
    const mimeType = chooseRecorderMimeType()
    const levelBuffer = new Float32Array(analyser.fftSize)
    const micLevelBuffer = micAnalyser ? new Float32Array(micAnalyser.fftSize) : null
    // barge-in por flanco: armado en silencio, disparo al cruzar el umbral
    let bargeInArmed = true

    const beginTurnCapture = () => {
      if (runtime.recorder && runtime.recorder.state !== 'inactive') {
        return
      }

      const recorder = new MediaRecorder(
        runtime.destination.stream,
        mimeType ? { mimeType } : undefined,
      )

      runtime.recorder = recorder
      runtime.chunks = []
      runtime.speaking = true
      runtime.turnStartedAt = performance.now()
      runtime.lastSpeechAt = runtime.turnStartedAt

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          runtime.chunks.push(event.data)
        }
      }

      recorder.onstop = () => {
        const turnDurationMs = performance.now() - runtime.turnStartedAt
        const turnBlob = new Blob(runtime.chunks, { type: recorder.mimeType || 'audio/webm' })

        runtime.recorder = null
        runtime.chunks = []
        runtime.speaking = false

        if (turnDurationMs < minTurnDurationMs || turnBlob.size < 1024) {
          return
        }
        // un turno capturado tras abortar no debe disparar el pipeline STT
        if (signal.aborted) {
          return
        }

        paramsRef.current.onTurnCaptured(turnBlob, signal)
      }

      recorder.start(220)
    }

    runtime.monitorTimer = window.setInterval(() => {
      if (signal.aborted) {
        return
      }

      runtime.analyser.getFloatTimeDomainData(levelBuffer)

      let energy = 0
      for (let index = 0; index < levelBuffer.length; index += 1) {
        const sample = levelBuffer[index]
        energy += sample * sample
      }

      const rms = Math.sqrt(energy / levelBuffer.length)
      paramsRef.current.setAudioAmplitude(Math.min(1, rms * 6))
      const now = performance.now()

      // máximo de duración del turno: se comprueba ANTES del flanco de voz
      // (con voz continua, el early-return anterior impedía cortar nunca)
      const turnElapsedTotal = now - runtime.turnStartedAt
      if (runtime.speaking && runtime.recorder && turnElapsedTotal >= maxTurnDurationMs) {
        try {
          runtime.recorder.stop()
        } catch {
          runtime.speaking = false
          runtime.recorder = null
        }
      }

      if (rms >= thresholdAmplitude) {
        // BARGE-IN instantáneo (<100ms): voz del usuario por encima del
        // umbral mientras Kiva habla → cortar TTS ya, sin esperar al state
        // barge-in SOLO con mic: el analizador mezcla MIC+SYS y sin este
        // filtro KIVA se interrumpe por su propio loopback
        // barge-in usa el analyser dedicado del MIC cuando está disponible:
        // la mezcla MIC+SYS puede confundir el audio de Kiva con voz del usuario
        let micVoiceDetected = false
        if (runtime.micAnalyser && micLevelBuffer) {
          runtime.micAnalyser.getFloatTimeDomainData(micLevelBuffer)
          let micEnergy = 0
          for (let i = 0; i < micLevelBuffer.length; i += 1) {
            micEnergy += micLevelBuffer[i] * micLevelBuffer[i]
          }
          micVoiceDetected = Math.sqrt(micEnergy / micLevelBuffer.length) >= thresholdAmplitude
        }
        if (paramsRef.current.micOn && micVoiceDetected && paramsRef.current.isKivaSpeaking?.() === true) {
          if (bargeInArmed) {
            bargeInArmed = false
            paramsRef.current.onVoiceBargeIn?.()
          }
        }
        if (!runtime.speaking) {
          beginTurnCapture()
        }

        runtime.lastSpeechAt = now
        return
      }

      bargeInArmed = true

      if (!runtime.speaking || !runtime.recorder) {
        return
      }

      const silenceElapsed = now - runtime.lastSpeechAt
      const turnElapsed = now - runtime.turnStartedAt

      if (turnElapsed >= maxTurnDurationMs || (silenceElapsed >= silenceToCloseMs && turnElapsed >= minTurnDurationMs)) {
        try {
          runtime.recorder.stop()
        } catch {
          runtime.speaking = false
          runtime.recorder = null
        }
      }
    }, 90)

    setApiStatusText(
      `Escuchando audio real (${sysAudio ? 'SYS' : ''}${sysAudio && micOn ? '+' : ''}${micOn ? 'MIC' : ''})`,
    )

    await waitUntilAbort(signal)
    return true
  }, [releaseCaptureRuntime])

  return { startRealAudioListening, releaseCaptureRuntime, captureRuntimeRef }
}
