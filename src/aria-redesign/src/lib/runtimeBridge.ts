import { DEFAULT_VOICE_ENGINE, DEFAULT_TRANSCRIPTION_ENGINE, isKnownVoiceEngine } from '../shared/voiceDefaults'
import { DEFAULT_API_RUNTIME_CONFIG, normalizeApiRuntimeConfig, type ApiRuntimeConfig } from './ariaApi'

export type ChatProvider = 'BridgeSession' | 'OpenAiCompatible'

export interface ChatRuntimeOptions {
  provider: ChatProvider
  baseUrl: string
  endpoint: string
  model: string
  timeoutSeconds: number
  hasApiKey: boolean
}

export const DEFAULT_CHAT_RUNTIME_OPTIONS: ChatRuntimeOptions = {
  provider: 'BridgeSession',
  baseUrl: 'https://opencode.ai/zen/v1/',
  endpoint: 'responses',
  model: 'deepseek-v4-flash-free',
  timeoutSeconds: 60,
  hasApiKey: false,
}

export interface AudioRuntimeOptions {
  silenceToCloseMs: number
  maxTurnSeconds: number
  speechDbThreshold: number
  minTurnDurationMs: number
  targetSource: 'SystemLoopback' | 'Microphone'
}

export interface OverlayRuntimeOptions {
  opacity: number
  messageFontSize: number
  maxMessages: number
  enableAnimations: boolean
  enableRoleColors: boolean
  showWaitingIndicator: boolean
  dockSide: 'Right' | 'Left'
}

export interface TranscriptionRuntimeOptions {
  enabled: boolean
  engine: TranscriptionEngine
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
  hasApiKey?: boolean
}

export interface SessionHealthRuntimeOptions {
  warnBeforeSeconds: number
  checkIntervalSeconds: number
  minHealthySecondsLeft: number
  autoRecover: boolean
}

export type VoiceEngine = 'F5' | 'Chatterbox' | 'Kokoro' | 'System'
export type VoiceQuality = 'fast' | 'balanced' | 'best'

export type VoiceDevice = 'auto' | 'cpu' | 'cuda'

export interface VoiceRuntimeOptions {
  enabled: boolean
  engine: VoiceEngine
  device: VoiceDevice
  serviceBaseUrl: string
  refAudio: string
  refText: string
  style: string
  speed: number
  nfeStep: number
  quality: VoiceQuality
  exaggeration: number
  watermark: boolean
  timeoutSeconds: number
  volume: number
}

export interface VoiceProbeResult {
  ok: boolean
  engine?: string
  device?: string
  recommend?: { device?: string; torch_build?: string; free_mib?: number | null; reasons?: string[] }
  statusCode?: number
  latencyMs?: number
  error?: string
}

export interface VoiceSynthesizeResult {
  ok: boolean
  audioBase64?: string
  engine?: string
  ref?: string
  style?: string
  watermark?: string
  latencyMs?: number
  error?: string
}

/* ── Provisioning on-demand de engines de voz (venv + pip en el main) ──── */

export type VoiceProvisioningEngine = 'F5' | 'Chatterbox' | 'Kokoro' | 'System'

export type VoiceEngineInstallStatus =
  | 'ready'
  | 'missing-venv'
  | 'missing-package'
  | 'installing'
  | 'python-missing'

export interface VoiceEngineEnvStatus {
  engine: VoiceProvisioningEngine
  status: VoiceEngineInstallStatus
  /** Paquete pip que provee el engine (ej. 'f5-tts'). */
  package?: string
  /** Informativo: hay cache de pesos HF en ~/.cache/huggingface/hub. */
  modelCached?: boolean
  detail?: string
}

export interface VoiceInstallProgressEvent {
  engine: VoiceProvisioningEngine
  line: string
  done: boolean
  ok?: boolean
}

export interface VoiceInstallResult {
  ok: boolean
  error?: string
}

export const DEFAULT_AUDIO_RUNTIME_OPTIONS: AudioRuntimeOptions = {
  silenceToCloseMs: 900,
  maxTurnSeconds: 25,
  speechDbThreshold: -38,
  minTurnDurationMs: 600,
  targetSource: 'SystemLoopback',
}

/**
 * BridgeSession: transcribe con la sesion capturada de ChatGPT
 * (POST /voice/chat). No requiere API key y es el mas rapido.
 * WhisperLocal: proceso local, sin red, mas lento.
 * OpenAiCompatible: proveedor externo con API key propia.
 */
export type TranscriptionEngine =
  | 'BridgeSession'
  | 'WhisperLocal'
  | 'OpenAiCompatible'

export const DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS: TranscriptionRuntimeOptions = {
  enabled: true,
  engine: DEFAULT_TRANSCRIPTION_ENGINE,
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

export const DEFAULT_OVERLAY_RUNTIME_OPTIONS: OverlayRuntimeOptions = {
  opacity: 0.9,
  messageFontSize: 17,
  maxMessages: 12,
  enableAnimations: true,
  enableRoleColors: true,
  showWaitingIndicator: true,
  dockSide: 'Right',
}

export const DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS: SessionHealthRuntimeOptions = {
  warnBeforeSeconds: 900,
  checkIntervalSeconds: 45,
  minHealthySecondsLeft: 120,
  autoRecover: true,
}

export const DEFAULT_VOICE_RUNTIME_OPTIONS: VoiceRuntimeOptions = {
  enabled: false,
  engine: DEFAULT_VOICE_ENGINE,
  device: 'auto',
  serviceBaseUrl: 'http://127.0.0.1:8020',
  refAudio: 'voz_kiva/ref/ref_neutral.WAV',
  refText: '',
  style: 'auto',
  speed: 1.0,
  nfeStep: 24,
  quality: 'balanced',
  exaggeration: 0.5,
  watermark: true,
  timeoutSeconds: 300,
  volume: 1.0,
}

export interface ChatRuntimeUpdatePayload extends Partial<Omit<ChatRuntimeOptions, 'hasApiKey'>> {
  apiKey?: string
  apiKeyAction?: 'keep' | 'replace' | 'delete'
}

export interface MemoryFact {
  category: string
  keyName: string
  factValue: string
  confidence: number
}

export interface MemoryScoredItem {
  id: string
  status?: 'active' | 'superseded' | 'deprecated'
  timestamp: string
  scope: string
  category: string
  summary: string
  rationale?: string | null
  score: number
}

export interface MemoryContextPayload {
  kernel: string
  facts: MemoryFact[]
  memories: MemoryScoredItem[]
  task?: Array<{ scope: string; projectId: string | null; keyName: string; valueJson: string; updatedAt: string; operatorId: string }>
  voice?: string
  styleConstraints?: string
  register?: string
  interlocutor?: { name: string; relationType: string; trustScore: number; interactionPolicy: string } | null
  aspirations?: Array<{ category: string; statement: string; status: string }>
}

export interface IdentityContextPayload {
  kernel: string
  facts: MemoryFact[]
  commitments: Array<{ id: string; timestamp: string; summary: string }>
}

export interface MemoryIpcResult<T> {
  ok: boolean
  data?: T
  error?: string
}

export interface MemoryFactoryResetReport {
  userVersion: number
  before: Record<string, number>
  after: Record<string, number>
}

export interface RuntimeConfigUpdatePayload {
  diagnostics?: { outputDirectory?: string }
  api?: Partial<ApiRuntimeConfig>
  chat?: ChatRuntimeUpdatePayload
  audio?: Partial<AudioRuntimeOptions>
  transcription?: Partial<TranscriptionRuntimeOptions>
  overlay?: Partial<OverlayRuntimeOptions>
  sessionHealth?: Partial<SessionHealthRuntimeOptions>
  memory?: {
    enabled?: boolean
    freezeOwnerStylometry?: boolean
    activeOperator?: string
  }
  voice?: Partial<VoiceRuntimeOptions>
}

export interface RuntimeConfigSaveResult {
  ok: boolean
  settingsPath?: string | null
  error?: string
}

export interface RuntimeApiProbeResult {
  ok: boolean
  statusCode?: number
  activeSessions?: number
  error?: string
}

export interface RuntimeTranscriptionProbeResult {
  ok: boolean
  engine?: string
  error?: string
}

export interface WindowViewModeResult {
  ok: boolean
  mode: 'panel' | 'overlay'
  error?: string
}

export interface OverlayMousePassthroughResult {
  ok: boolean
  enabled: boolean
  error?: string
}

interface RuntimeBridgePayload {
  api?: Partial<ApiRuntimeConfig>
  chat?: Partial<ChatRuntimeOptions>
  audio?: Partial<AudioRuntimeOptions>
  transcription?: Partial<TranscriptionRuntimeOptions>
  overlay?: Partial<OverlayRuntimeOptions>
  sessionHealth?: Partial<SessionHealthRuntimeOptions>
  memory?: {
    enabled?: boolean
    freeze_owner_stylometry?: boolean
    active_operator?: string
  }
  voice?: Partial<VoiceRuntimeOptions>
  settingsPath?: string
}

interface AriaDesktopBridge {
  getRuntimeConfig: () => Promise<RuntimeBridgePayload>
  voiceProbe?: () => Promise<VoiceProbeResult>
  selectWhisperFile?: (kind: 'executable' | 'model') => Promise<{ ok: boolean; path?: string; error?: string }>
  voiceStop?: () => Promise<{ ok: boolean; cancelled: boolean }>
  setOperator?: (operator: string) => Promise<{ ok: boolean; operator?: string; error?: string; needsOwnerAuth?: boolean; setup?: boolean; needsOwnerSetup?: boolean }>
  ownerAuthStatus?: () => Promise<{ ok: boolean; configured?: boolean; error?: string }>
  ownerVerify?: (payload: { pin: string; setup?: boolean }) => Promise<{ ok: boolean; operator?: string; error?: string; needsSetup?: boolean }>
  ownerSetPin?: (payload: { currentPin?: string; newPin: string }) => Promise<{ ok: boolean; error?: string }>
  /** Evento de main tras una transición de operador CONFIRMADA: consola y
   *  HUD sincronizan con la autoridad de sesión, nunca antes. */
  onOperatorChanged?: (listener: (ev: { operator: string }) => void) => () => void
  voiceSynthesize?: (payload: {
    text?: string
    engine?: string
    style?: string
    allowWhenDisabled?: boolean
  }) => Promise<VoiceSynthesizeResult>
  voiceEnvStatus?: () => Promise<VoiceEngineEnvStatus[]>
  voiceEnvInstall?: (
    engine: VoiceProvisioningEngine,
  ) => Promise<VoiceInstallResult>
  onVoiceInstallProgress?: (
    listener: (payload: VoiceInstallProgressEvent) => void,
  ) => () => void
  setWindowViewMode?: (
    mode: 'panel' | 'overlay',
  ) => Promise<WindowViewModeResult>
  setOverlayMousePassthrough?: (
    enabled: boolean,
  ) => Promise<OverlayMousePassthroughResult>
  openProactiveCenter?: () => Promise<{ ok: boolean; error?: string }>
  armDisplayCapture?: () => Promise<{ ok: boolean; ttlMs?: number }>
  visionCapture?: () => Promise<{ ok: boolean; imageBase64?: string; error?: string }>
  onPlannerReminder?: (listener: (ev: { text: string; seed: string; dueIn: number }) => void) => () => void
  chatResponseStream?: (payload: { input: unknown[]; instructions?: string; requestId: string }) => Promise<{ ok: boolean }>
  chatStreamAbort?: (requestId: string) => Promise<void>
    onChatStreamEvent?: (listener: (ev: { requestId: string; type: 'chunk' | 'done' | 'phase'; chunk?: string; error?: string; phase?: { phase: string; ms: number; round: number; tool?: string; at: string } }) => void) => () => void
  onOpenProactiveRequest?: (listener: () => void) => () => void
  loadSessionBundle: (bundlePath?: string) => Promise<unknown | null>
  toolAuditRecent?: () => Promise<{
    ok: boolean
    data?: Array<{ tool: string; argsJson: string; result: string; ok: boolean; timestamp: string }>
    error?: string
  }>
  transcribeAudioWithBridge?: (
    waveBytes: Uint8Array,
    sessionId: string,
  ) => Promise<{ text?: string; reply?: string; error?: string }>
  listChatModels?: (payload?: ChatRuntimeUpdatePayload) => Promise<{ ok: boolean; models: Array<{ id: string; free: boolean; metadata?: unknown }>; error?: string }>
  probeChat?: (payload?: ChatRuntimeUpdatePayload) => Promise<{ ok: boolean; provider?: string; statusCode?: number; error?: string }>
  sendChatResponse?: (payload: { input: unknown[]; instructions?: string }) => Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }>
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
  saveRuntimeConfig?: (
    payload: RuntimeConfigUpdatePayload,
  ) => Promise<RuntimeConfigSaveResult>
  probeApi?: (
    payload?: { api?: Partial<ApiRuntimeConfig> },
  ) => Promise<RuntimeApiProbeResult>
  probeTranscription?: (
    payload?: { transcription?: Partial<TranscriptionRuntimeOptions> },
  ) => Promise<RuntimeTranscriptionProbeResult>
  memoryStatus?: () => Promise<MemoryIpcResult<{ dbPath: string; modelId: string; dimensions: number; onnx: boolean; episodicActive: number; profileFacts: number; forensicArtifacts: number; taskEntries: number; taskByMode: Record<string, number> }>>
  memoryFactoryReset?: (payload: { confirmed?: boolean }) => Promise<MemoryIpcResult<MemoryFactoryResetReport>>
  memoryContext?: (payload: { query?: string; limit?: number; taskScope?: string; projectId?: string | null; interlocutorName?: string | null }) => Promise<MemoryIpcResult<MemoryContextPayload>>
  memorySearch?: (payload: { query?: string; limit?: number; interlocutorName?: string | null }) => Promise<MemoryIpcResult<MemoryScoredItem[]>>
  memoryLog?: (payload: Record<string, unknown>) => Promise<MemoryIpcResult<{ id: string }>>
  memoryPreference?: (payload: Record<string, unknown>) => Promise<MemoryIpcResult<{ id: string; keyName: string }>>
  memoryConsolidate?: (payload: { prompt?: string; reply?: string }) => Promise<MemoryIpcResult<{ logged: boolean }>>
  memoryIdentity?: () => Promise<MemoryIpcResult<IdentityContextPayload>>
  memoryList?: (payload: {
    kind?: 'episodic' | 'profile' | 'aspirations'
    query?: string
    limit?: number
  }) => Promise<MemoryIpcResult<Array<Record<string, unknown>>>>
  memoryInvalidate?: (payload: { id?: string }) => Promise<MemoryIpcResult<{ invalidated: boolean }>>
  memoryTaskSet?: (payload: Record<string, unknown>) => Promise<MemoryIpcResult<{ scope: string; keyName: string }>>
  memoryTaskGet?: (payload: { scope?: string; projectId?: string | null; keyName?: string; operatorId?: string }) => Promise<MemoryIpcResult<Array<Record<string, unknown>>>>
  memoryTaskClear?: (payload: { scope?: string; projectId?: string | null; operatorId?: string }) => Promise<MemoryIpcResult<{ deleted: number; operatorId: string }>>
  memoryStyloObserve?: (payload: { text?: string }) => Promise<MemoryIpcResult<{ ok: boolean }>>
  memoryInterlocutor?: (payload: Record<string, unknown>) => Promise<MemoryIpcResult<Record<string, unknown>>>
  memoryInterlocutorGet?: (payload: { name?: string }) => Promise<MemoryIpcResult<Record<string, unknown> | null>>
  memoryAspirationAdd?: (payload: Record<string, unknown>) => Promise<MemoryIpcResult<Record<string, unknown>>>
  memoryDeletePreference?: (payload: { keyName?: string }) => Promise<MemoryIpcResult<{ deleted: boolean }>>
  memoryForensicLog?: (payload: Record<string, unknown>) => Promise<MemoryIpcResult<{ id: string; sha256: string; compressed: boolean; bytes: number }>>
  memoryForensicSearch?: (payload: Record<string, unknown>) => Promise<MemoryIpcResult<{ results: unknown[] }>>
  memoryErase?: (payload: { id?: string; reason?: string }) => Promise<MemoryIpcResult<{ erased: boolean }>>
  memoryForensicPurge?: (payload: { id?: string; reason?: string }) => Promise<MemoryIpcResult<{ purged: boolean }>>
}

declare global {
  interface Window {
    ariaDesktop?: AriaDesktopBridge
  }
}

export interface MemoryRuntimeOptions {
  enabled: boolean
  freeze_owner_stylometry: boolean
  active_operator: string
}

export const DEFAULT_MEMORY_RUNTIME_OPTIONS: MemoryRuntimeOptions = {
  enabled: true,
  freeze_owner_stylometry: false,
  active_operator: 'owner',
}

export interface RuntimeConfigResult {
  config: ApiRuntimeConfig
  chat: ChatRuntimeOptions
  audio: AudioRuntimeOptions
  transcription: TranscriptionRuntimeOptions
  overlay: OverlayRuntimeOptions
  sessionHealth: SessionHealthRuntimeOptions
  memory: MemoryRuntimeOptions
  voice: VoiceRuntimeOptions
  diagnostics?: { outputDirectory?: string }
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
      chat: DEFAULT_CHAT_RUNTIME_OPTIONS,
      audio: DEFAULT_AUDIO_RUNTIME_OPTIONS,
      transcription: DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS,
      overlay: DEFAULT_OVERLAY_RUNTIME_OPTIONS,
      sessionHealth: DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS,
      memory: DEFAULT_MEMORY_RUNTIME_OPTIONS,
      voice: DEFAULT_VOICE_RUNTIME_OPTIONS,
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
      chat: normalizeChatRuntimeOptions(payload.chat),
      audio: normalizeAudioRuntimeOptions(payload.audio),
      transcription: normalizeTranscriptionRuntimeOptions(payload.transcription),
      overlay: normalizeOverlayRuntimeOptions(payload.overlay),
      sessionHealth: normalizeSessionHealthRuntimeOptions(payload.sessionHealth),
      memory: {
        enabled: payload.memory?.enabled !== false,
        freeze_owner_stylometry: payload.memory?.freeze_owner_stylometry === true,
        active_operator: payload.memory?.active_operator?.trim() || 'owner',
      },
      voice: normalizeVoiceRuntimeOptions(payload.voice),
      settingsPath: payload.settingsPath,
    }
  } catch {
    return {
      config: normalizeApiRuntimeConfig({
        ...DEFAULT_API_RUNTIME_CONFIG,
        ...fromEnv,
      }),
      chat: DEFAULT_CHAT_RUNTIME_OPTIONS,
      audio: DEFAULT_AUDIO_RUNTIME_OPTIONS,
      transcription: DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS,
      overlay: DEFAULT_OVERLAY_RUNTIME_OPTIONS,
      sessionHealth: DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS,
      memory: DEFAULT_MEMORY_RUNTIME_OPTIONS,
      voice: DEFAULT_VOICE_RUNTIME_OPTIONS,
    }
  }
}

const normalizeVoiceRuntimeOptions = (value?: Partial<VoiceRuntimeOptions>): VoiceRuntimeOptions => ({
  enabled: value?.enabled === true,
  engine: isKnownVoiceEngine(value?.engine) ? value.engine : DEFAULT_VOICE_ENGINE,
  device: value?.device === 'cpu' ? 'cpu' : value?.device === 'cuda' ? 'cuda' : 'auto',
  serviceBaseUrl: value?.serviceBaseUrl?.trim().replace(/\/$/, '') || DEFAULT_VOICE_RUNTIME_OPTIONS.serviceBaseUrl,
  refAudio: value?.refAudio?.trim() || DEFAULT_VOICE_RUNTIME_OPTIONS.refAudio,
  refText: value?.refText ?? '',
  // 'auto' = el servidor detecta el estilo por contenido emocional del texto.
  // La UI conserva el override manual, pero el default ya no exige elegir.
  style: value?.style?.trim() || 'auto',
  speed: Math.min(1.5, Math.max(0.5, Number(value?.speed) || 1.0)),
  nfeStep: Math.min(64, Math.max(4, Math.trunc(Number(value?.nfeStep) || 24))),
  quality: value?.quality === 'fast' ? 'fast' : value?.quality === 'best' ? 'best' : 'balanced',
  exaggeration: Math.min(1, Math.max(0, Number.isFinite(Number(value?.exaggeration)) ? Number(value?.exaggeration) : 0.5)),
  watermark: value?.watermark !== false,
  timeoutSeconds: Math.max(10, Number(value?.timeoutSeconds) || 300),
  volume: Math.min(2, Math.max(0.1, Number(value?.volume) || 1.0)),
})

export const probeVoiceService = async (): Promise<VoiceProbeResult> =>
  window.ariaDesktop?.voiceProbe?.() ?? { ok: false, error: 'Disponible solo en desktop.' }

export const synthesizeVoiceReply = async (payload: {
  text: string
  engine?: string
  style?: string
  allowWhenDisabled?: boolean
}): Promise<VoiceSynthesizeResult> => {
  if (currentVoiceEngine === 'System') {
    systemSpeak(payload.text, 1.0)
    return { ok: true }
  }
  if (currentVoiceEngine === 'Kokoro') {
    // Unificado: usar IPC (main procesa la síntesis, evita CORS en producción).
    return window.ariaDesktop?.voiceSynthesize?.({ text: payload.text, engine: 'Kokoro' })
      ?? { ok: false, error: 'Voice synthesis disponible solo en desktop.' }
  }
  return window.ariaDesktop?.voiceSynthesize?.(payload) ?? {
    ok: false,
    error: 'Disponible solo en desktop.',
  }
}

const normalizeChatRuntimeOptions = (value?: Partial<ChatRuntimeOptions>): ChatRuntimeOptions => ({
  provider: value?.provider === 'OpenAiCompatible' ? 'OpenAiCompatible' : 'BridgeSession',
  baseUrl: value?.baseUrl?.trim() || DEFAULT_CHAT_RUNTIME_OPTIONS.baseUrl,
  endpoint: value?.endpoint?.trim() || DEFAULT_CHAT_RUNTIME_OPTIONS.endpoint,
  model: value?.model?.trim() || DEFAULT_CHAT_RUNTIME_OPTIONS.model,
  timeoutSeconds: Math.max(5, Number(value?.timeoutSeconds) || DEFAULT_CHAT_RUNTIME_OPTIONS.timeoutSeconds),
  hasApiKey: Boolean(value?.hasApiKey),
})

export const listChatModels = async (chat?: ChatRuntimeUpdatePayload) =>
  window.ariaDesktop?.listChatModels?.(chat) ?? { ok: false, models: [], error: 'Disponible solo en desktop.' }

export const probeRuntimeChat = async (chat?: ChatRuntimeUpdatePayload) =>
  window.ariaDesktop?.probeChat?.(chat) ?? { ok: false, error: 'Disponible solo en desktop.' }

export const sendOpenAiChatResponse = async (input: unknown[], instructions?: string) => {
  if (!window.ariaDesktop?.sendChatResponse) {
    throw new Error('Responses API está disponible solo en desktop.')
  }
  const result = await window.ariaDesktop.sendChatResponse({ input, instructions })
  if (!result.ok || !result.data) {
    throw new Error(result.error || 'Responses API no devolvió una respuesta válida.')
  }
  return result.data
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

/**
 * Transcribe usando el puente GPT (POST /sessions/{id}/voice/chat).
 * Usa la sesion capturada, no API key: es el camino rapido (~1-2s).
 * Devuelve null si el bridge no esta disponible para que el caller
 * pueda caer a Whisper/OpenAI-compatible.
 */
export const transcribeWaveBytesWithBridge = async (
  waveBytes: Uint8Array,
  sessionId: string,
): Promise<{ text: string; reply: string } | null> => {
  if (!window.ariaDesktop?.transcribeAudioWithBridge) {
    return null
  }

  if (!sessionId) {
    return null
  }

  try {
    const result = await window.ariaDesktop.transcribeAudioWithBridge(waveBytes, sessionId)
    const text = result?.text?.trim() ?? ''
    return text ? { text, reply: result?.reply?.trim() ?? '' } : null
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

export const saveRuntimeConfig = async (
  payload: RuntimeConfigUpdatePayload,
): Promise<RuntimeConfigSaveResult> => {
  if (!window.ariaDesktop?.saveRuntimeConfig) {
    return {
      ok: false,
      error: 'Guardar configuracion requiere runtime desktop.',
    }
  }

  try {
    return await window.ariaDesktop.saveRuntimeConfig(payload)
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

export const probeRuntimeApi = async (
  api?: Partial<ApiRuntimeConfig>,
): Promise<RuntimeApiProbeResult> => {
  if (window.ariaDesktop?.probeApi) {
    try {
      return await window.ariaDesktop.probeApi({ api })
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  const runtimeConfig = normalizeApiRuntimeConfig({
    ...DEFAULT_API_RUNTIME_CONFIG,
    ...api,
  })

  const healthResult = await fetchJsonWithTimeout(
    new URL('health', runtimeConfig.baseUrl).toString(),
    runtimeConfig.timeoutSeconds,
  )

  if (!healthResult.ok) {
    return {
      ok: false,
      statusCode: healthResult.statusCode,
      error: healthResult.error,
    }
  }

  const sessionsResult = await fetchJsonWithTimeout(
    new URL('sessions', runtimeConfig.baseUrl).toString(),
    runtimeConfig.timeoutSeconds,
  )

  let activeSessions = 0
  if (sessionsResult.ok && sessionsResult.payload && typeof sessionsResult.payload === 'object') {
    const payload = sessionsResult.payload as Record<string, unknown>
    const sessionsValue = payload.sessions
    if (Array.isArray(sessionsValue)) {
      activeSessions = sessionsValue.length
    } else {
      const count = Number(payload.count)
      activeSessions = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0
    }
  }

  return {
    ok: true,
    statusCode: healthResult.statusCode,
    activeSessions,
  }
}

export const probeRuntimeTranscription = async (
  transcription?: Partial<TranscriptionRuntimeOptions>,
): Promise<RuntimeTranscriptionProbeResult> => {
  if (!window.ariaDesktop?.probeTranscription) {
    return {
      ok: false,
      error: 'Prueba STT disponible solo en runtime desktop.',
    }
  }

  try {
    return await window.ariaDesktop.probeTranscription({ transcription })
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

export const setDesktopWindowViewMode = async (mode: 'panel' | 'overlay') => {
  if (!window.ariaDesktop?.setWindowViewMode) {
    return false
  }

  try {
    const result = await window.ariaDesktop.setWindowViewMode(mode)
    return Boolean(result?.ok)
  } catch {
    return false
  }
}

export const setDesktopOverlayMousePassthrough = async (enabled: boolean) => {
  if (!window.ariaDesktop?.setOverlayMousePassthrough) {
    return false
  }

  try {
    const result = await window.ariaDesktop.setOverlayMousePassthrough(enabled)
    return Boolean(result?.ok)
  } catch {
    return false
  }
}

export const clearTaskContext = async (payload: {
  scope?: string
  projectId?: string | null
  operatorId?: string
} = {}) => {
  if (!window.ariaDesktop?.memoryTaskClear) {
    return { ok: false, error: 'L1 requiere runtime desktop.' } as const
  }

  try {
    return await window.ariaDesktop.memoryTaskClear(payload)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) } as const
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
  const selectedEngine: TranscriptionEngine =
    raw?.engine === 'OpenAiCompatible'
      ? 'OpenAiCompatible'
      : raw?.engine === 'WhisperLocal'
        ? 'WhisperLocal'
        : 'BridgeSession'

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

const normalizeOverlayRuntimeOptions = (
  raw: Partial<OverlayRuntimeOptions> | undefined,
): OverlayRuntimeOptions => {
  return {
    opacity: clampNumber(raw?.opacity, DEFAULT_OVERLAY_RUNTIME_OPTIONS.opacity, 0.3, 1),
    messageFontSize: clampNumber(
      raw?.messageFontSize,
      DEFAULT_OVERLAY_RUNTIME_OPTIONS.messageFontSize,
      10,
      24,
    ),
    maxMessages: Math.max(
      1,
      Math.trunc(Number(raw?.maxMessages) || DEFAULT_OVERLAY_RUNTIME_OPTIONS.maxMessages),
    ),
    enableAnimations: raw?.enableAnimations ?? DEFAULT_OVERLAY_RUNTIME_OPTIONS.enableAnimations,
    enableRoleColors: raw?.enableRoleColors ?? DEFAULT_OVERLAY_RUNTIME_OPTIONS.enableRoleColors,
    showWaitingIndicator:
      raw?.showWaitingIndicator ?? DEFAULT_OVERLAY_RUNTIME_OPTIONS.showWaitingIndicator,
    dockSide: raw?.dockSide === 'Left' ? 'Left' : 'Right',
  }
}

const normalizeSessionHealthRuntimeOptions = (
  raw: Partial<SessionHealthRuntimeOptions> | undefined,
): SessionHealthRuntimeOptions => {
  return {
    warnBeforeSeconds: Math.max(
      30,
      Math.trunc(Number(raw?.warnBeforeSeconds) || DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS.warnBeforeSeconds),
    ),
    checkIntervalSeconds: Math.max(
      15,
      Math.trunc(Number(raw?.checkIntervalSeconds) || DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS.checkIntervalSeconds),
    ),
    minHealthySecondsLeft: Math.max(
      15,
      Math.trunc(Number(raw?.minHealthySecondsLeft) || DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS.minHealthySecondsLeft),
    ),
    autoRecover: raw?.autoRecover ?? DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS.autoRecover,
  }
}

const clampNumber = (
  value: unknown,
  fallback: number,
  min: number,
  max: number,
) => {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) {
    return fallback
  }

  return Math.max(min, Math.min(max, parsed))
}

const fetchJsonWithTimeout = async (url: string, timeoutSeconds: number) => {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => {
    controller.abort(new Error(`Timeout de ${timeoutSeconds}s`))
  }, Math.max(1, timeoutSeconds) * 1000)

  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
    })

    const text = await response.text()
    if (!response.ok) {
      return {
        ok: false,
        statusCode: response.status,
        error: text || `HTTP ${response.status}`,
      }
    }

    try {
      return {
        ok: true,
        statusCode: response.status,
        payload: text ? (JSON.parse(text) as unknown) : null,
      }
    } catch {
      return {
        ok: true,
        statusCode: response.status,
        payload: null,
      }
    }
  } catch (error) {
    return {
      ok: false,
      statusCode: 0,
      error: error instanceof Error ? error.message : String(error),
    }
  } finally {
    window.clearTimeout(timeout)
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


/**
 * System voice engine — uses the browser's built-in speechSynthesis.
 * Instant (<50ms), no GPU, no server. Windows neural voices are good quality.
 * Trade-off: not the cloned KIVA voice, but fast enough for conversation.
 */
let currentVoiceEngine: VoiceEngine = 'F5'
export function setVoiceEngine(engine: VoiceEngine) { currentVoiceEngine = engine }
export function getVoiceEngine(): VoiceEngine { return currentVoiceEngine }

export function systemSpeak(text: string, rate = 1.0, pitch = 1.0): void {
  if (typeof window === 'undefined' || !window.speechSynthesis) return
  window.speechSynthesis.cancel() // stop any previous speech
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.lang = 'es-ES'
  utterance.rate = Math.max(0.5, Math.min(2.0, rate))
  utterance.pitch = Math.max(0, Math.min(2, pitch))
  // Prefer a Spanish voice if available
  const voices = window.speechSynthesis.getVoices()
  const spanishVoice = voices.find((v) => v.lang.startsWith('es'))
  if (spanishVoice) utterance.voice = spanishVoice
  window.speechSynthesis.speak(utterance)
}

export function systemStop(): void {
  if (typeof window !== 'undefined' && window.speechSynthesis) {
    window.speechSynthesis.cancel()
  }
}
