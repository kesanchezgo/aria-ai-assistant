import { DEFAULT_API_RUNTIME_CONFIG, normalizeApiRuntimeConfig, type ApiRuntimeConfig } from './ariaApi'

export interface AudioRuntimeOptions {
  silenceToCloseMs: number
  maxTurnSeconds: number
  speechDbThreshold: number
  minTurnDurationMs: number
  targetSource: 'SystemLoopback' | 'Microphone'
}

export interface TranscriptionRuntimeOptions {
  enabled: boolean
  engine: 'WhisperLocal' | 'OpenAiCompatible'
  whisperExecutablePath: string
  whisperModelPath: string
  whisperThreads: number
  baseUrl: string
  endpoint: string
  apiKey: string
  model: string
  language: string
  prompt: string
  timeoutSeconds: number
}

export const DEFAULT_AUDIO_RUNTIME_OPTIONS: AudioRuntimeOptions = {
  silenceToCloseMs: 900,
  maxTurnSeconds: 25,
  speechDbThreshold: -38,
  minTurnDurationMs: 600,
  targetSource: 'SystemLoopback',
}

export const DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS: TranscriptionRuntimeOptions = {
  enabled: true,
  engine: 'WhisperLocal',
  whisperExecutablePath: '',
  whisperModelPath: '',
  whisperThreads: 8,
  baseUrl: 'https://api.openai.com/v1/',
  endpoint: 'audio/transcriptions',
  apiKey: '',
  model: 'gpt-4o-mini-transcribe',
  language: 'es',
  prompt: 'Transcribe de forma clara y breve.',
  timeoutSeconds: 40,
}

interface RuntimeBridgePayload {
  api?: Partial<ApiRuntimeConfig>
  audio?: Partial<AudioRuntimeOptions>
  transcription?: Partial<TranscriptionRuntimeOptions>
  settingsPath?: string
}

interface AriaDesktopBridge {
  getRuntimeConfig: () => Promise<RuntimeBridgePayload>
  loadSessionBundle: (bundlePath?: string) => Promise<unknown | null>
  apiRequest: (payload: {
    route: string
    method: string
    headers?: Record<string, string>
    body?: string
  }) => Promise<{
    ok: boolean
    status: number
    body: string
    error?: string
  }>
  transcribeAudio: (waveBytes: Uint8Array) => Promise<{ text?: string; engine?: string } | null>
}

declare global {
  interface Window {
    ariaDesktop?: AriaDesktopBridge
  }
}

export interface RuntimeConfigResult {
  config: ApiRuntimeConfig
  audio: AudioRuntimeOptions
  transcription: TranscriptionRuntimeOptions
  settingsPath?: string
}

export const loadRuntimeConfig = async (): Promise<RuntimeConfigResult> => {
  const fromEnv: Partial<ApiRuntimeConfig> = {
    baseUrl: import.meta.env.VITE_API_BASE_URL,
    retryCount: parseNumber(import.meta.env.VITE_API_RETRY_COUNT),
    initialBackoffMs: parseNumber(import.meta.env.VITE_API_INITIAL_BACKOFF_MS),
    timeoutSeconds: parseNumber(import.meta.env.VITE_API_TIMEOUT_SECONDS),
  }

  if (!window.ariaDesktop) {
    return {
      config: normalizeApiRuntimeConfig({
        ...DEFAULT_API_RUNTIME_CONFIG,
        ...fromEnv,
      }),
      audio: DEFAULT_AUDIO_RUNTIME_OPTIONS,
      transcription: DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS,
    }
  }

  try {
    const payload = await window.ariaDesktop.getRuntimeConfig()
    return {
      config: normalizeApiRuntimeConfig({
        ...DEFAULT_API_RUNTIME_CONFIG,
        ...payload.api,
        ...fromEnv,
      }),
      audio: normalizeAudioRuntimeOptions(payload.audio),
      transcription: normalizeTranscriptionRuntimeOptions(payload.transcription),
      settingsPath: payload.settingsPath,
    }
  } catch {
    return {
      config: normalizeApiRuntimeConfig({
        ...DEFAULT_API_RUNTIME_CONFIG,
        ...fromEnv,
      }),
      audio: DEFAULT_AUDIO_RUNTIME_OPTIONS,
      transcription: DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS,
    }
  }
}

export const loadSessionBundle = async (bundlePath?: string) => {
  if (!window.ariaDesktop) {
    return null
  }

  try {
    return await window.ariaDesktop.loadSessionBundle(bundlePath)
  } catch {
    return null
  }
}

export const transcribeWaveBytes = async (waveBytes: Uint8Array) => {
  if (!window.ariaDesktop) {
    return ''
  }

  try {
    const result = await window.ariaDesktop.transcribeAudio(waveBytes)
    return result?.text?.trim() ?? ''
  } catch {
    return ''
  }
}

const normalizeAudioRuntimeOptions = (raw: Partial<AudioRuntimeOptions> | undefined): AudioRuntimeOptions => {
  return {
    silenceToCloseMs: Math.max(250, Number(raw?.silenceToCloseMs) || DEFAULT_AUDIO_RUNTIME_OPTIONS.silenceToCloseMs),
    maxTurnSeconds: Math.max(4, Number(raw?.maxTurnSeconds) || DEFAULT_AUDIO_RUNTIME_OPTIONS.maxTurnSeconds),
    speechDbThreshold: Number.isFinite(Number(raw?.speechDbThreshold))
      ? Number(raw?.speechDbThreshold)
      : DEFAULT_AUDIO_RUNTIME_OPTIONS.speechDbThreshold,
    minTurnDurationMs: Math.max(150, Number(raw?.minTurnDurationMs) || DEFAULT_AUDIO_RUNTIME_OPTIONS.minTurnDurationMs),
    targetSource: raw?.targetSource === 'Microphone' ? 'Microphone' : 'SystemLoopback',
  }
}

const normalizeTranscriptionRuntimeOptions = (
  raw: Partial<TranscriptionRuntimeOptions> | undefined,
): TranscriptionRuntimeOptions => {
  const selectedEngine = raw?.engine === 'OpenAiCompatible' ? 'OpenAiCompatible' : 'WhisperLocal'

  return {
    enabled: raw?.enabled ?? DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.enabled,
    engine: selectedEngine,
    whisperExecutablePath: raw?.whisperExecutablePath?.trim() || '',
    whisperModelPath: raw?.whisperModelPath?.trim() || '',
    whisperThreads: Math.max(1, Number(raw?.whisperThreads) || DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.whisperThreads),
    baseUrl: raw?.baseUrl?.trim() || DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.baseUrl,
    endpoint: raw?.endpoint?.trim() || DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.endpoint,
    apiKey: raw?.apiKey?.trim() || '',
    model: raw?.model?.trim() || DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.model,
    language: raw?.language?.trim() || DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.language,
    prompt: raw?.prompt?.trim() || DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.prompt,
    timeoutSeconds: Math.max(5, Number(raw?.timeoutSeconds) || DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.timeoutSeconds),
  }
}

const parseNumber = (value: string | undefined) => {
  if (!value) {
    return undefined
  }

  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

export {}
