import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { closeSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve , sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, safeStorage, screen, session } from 'electron'

// Sandbox de pruebas: userData aislado cuando el runner de aceptación lo
// pide (nunca en producción: solo el driver define KIVA_USER_DATA_DIR).
if (process.env.KIVA_USER_DATA_DIR) {
  app.setPath('userData', process.env.KIVA_USER_DATA_DIR)
}
import { normalizeTranscript } from '../../src/lib/transcriptNormalizer'
import { registerMemoryIpc } from '../memory/ipc'
import { getMemoryService } from '../memory/service'
import { buildChatRequestBody, normalizeChatResponseData, isResponsesEndpoint } from './chatCompat'
import type { ChatInputItem } from './chatCompat'
import { registerVoiceEnvIpc } from './voice-env'
import { startPlanner } from './planner'
import { getAgentTools, executeAgentTool } from './tools-agent'
import type { ToolAuditEntry } from './tools-agent'
import { runAgentStreamLoop } from './agentLoop'
import { applyWhisperFileSelection } from './whisperFile'
import { decideOwnerVerify, decideSetOperator, ensureCredential, hasCredential, loadCredential, validatePin, verifyPin } from './ownerAuth'
import { DEFAULT_VOICE_ENGINE, isKnownVoiceEngine } from '../../src/shared/voiceDefaults'

interface AppSettings {
  Api?: {
    BaseUrl?: string
    TimeoutSeconds?: number
    RetryCount?: number
    InitialBackoffMs?: number
    EnableStreaming?: boolean
    StreamEndpointTemplate?: string
    AutoImportBundleOnEmptySessions?: boolean
    SessionBundlePath?: string
    SessionImportStrictCheck?: boolean
    BootstrapCaptureFile?: string
  }
  Audio?: {
    SilenceToCloseMs?: number
    MaxTurnSeconds?: number
    SpeechDbThreshold?: number
    MinTurnDurationMs?: number
    TargetSource?: string
  }
  Voice?: {
    Enabled?: boolean
    Engine?: string
    ServiceBaseUrl?: string
    RefAudio?: string
    RefText?: string
    Style?: string
    Speed?: number
    NfeStep?: number
    Quality?: string
    Exaggeration?: number
    Watermark?: boolean
    TimeoutSeconds?: number
    Device?: string
    Volume?: number
  }
  Chat?: {
    Provider?: string
    BaseUrl?: string
    Endpoint?: string
    Model?: string
    TimeoutSeconds?: number
  }
  Memory?: {
    Enabled?: boolean
    FreezeOwnerStylometry?: boolean
    ActiveOperator?: string
  }
  Transcription?: {
    Enabled?: boolean
    Engine?: string
    WhisperExecutablePath?: string
    WhisperModelPath?: string
    WhisperThreads?: number
    BaseUrl?: string
    Endpoint?: string
    ApiKey?: string
    Model?: string
    Language?: string
    Prompt?: string
    TimeoutSeconds?: number
  }
  Overlay?: {
    Opacity?: number
    MessageFontSize?: number
    MaxMessages?: number
    EnableAnimations?: boolean
    EnableRoleColors?: boolean
    ShowWaitingIndicator?: boolean
    DockSide?: string
  }
  SessionHealth?: {
    WarnBeforeSeconds?: number
    CheckIntervalSeconds?: number
    MinHealthySecondsLeft?: number
    AutoRecover?: boolean
  }
  Diagnostics?: {
    OutputDirectory?: string
  }
}

interface DiagnosticsRuntimeUpdatePayload {
  outputDirectory?: string
}

interface ApiRuntimeUpdatePayload {
  baseUrl?: string
  timeoutSeconds?: number
  retryCount?: number
  initialBackoffMs?: number
  enableStreaming?: boolean
  streamEndpointTemplate?: string
  autoImportBundleOnEmptySessions?: boolean
  sessionBundlePath?: string
  sessionImportStrictCheck?: boolean
  bootstrapCaptureFile?: string
}

interface AudioRuntimeUpdatePayload {
  silenceToCloseMs?: number
  maxTurnSeconds?: number
  speechDbThreshold?: number
  minTurnDurationMs?: number
  targetSource?: 'SystemLoopback' | 'Microphone'
}

interface VoiceRuntimeUpdatePayload {
  enabled?: boolean
  engine?: string
  serviceBaseUrl?: string
  refAudio?: string
  refText?: string
  style?: string
  speed?: number
  nfeStep?: number
  quality?: string
  exaggeration?: number
  watermark?: boolean
  timeoutSeconds?: number
  device?: 'auto' | 'cpu' | 'cuda'
  volume?: number
}

interface VoiceRuntimeOptions {
  enabled: boolean
  engine: string
  serviceBaseUrl: string
  refAudio: string
  refText: string
  style: string
  speed: number
  nfeStep: number
  quality: string
  exaggeration: number
  watermark: boolean
  timeoutSeconds: number
  device: 'auto' | 'cpu' | 'cuda'
  volume: number
}

interface OverlayRuntimeUpdatePayload {
  opacity?: number
  messageFontSize?: number
  maxMessages?: number
  enableAnimations?: boolean
  enableRoleColors?: boolean
  showWaitingIndicator?: boolean
  dockSide?: 'Right' | 'Left'
}

interface SessionHealthRuntimeUpdatePayload {
  warnBeforeSeconds?: number
  checkIntervalSeconds?: number
  minHealthySecondsLeft?: number
  autoRecover?: boolean
}

interface TranscriptionRuntimeUpdatePayload {
  enabled?: boolean
  engine?: 'BridgeSession' | 'WhisperLocal' | 'OpenAiCompatible'
  whisperExecutablePath?: string
  whisperModelPath?: string
  whisperThreads?: number
  baseUrl?: string
  endpoint?: string
  apiKey?: string
  model?: string
  language?: string
  prompt?: string
  timeoutSeconds?: number
}

interface ChatRuntimeUpdatePayload {
  provider?: 'BridgeSession' | 'OpenAiCompatible'
  baseUrl?: string
  endpoint?: string
  model?: string
  timeoutSeconds?: number
  apiKey?: string
  apiKeyAction?: 'keep' | 'replace' | 'delete'
}

interface RuntimeConfigUpdatePayload {
  diagnostics?: DiagnosticsRuntimeUpdatePayload
  api?: ApiRuntimeUpdatePayload
  chat?: ChatRuntimeUpdatePayload
  audio?: AudioRuntimeUpdatePayload
  transcription?: TranscriptionRuntimeUpdatePayload
  overlay?: OverlayRuntimeUpdatePayload
  sessionHealth?: SessionHealthRuntimeUpdatePayload
  memory?: {
    enabled?: boolean
    freezeOwnerStylometry?: boolean
    activeOperator?: string
  }
  voice?: VoiceRuntimeUpdatePayload
}

interface RuntimeConfigSaveResult {
  ok: boolean
  settingsPath?: string | null
  error?: string
}

interface RuntimeApiProbeResult {
  ok: boolean
  statusCode?: number
  activeSessions?: number
  error?: string
}

interface RuntimeTranscriptionProbeResult {
  ok: boolean
  engine?: string
  error?: string
}

type WindowViewMode = 'panel' | 'overlay'

interface WindowViewModeResult {
  ok: boolean
  mode: WindowViewMode
  error?: string
}

interface OverlayMousePassthroughResult {
  ok: boolean
  enabled: boolean
  error?: string
}

interface TranscriptionRuntimeOptions {
  hasApiKey?: boolean
  enabled: boolean
  engine: 'BridgeSession' | 'WhisperLocal' | 'OpenAiCompatible'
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


interface ApiProxyRequest {
  route: string
  method: string
  headers?: Record<string, string>
  body?: string
}

interface ApiProxyResponse {
  ok: boolean
  status: number
  body: string
  error?: string
}

interface ApiProxyStreamStartResponse {
  requestId: string
}

interface ApiProxyStreamEvent {
  requestId: string
  type: 'chunk' | 'done' | 'error'
  chunk?: string
  status?: number
  body?: string
  error?: string
}

const DEFAULT_CHAT_BASE_URL = 'https://opencode.ai/zen/v1/'
const DEFAULT_CHAT_ENDPOINT = 'responses'
const DEFAULT_CHAT_MODEL = 'deepseek-v4-flash-free'
const CHAT_SECRET_FILE = 'chat-api-key.bin'

const activeApiStreamRequests = new Map<string, AbortController>()
let mainWindowRef: BrowserWindow | null = null
// Identidad de la sesión: establecida por main, no por el renderer.
let currentOperator = 'owner'

// Gate de remitente para los canales sensibles: solo la ventana de consola
// puede invocarlos. Un renderer comprometido en otra ventana (overlay) no
// alcanza save-runtime-config, arm de captura ni los canales destructivos.
const assertMainSender = (event: { sender: Electron.WebContents }): boolean => {
  const main = mainWindowRef
  return !!main && !main.isDestroyed() && event.sender.id === main.webContents.id
}
let overlayWindowRef: BrowserWindow | null = null
let panelBoundsBeforeOverlay: Electron.Rectangle | null = null
let panelWasMaximizedBeforeOverlay = false
let overlayMousePassthroughEnabled = false

const useTransparentWindow = process.platform !== 'win32'
const WINDOW_SWITCH_FADE_MS = 150
const WINDOW_SWITCH_STEP_MS = 16
const OVERLAY_PREWARM_DELAY_MS = 220

const currentDir = dirname(fileURLToPath(import.meta.url))
let windowViewTransitionQueue: Promise<void> = Promise.resolve()
let overlayWindowInitializationPromise: Promise<BrowserWindow> | null = null

const clampOpacity = (value: number) => Math.max(0, Math.min(1, value))

const setWindowOpacitySafely = (targetWindow: BrowserWindow, opacity: number) => {
  if (targetWindow.isDestroyed()) {
    return false
  }

  try {
    targetWindow.setOpacity(clampOpacity(opacity))
    return true
  } catch {
    return false
  }
}

const sleep = (milliseconds: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds)
  })

const fadeWindowOpacity = async (targetWindow: BrowserWindow, targetOpacity: number) => {
  if (targetWindow.isDestroyed()) {
    return
  }

  const to = clampOpacity(targetOpacity)
  let from = to
  try {
    from = clampOpacity(targetWindow.getOpacity())
  } catch {
    // Si la plataforma no soporta lectura de opacidad, cae al estado objetivo.
  }

  if (Math.abs(from - to) < 0.01) {
    setWindowOpacitySafely(targetWindow, to)
    return
  }

  const steps = Math.max(1, Math.round(WINDOW_SWITCH_FADE_MS / WINDOW_SWITCH_STEP_MS))
  for (let index = 1; index <= steps; index += 1) {
    if (targetWindow.isDestroyed()) {
      return
    }

    const nextOpacity = from + ((to - from) * index) / steps
    if (!setWindowOpacitySafely(targetWindow, nextOpacity)) {
      return
    }

    if (index < steps) {
      await sleep(WINDOW_SWITCH_STEP_MS)
    }
  }
}

const enqueueWindowViewTransition = <T>(operation: () => Promise<T>) => {
  const next = windowViewTransitionQueue.then(operation, operation)
  windowViewTransitionQueue = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

const isAccessible = async (path: string) => {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

const candidateRoots = () => {
  const cwd = process.cwd()
  return [
    cwd,
    resolve(cwd, '..'),
    resolve(cwd, '../..'),
  ]
}

const resolveSettingsPath = async () => {
  const fromEnv = process.env.ARIA_SETTINGS_PATH?.trim()
  if (fromEnv) {
    const absolute = resolve(fromEnv)
    if (await isAccessible(absolute)) {
      return absolute
    }
  }

  for (const root of candidateRoots()) {
    const full = resolve(root, 'src/AIAssistant.ClientApp/appsettings.json')
    if (await isAccessible(full)) {
      return full
    }

    const nested = resolve(root, 'AIAssistant.ClientApp/appsettings.json')
    if (await isAccessible(nested)) {
      return nested
    }
  }

  return null
}

const readJsonObject = async (path: string) => {
  const text = await readFile(path, 'utf-8')
  return JSON.parse(text) as Record<string, unknown>
}

// Migración one-shot: si una versión legada dejó la ApiKey de transcripción en
// claro dentro del appsettings, se mueve a safeStorage y se borra del archivo.
let transcribeKeyMigrated = false
const migrateLegacyTranscribeApiKey = async (settingsPath: string): Promise<void> => {
  if (transcribeKeyMigrated) return
  // TODO el read-check-write dentro del mutex con RE-LECTURA fresca: si el
  // archivo cambió entre el loadSettings y aquí, escribir la copia vieja
  // pisaría esos cambios.
  await withSettingsLock(async () => {
    if (transcribeKeyMigrated) return
    let raw: Record<string, unknown>
    try {
      raw = await readJsonObject(settingsPath)
    } catch {
      return
    }
    const transcription = raw.Transcription as { ApiKey?: unknown } | undefined
    const legacyKey = typeof transcription?.ApiKey === 'string' ? transcription.ApiKey.trim() : ''
    if (!legacyKey) return
    transcribeKeyMigrated = true
    try {
      if (!safeStorage.isEncryptionAvailable()) return
      await updateTranscribeApiKey(legacyKey)
      delete (raw.Transcription as { ApiKey?: unknown }).ApiKey
      // atómica dentro del lock: sin esto un crash a mitad de migración
      // corrompe el settings
      const tmpPath = `${settingsPath}.tmp`
      await writeFile(tmpPath, `${JSON.stringify(raw, null, 2)}\n`, 'utf-8')
      await rename(tmpPath, settingsPath)
    } catch {
      // la migración nunca rompe la carga de settings; la key en claro se
      // limpia en el siguiente arranque
    }
  })
}

// Cache de settings con TTL corto: loadSettings se llama varias veces por
// request (chat, voz, memoria) y releer el disco en cada una es coste puro.
// save-runtime-config la invalida para que el guardado sea visible al instante.
let settingsCache: { path: string | null; settings: AppSettings | null; at: number } | null = null
const SETTINGS_CACHE_TTL_MS = 1_000
const invalidateSettingsCache = (): void => {
  settingsCache = null
}

// Mutex de settings: serializa cada lectura-modificación-escritura del
// appsettings (save-runtime-config, migración de ApiKey, selector de whisper).
// Sin esto, escritores concurrentes comparten el mismo .tmp y se pisan.
let settingsWriteQueue: Promise<unknown> = Promise.resolve()
const withSettingsLock = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = settingsWriteQueue.then(fn, fn)
  settingsWriteQueue = run.then(() => undefined, () => undefined)
  return run
}

const loadSettings = async () => {
  if (settingsCache && Date.now() - settingsCache.at < SETTINGS_CACHE_TTL_MS) {
    return { settingsPath: settingsCache.path, settings: settingsCache.settings }
  }
  const settingsPath = await resolveSettingsPath()
  if (!settingsPath) {
    return {
      settingsPath: null,
      settings: null as AppSettings | null,
    }
  }

  try {
    const parsed = (await readJsonObject(settingsPath)) as AppSettings
    // await: sin esto la migración puede pisar un guardado concurrente
    await migrateLegacyTranscribeApiKey(settingsPath)
    settingsCache = { path: settingsPath, settings: parsed, at: Date.now() }
    return {
      settingsPath,
      settings: parsed,
    }
  } catch (error) {
    // un parse roto no debe resetear en silencio a defaults: dejar rastro
    // claro en el log del main para que el usuario lo vea y lo repare
    console.error(`[settings] appsettings.json ilegible (${settingsPath}):`, error instanceof Error ? error.message : error)
    return {
      settingsPath,
      settings: null as AppSettings | null,
    }
  }
}

const ensureTrailingSlash = (value: string) => (value.endsWith('/') ? value : `${value}/`)

// SSRF guard: el renderer solo puede pedir rutas bajo el origen configurado.
// Una ruta absoluta (http://otro-host) o de otro esquema se rechaza.
const resolveConfiguredOriginUrl = (route: string, baseUrl: string): URL => {
  const base = new URL(ensureTrailingSlash(baseUrl))
  const url = new URL(route, base)
  if (url.origin !== base.origin) {
    throw new Error('La ruta solicitada está fuera del origen configurado.')
  }
  return url
}

const chatSecretPath = () => join(app.getPath('userData'), CHAT_SECRET_FILE)
const TRANSCRIBE_SECRET_FILE = 'transcription.secret'
const transcribeSecretPath = () => join(app.getPath('userData'), TRANSCRIBE_SECRET_FILE)
const hasTranscribeApiKeySync = () => {
  try {
    return readFileSync(transcribeSecretPath()).length > 0
  } catch {
    return false
  }
}
const readTranscribeApiKey = async () => {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('El almacenamiento seguro del sistema no está disponible.')
  }
  try {
    return safeStorage.decryptString(readFileSync(transcribeSecretPath())).trim()
  } catch {
    return ''
  }
}
const updateTranscribeApiKey = async (apiKey: string) => {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('El almacenamiento seguro del sistema no está disponible.')
  }
  await writeFile(transcribeSecretPath(), safeStorage.encryptString(apiKey))
}

const hasChatApiKey = async () => {
  try {
    return (await readFile(chatSecretPath())).length > 0
  } catch {
    return false
  }
}

const readChatApiKey = async () => {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('El almacenamiento seguro del sistema no está disponible.')
  }

  try {
    const encrypted = await readFile(chatSecretPath())
    return safeStorage.decryptString(encrypted).trim()
  } catch {
    return ''
  }
}

const updateChatApiKey = async (chat?: ChatRuntimeUpdatePayload) => {
  const action = chat?.apiKeyAction ?? (chat?.apiKey ? 'replace' : 'keep')
  if (action === 'keep') {
    return
  }
  if (action === 'delete') {
    await rm(chatSecretPath(), { force: true })
    return
  }

  const apiKey = chat?.apiKey?.trim() ?? ''
  if (!apiKey) {
    throw new Error('Introduce una API key válida para reemplazarla.')
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('El almacenamiento seguro del sistema no está disponible.')
  }
  await writeFile(chatSecretPath(), safeStorage.encryptString(apiKey))
}

const getChatRuntime = (settings: AppSettings | null, override?: ChatRuntimeUpdatePayload) => {
  const section = settings?.Chat
  return {
    provider: override?.provider ?? (section?.Provider === 'OpenAiCompatible' ? 'OpenAiCompatible' : 'BridgeSession'),
    baseUrl: ensureTrailingSlash((override?.baseUrl || section?.BaseUrl || DEFAULT_CHAT_BASE_URL).trim()),
    endpoint: (override?.endpoint || section?.Endpoint || DEFAULT_CHAT_ENDPOINT).trim().replace(/^\/+/, ''),
    model: (override?.model || section?.Model || DEFAULT_CHAT_MODEL).trim(),
    timeoutSeconds: Math.max(5, Number(override?.timeoutSeconds ?? section?.TimeoutSeconds) || 60),
  }
}

const chatHeaders = async (explicitApiKey?: string) => {
  let apiKey = explicitApiKey ?? ''
  if (!explicitApiKey) {
    try {
      apiKey = await readChatApiKey()
    } catch {
      apiKey = ''
    }
  }
  // Los proxies locales (127.0.0.1 / opencode serve) no exigen Authorization.
  // No lanzar aqui: si el remoto exige key, el 401 real del server es mejor diagnostico.
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`
  }
  return headers
}

// Política de key para probes con override (Settings prueba config sin guardar):
// si el baseUrl cambió respecto al guardado, la key almacenada NO viaja — solo se
// envía una key explícita tecleada en el formulario. Evita exfiltrar la key
// almacenada a un host arbitrario desde un renderer comprometido.
const probeHeaders = async (
  settings: AppSettings | null,
  override?: ChatRuntimeUpdatePayload,
): Promise<Record<string, string>> => {
  const savedBase = ensureTrailingSlash((settings?.Chat?.BaseUrl || DEFAULT_CHAT_BASE_URL).trim()).toLowerCase()
  const overrideBase = override?.baseUrl ? ensureTrailingSlash(override.baseUrl.trim()).toLowerCase() : null
  const baseChanged = overrideBase !== null && overrideBase !== savedBase
  const explicitKey = baseChanged && override?.apiKeyAction === 'replace' ? override?.apiKey?.trim() : undefined
  return chatHeaders(explicitKey || undefined)
}

const readChatError = async (response: Response) => {
  const body = await response.text()
  throw new Error(`Chat API falló (${response.status}): ${body || response.statusText}`)
}

const resolveMaybeRelativePath = (value: string, baseDirectory: string) => {
  const trimmed = value.trim()
  if (!trimmed) {
    return ''
  }

  if (isAbsolute(trimmed)) {
    return trimmed
  }

  return resolve(baseDirectory, trimmed)
}

const buildRuntimeConfig = (settings: AppSettings | null) => {
  const api = settings?.Api
  const audio = settings?.Audio
  const chat = settings?.Chat
  const transcription = settings?.Transcription
  const overlay = settings?.Overlay
  const sessionHealth = settings?.SessionHealth

  return {
    api: {
      baseUrl: api?.BaseUrl,
      timeoutSeconds: api?.TimeoutSeconds,
      retryCount: api?.RetryCount,
      initialBackoffMs: api?.InitialBackoffMs,
      enableStreaming: api?.EnableStreaming,
      streamEndpointTemplate: api?.StreamEndpointTemplate,
      autoImportBundleOnEmptySessions: api?.AutoImportBundleOnEmptySessions,
      sessionBundlePath: api?.SessionBundlePath,
      sessionImportStrictCheck: api?.SessionImportStrictCheck,
      bootstrapCaptureFile: api?.BootstrapCaptureFile,
    },
    audio: {
      silenceToCloseMs: audio?.SilenceToCloseMs,
      maxTurnSeconds: audio?.MaxTurnSeconds,
      speechDbThreshold: audio?.SpeechDbThreshold,
      minTurnDurationMs: audio?.MinTurnDurationMs,
      targetSource: audio?.TargetSource,
    },
    diagnostics: { outputDirectory: settings?.Diagnostics?.OutputDirectory ?? '' },
    voice: normalizeVoiceOptions(settings),
    chat: {
      provider: chat?.Provider === 'OpenAiCompatible' ? 'OpenAiCompatible' : 'BridgeSession',
      baseUrl: ensureTrailingSlash((chat?.BaseUrl || DEFAULT_CHAT_BASE_URL).trim()),
      endpoint: (chat?.Endpoint || DEFAULT_CHAT_ENDPOINT).trim(),
      model: (chat?.Model || DEFAULT_CHAT_MODEL).trim(),
      timeoutSeconds: Math.max(5, Number(chat?.TimeoutSeconds) || 60),
      hasApiKey: false,
    },
    memory: {
      enabled: settings?.Memory?.Enabled !== false,
      freeze_owner_stylometry: settings?.Memory?.FreezeOwnerStylometry === true,
      // Autoridad de sesión: currentOperator es la ÚNICA fuente del operador
      // activo (la copia en appsettings solo se escribe por aria:set-operator).
      active_operator: currentOperator,
    },
    transcription: {
      enabled: transcription?.Enabled,
      engine: transcription?.Engine,
      whisperExecutablePath: transcription?.WhisperExecutablePath,
      whisperModelPath: transcription?.WhisperModelPath,
      whisperThreads: transcription?.WhisperThreads,
      baseUrl: transcription?.BaseUrl,
      endpoint: transcription?.Endpoint,
      // la key real vive cifrada en userData (safeStorage): al renderer solo
      // le llega si existe, nunca el valor del appsettings
      apiKey: '',
      hasApiKey: hasTranscribeApiKeySync(),
      model: transcription?.Model,
      language: transcription?.Language,
      prompt: transcription?.Prompt,
      timeoutSeconds: transcription?.TimeoutSeconds,
    },
    overlay: {
      opacity: overlay?.Opacity,
      messageFontSize: overlay?.MessageFontSize,
      maxMessages: overlay?.MaxMessages,
      enableAnimations: overlay?.EnableAnimations,
      enableRoleColors: overlay?.EnableRoleColors,
      showWaitingIndicator: overlay?.ShowWaitingIndicator,
      dockSide: overlay?.DockSide,
    },
    sessionHealth: {
      warnBeforeSeconds: sessionHealth?.WarnBeforeSeconds,
      checkIntervalSeconds: sessionHealth?.CheckIntervalSeconds,
      minHealthySecondsLeft: sessionHealth?.MinHealthySecondsLeft,
      autoRecover: sessionHealth?.AutoRecover,
    },
  }
}

const normalizeVoiceServiceBaseUrl = (value: unknown, fallback: string) => {
  const text = typeof value === 'string' ? value.trim().replace(/\/$/, '') : ''
  return text || fallback
}

const normalizeVoiceText = (value: unknown): string => {
  if (typeof value !== 'string') {
    return ''
  }

  const cleaned = value.replace(/\s+/g, ' ').trim()
  return cleaned.slice(0, 3000)
}

const normalizeVoiceOptions = (
  settings: AppSettings | null,
): VoiceRuntimeOptions => {
  const section = settings?.Voice
  const rawEngine = String(section?.Engine || 'chatterbox').toLowerCase()
  const rawDevice = String(section?.Device || 'auto').toLowerCase()
  return {
    enabled: section?.Enabled ?? false,
    engine: rawEngine === 'f5' ? 'F5' : rawEngine === 'chatterbox' ? 'Chatterbox' : rawEngine === 'kokoro' ? 'Kokoro' : rawEngine === 'system' ? 'System' : 'F5',
    device: rawDevice === 'cpu' ? 'cpu' : rawDevice === 'cuda' ? 'cuda' : 'auto',
    serviceBaseUrl: normalizeVoiceServiceBaseUrl(section?.ServiceBaseUrl, DEFAULT_VOICE_BASE_URL),
    refAudio: readString(section?.RefAudio, DEFAULT_VOICE_REF_AUDIO, true),
    refText: readString(section?.RefText, DEFAULT_VOICE_REF_TEXT, true),
    style: readString(section?.Style, 'auto', true) || 'auto',
    speed: readNumber(section?.Speed, 1.0, 0.5, 1.5),
    nfeStep: readInteger(section?.NfeStep, 24, 4, 64),
    quality: readString(section?.Quality, 'balanced', true) || 'balanced',
    exaggeration: readNumber(section?.Exaggeration, 0.5, 0, 1),
    watermark: readBoolean(section?.Watermark, true),
    // Default 300s (no 120s): en CPU una frase normal tarda 1-3 min y una
    // larga hasta 5. Con 120s el servidor terminaba bien pero la app ya
    // habia cortado y el audio se tiraba. Vale en cualquier equipo porque
    // en GPU termina en segundos y el timeout largo nunca se alcanza.
    timeoutSeconds: readInteger(section?.TimeoutSeconds, 300, 10, 900),
    volume: readNumber(section?.Volume, 1.0, 0.1, 2.0),
  }
}

const buildVoiceRefPathCandidates = (value: string): string[] => {
  const trimmed = value.trim()
  if (!trimmed) {
    return []
  }

  if (isAbsolute(trimmed)) {
    return [trimmed]
  }

  const cwd = process.cwd()
  return [resolve(cwd, trimmed), resolve(cwd, '..', trimmed), resolve(cwd, '../..', trimmed)]
}

const resolveVoiceRefPath = async (value: string): Promise<string | null> => {
  const candidates = buildVoiceRefPathCandidates(value)
  for (const candidate of candidates) {
    if (await isAccessible(candidate)) {
      return candidate
    }
  }

  return null
}

interface VoiceSynthesisRequest {
  text: string
  engine?: string
  style?: string
}

interface VoiceProbeResult {
  ok: boolean
  engine?: string
  device?: string
  recommend?: { device?: string; torch_build?: string; free_mib?: number | null; reasons?: string[] }
  statusCode?: number
  latencyMs?: number
  error?: string
}

const fetchVoiceServiceJson = async <T>(
  baseUrl: string,
  route: string,
  timeoutSeconds: number,
  init?: RequestInit,
): Promise<{ response: Response; payload: T }> => {
  const startedAt = Date.now()
  const response = await withTimeout(
    async (signal) =>
      fetch(`${baseUrl}${route}`, {
        ...(init || {}),
        signal,
      }),
    timeoutSeconds * 1000,
  )
  const payload = (await response.json()) as T
  void startedAt
  return { response, payload }
}

// Single-flight: 1 síntesis a la vez por proceso main. Vale en cualquier
// equipo porque el cuello es el compute (1 CPU pool o 1 GPU), no la red.
// Single-flight con job cancelable: Stop/barge-in aborta el fetch hacia el
// servicio y libera el lock al instante; el cálculo residual de ESE request
// sigue en el server (thread de Flask) pero ya no bloquea la app.
let voiceSynthJob: AbortController | null = null

const synthesizeVoiceWithService = async (
  options: ReturnType<typeof normalizeVoiceOptions>,
  request: VoiceSynthesisRequest,
): Promise<{ audioBase64: string; engine: string; ref: string; style: string; watermark: string; latencyMs: number }> => {
  const text = normalizeVoiceText(request.text)
  if (!text) {
    throw new Error('Texto vacio para sintesis de voz.')
  }

  const engine = request.engine === 'F5' ? 'f5_spanish' : 'chatterbox_latam'
  // Single-flight en main: si ya hay una síntesis en curso, no se dispara
  // otra en paralelo (en cualquier equipo duplicaría tiempos). El renderer
  // corta la anterior con stopKivaVoice/voiceStop antes de pedir la nueva.
  if (voiceSynthJob) {
    throw new Error('Ya hay una síntesis en curso, espera a que termine.')
  }
  const job = new AbortController()
  voiceSynthJob = job

  const startedAt = Date.now()
  try {
    // TODO lo posterior a la asignación del job va dentro del try: si la
    // validación de refAudio falla, el finally libera el lock (sin esto, una
    // referencia inexistente dejaba el lock tomado y bloqueaba toda síntesis
    // posterior).
    // El estilo elige el clip en el servidor (style -> ref_*.WAV). Solo se
    // manda ref_audio explicito si el usuario configuro uno fuera del pack.
    // 'auto' = deteccion por contenido emocional; cualquier otro valor es override.
    const style = request.style?.trim() || options.style || 'auto'
    let refAudio = ''
    const configured = (options.refAudio || '').trim()
    if (configured && !/ref_(neutral|calmo|espontaneo|formal|irritado|riendo)\.wav$/i.test(configured.replace(/\\/g, '/'))) {
      const resolved = await resolveVoiceRefPath(configured)
      if (!resolved) {
        throw new Error(
          'Audio de referencia de voz no encontrado. Graba segun docs/GUION_GRABACION.md y configura Voz -> Ref audio.',
        )
      }
      refAudio = resolved
    }

    // Routing por engine: Kokoro usa su propio servidor en 8021 con /tts.
    const isKokoro = request.engine === 'Kokoro'
    const targetUrl = isKokoro
      ? 'http://127.0.0.1:8021/tts'
      : `${options.serviceBaseUrl}/synthesize`
    const requestBody = isKokoro
      ? JSON.stringify({ text, speed: options.speed || 1.0 })
      : JSON.stringify({
          text,
          engine,
          ref_audio: refAudio || undefined,
          ref_text: options.refText || undefined,
          style,
          nfe_step: options.nfeStep,
          speed: options.speed,
          exaggeration: options.exaggeration,
          watermark: options.watermark,
        })
    const timeoutSeconds = options.timeoutSeconds * 1000
    let response: Response
    try {
      response = await withTimeout(
        async (signal) =>
          fetch(targetUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...voiceServiceTokenHeader() },
            body: requestBody,
            // el abort del job (voice-stop) y el timeout total comparten el fetch
            signal: AbortSignal.any([job.signal, signal]),
          }),
        timeoutSeconds,
      )
    } catch (error) {
      if (job.signal.aborted) {
        throw new Error('Síntesis de voz cancelada por el usuario.')
      }
      throw error
    }

    if (!response.ok) {
      let detail = `HTTP ${response.status}`
      try {
        const errorPayload = (await response.json()) as { detail?: unknown }
        if (typeof errorPayload.detail === 'string' && errorPayload.detail.trim()) {
          detail = errorPayload.detail
        }
      } catch {
        // Usa el estado HTTP como detalle.
      }
      // 429 = cola llena en el servidor: mensaje accionable, no técnico.
      if (response.status === 429) {
        throw new Error('Voz ocupada sintetizando, tu turno sigue en cola y sonará al terminar.')
      }

      throw new Error(detail)
    }

    const audioBuffer = Buffer.from(await response.arrayBuffer())
    if (audioBuffer.length === 0) {
      throw new Error('El servicio de voz devolvio audio vacio.')
    }

    const watermarkHeader = response.headers.get('x-kiva-watermark') || 'unknown'
    return {
      audioBase64: audioBuffer.toString('base64'),
      engine,
      ref: response.headers.get('x-kiva-ref') || '',
      style: response.headers.get('x-kiva-style') || style,
      watermark: watermarkHeader,
      latencyMs: Date.now() - startedAt,
    }
  } finally {
    if (voiceSynthJob === job) voiceSynthJob = null
  }
}

const probeVoiceService = async (
  options: ReturnType<typeof normalizeVoiceOptions>,
): Promise<VoiceProbeResult> => {
  const startedAt = Date.now()
  try {
    const { response, payload } = await fetchVoiceServiceJson<{
      status?: unknown
      engines?: unknown
      device?: unknown
      torch_build?: unknown
      recommend?: { device?: string; torch_build?: string; free_mib?: number | null; reasons?: string[] }
    }>(
      options.serviceBaseUrl,
      '/health',
      Math.min(20, options.timeoutSeconds),
    )
    if (!response.ok) {
      return { ok: false, statusCode: response.status, error: `HTTP ${response.status}` }
    }

    const engines = (payload.engines ?? {}) as Record<string, { available?: boolean }>
    const engineKey = options.engine === 'Chatterbox' ? 'chatterbox_latam' : 'f5_spanish'
    if (engines[engineKey] && engines[engineKey].available === false) {
      return { ok: false, statusCode: response.status, error: `Motor ${options.engine} no disponible` }
    }

    return {
      ok: true,
      engine: options.engine,
      device: typeof payload.device === 'string' ? payload.device : undefined,
      recommend: payload.recommend,
      statusCode: response.status,
      latencyMs: Date.now() - startedAt,
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

// Allowlist del ejecutable de Whisper en dos capas: (1) el renderer NO puede
// fijar la ruta (el save handler la elimina del payload) — solo el diálogo
// nativo de main la escribe; (2) el path debe vivir bajo raíces confiables con
// basename conocido de whisper.cpp, y el modelo debe ser .bin con magic ggml.
const WHISPER_EXECUTABLE_NAMES = new Set([
  'whisper-cli.exe', 'whisper.exe', 'main.exe', 'whisper-cli', 'whisper', 'main',
])
const whisperModelMagicCache = new Map<string, boolean>()
const isUnderWhisperTrustedRoot = (path: string): boolean => {
  const candidates = new Set<string>()
  try {
    candidates.add(realpathSync(resolve(app.getPath('userData'), 'whisper')))
  } catch { /* userData puede fallar muy temprano */ }
  for (const root of candidateRoots()) {
    try {
      candidates.add(realpathSync(resolve(root, '.local', 'whisper')))
    } catch { /* raíz aún inexistente */ }
  }
  let target: string
  try {
    // realpath del objetivo: un junction/symlink que apunte fuera de la raíz
    // confiable se resuelve y se rechaza
    target = realpathSync(resolve(path))
  } catch {
    return false
  }
  return [...candidates].some((root) => target === root || target.startsWith(root + sep))
}
const isAllowedWhisperExecutable = (path: string): boolean => {
  if (!path) return false
  const base = path.replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? ''
  return WHISPER_EXECUTABLE_NAMES.has(base) && isUnderWhisperTrustedRoot(path)
}
const isAllowedWhisperModelPath = (path: string): boolean => {
  if (!path) return false
  const base = path.replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? ''
  if (!(base.endsWith('.bin') || base.endsWith('.enbin'))) return false
  if (!isUnderWhisperTrustedRoot(path)) return false
  // contenido: los modelos ggml de whisper.cpp empiezan con el magic 'ggml'
  const cached = whisperModelMagicCache.get(path)
  if (cached !== undefined) return cached
  let ok = false
  try {
    const fd = openSync(path, 'r')
    const head = Buffer.alloc(4)
    const read = readSync(fd, head, 0, 4, 0)
    closeSync(fd)
    // whisper.cpp escribe el magic 0x67676d6c como uint32 little-endian:
    // en disco son los bytes 6c 6d 67 67 ("lmgg"), NO la cadena "ggml"
    ok = read === 4 && head.readUInt32LE(0) === 0x67676d6c
  } catch {
    ok = false
  }
  whisperModelMagicCache.set(path, ok)
  return ok
}

// Selección de binario/modelo SOLO por diálogo nativo del main: el renderer
// nunca provee la ruta textualmente.
ipcMain.handle('aria:select-whisper-file', async (event, kind: unknown) => {
  // TODO el camino con error estructurado { ok: false, error }: un fallo de
  // escritura/rename/diálogo NUNCA debe rechazar la invocación IPC
  try {
    if (!assertMainSender(event)) {
      return { ok: false, error: 'Canal no autorizado para esta ventana.' }
    }
    const isModel = kind === 'model'
    const result = await dialog.showOpenDialog({
      title: isModel ? 'KIVA — Modelo de Whisper (.bin)' : 'KIVA — Ejecutable de Whisper',
      properties: ['openFile'],
      defaultPath: resolve(candidateRoots()[0], '.local', 'whisper', isModel ? 'models' : 'bin'),
      filters: isModel
        ? [{ name: 'Modelo ggml', extensions: ['bin', 'enbin'] }]
        : [{ name: 'Ejecutable', extensions: ['exe'] }],
    })
    const picked = result.filePaths[0]
    if (!picked) return { ok: false, error: 'Selección cancelada.' }

    // escritura serializada con el mutex de settings y re-lectura fresca:
    // la validación (raíces confiables + magic ggml) vive en main
    return await withSettingsLock(async () => {
      const writable = await loadSettingsForWrite()
      if (!writable.settingsPath || !writable.raw) {
        return { ok: false, error: 'No se encontró appsettings.json.' }
      }
      const applied = await applyWhisperFileSelection({
        settingsPath: writable.settingsPath,
        raw: writable.raw,
        picked,
        isModel,
        validate: (p) => (isModel ? isAllowedWhisperModelPath(p) : isAllowedWhisperExecutable(p)),
      })
      if (applied.ok) invalidateSettingsCache()
      return applied
    })
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
})

// Token compartido con el servicio de voz F5/Chatterbox: el server lo genera
// en voice/.voice-token (o lo toma de KIVA_VOICE_TOKEN) y el main lo manda en
// cada /synthesize. Sin token, el server responde 401.
const voiceServiceTokenCache: { value: string | null; at: number } = { value: null, at: 0 }
const voiceServiceTokenHeader = (): Record<string, string> => {
  const now = Date.now()
  if (now - voiceServiceTokenCache.at > 30_000 || voiceServiceTokenCache.value === null) {
    voiceServiceTokenCache.value = null
    for (const root of candidateRoots()) {
      try {
        const token = readFileSync(resolve(root, 'voice', '.voice-token'), 'utf-8').trim()
        if (token) { voiceServiceTokenCache.value = token; break }
      } catch { /* siguiente candidato */ }
    }
    voiceServiceTokenCache.at = now
  }
  return voiceServiceTokenCache.value ? { 'x-kiva-token': voiceServiceTokenCache.value } : {}
}

const normalizeTranscriptionOptions = (
  settings: AppSettings | null,
  settingsPath: string | null,
): TranscriptionRuntimeOptions => {
  const section = settings?.Transcription
  const baseDir = settingsPath ? dirname(settingsPath) : process.cwd()
  const rawEngine = String(section?.Engine || '').toLowerCase()
  const selectedEngine: TranscriptionRuntimeOptions['engine'] =
    rawEngine === 'openaicompatible'
      ? 'OpenAiCompatible'
      : rawEngine === 'whisperlocal'
        ? 'WhisperLocal'
        : rawEngine === 'bridgesession'
          ? 'BridgeSession'
          : 'BridgeSession'

  return {
    enabled: section?.Enabled ?? true,
    engine: selectedEngine,
    whisperExecutablePath: isAllowedWhisperExecutable(
      resolveMaybeRelativePath(section?.WhisperExecutablePath?.trim() || '', baseDir),
    )
      ? resolveMaybeRelativePath(section?.WhisperExecutablePath?.trim() || '', baseDir)
      : '',
    whisperModelPath: isAllowedWhisperModelPath(
      resolveMaybeRelativePath(section?.WhisperModelPath?.trim() || '', baseDir),
    )
      ? resolveMaybeRelativePath(section?.WhisperModelPath?.trim() || '', baseDir)
      : '',
    whisperThreads: Math.max(1, Number(section?.WhisperThreads) || 8),
    baseUrl: ensureTrailingSlash((section?.BaseUrl || 'https://api.openai.com/v1/').trim()),
    endpoint: (section?.Endpoint || 'audio/transcriptions').trim(),
    apiKey: '', // la key vive cifrada en userData; nunca en el settings
    hasApiKey: hasTranscribeApiKeySync(),
    model: (section?.Model || 'gpt-4o-mini-transcribe').trim(),
    language: (section?.Language || 'es').trim(),
    prompt: (section?.Prompt || 'Transcribe de forma clara y breve.').trim(),
    timeoutSeconds: Math.max(5, Number(section?.TimeoutSeconds) || 40),
  }
}

const DEFAULT_API_BASE_URL = 'http://127.0.0.1:8010/'
const DEFAULT_API_TIMEOUT_SECONDS = 20
const DEFAULT_VOICE_BASE_URL = 'http://127.0.0.1:8020'
const DEFAULT_VOICE_REF_AUDIO = 'voz_kiva/ref/ref_neutral.WAV'
const DEFAULT_VOICE_REF_TEXT = ''
const DEFAULT_API_RETRY_COUNT = 2
const DEFAULT_API_BACKOFF_MS = 250
const DEFAULT_STREAM_ENDPOINT_TEMPLATE = 'sessions/{sessionId}/message'

const asObject = (value: unknown) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {} as Record<string, unknown>
  }

  return value as Record<string, unknown>
}

const readString = (value: unknown, fallback: string, allowEmpty = false) => {
  if (typeof value !== 'string') {
    return fallback
  }

  const trimmed = value.trim()
  if (!allowEmpty && !trimmed) {
    return fallback
  }

  return trimmed
}

const readBoolean = (value: unknown, fallback: boolean) => {
  return typeof value === 'boolean' ? value : fallback
}

const readNumber = (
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

const readInteger = (
  value: unknown,
  fallback: number,
  min: number,
  max: number,
) => {
  return Math.trunc(readNumber(value, fallback, min, max))
}

const normalizeOverlayOpacity = (value: unknown, fallback: number) => {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) {
    return fallback
  }

  const normalized = parsed > 1 ? parsed / 100 : parsed
  return Math.max(0.3, Math.min(1, normalized))
}

const normalizeOverlaySide = (value: unknown, fallback: 'Right' | 'Left') => {
  if (typeof value === 'string' && value.trim().toLowerCase() === 'left') {
    return 'Left'
  }

  if (typeof value === 'string' && value.trim().toLowerCase() === 'right') {
    return 'Right'
  }

  return fallback
}

const loadSettingsForWrite = async () => {
  const settingsPath = await resolveSettingsPath()
  if (!settingsPath) {
    return {
      settingsPath: null,
      raw: null as Record<string, unknown> | null,
    }
  }

  try {
    return {
      settingsPath,
      raw: await readJsonObject(settingsPath),
    }
  } catch {
    return {
      settingsPath,
      raw: {} as Record<string, unknown>,
    }
  }
}

const applyRuntimeUpdateToSettings = (
  rawSettings: Record<string, unknown>,
  payload: RuntimeConfigUpdatePayload,
) => {
  const nextSettings: Record<string, unknown> = {
    ...rawSettings,
  }

  if (payload.api) {
    const currentApi = asObject(rawSettings.Api)
    nextSettings.Api = {
      ...currentApi,
      BaseUrl: ensureTrailingSlash(
        readString(
          payload.api.baseUrl,
          readString(currentApi.BaseUrl, DEFAULT_API_BASE_URL),
        ),
      ),
      TimeoutSeconds: readInteger(
        payload.api.timeoutSeconds,
        readInteger(currentApi.TimeoutSeconds, DEFAULT_API_TIMEOUT_SECONDS, 5, 240),
        5,
        240,
      ),
      RetryCount: readInteger(
        payload.api.retryCount,
        readInteger(currentApi.RetryCount, DEFAULT_API_RETRY_COUNT, 0, 8),
        0,
        8,
      ),
      InitialBackoffMs: readInteger(
        payload.api.initialBackoffMs,
        readInteger(currentApi.InitialBackoffMs, DEFAULT_API_BACKOFF_MS, 100, 10_000),
        100,
        10_000,
      ),
      EnableStreaming: readBoolean(
        payload.api.enableStreaming,
        readBoolean(currentApi.EnableStreaming, true),
      ),
      StreamEndpointTemplate: readString(
        payload.api.streamEndpointTemplate,
        readString(
          currentApi.StreamEndpointTemplate,
          DEFAULT_STREAM_ENDPOINT_TEMPLATE,
        ),
      ),
      AutoImportBundleOnEmptySessions: readBoolean(
        payload.api.autoImportBundleOnEmptySessions,
        readBoolean(currentApi.AutoImportBundleOnEmptySessions, true),
      ),
      SessionBundlePath: readString(
        payload.api.sessionBundlePath,
        readString(currentApi.SessionBundlePath, '', true),
        true,
      ),
      SessionImportStrictCheck: readBoolean(
        payload.api.sessionImportStrictCheck,
        readBoolean(currentApi.SessionImportStrictCheck, true),
      ),
      BootstrapCaptureFile: readString(
        payload.api.bootstrapCaptureFile,
        readString(currentApi.BootstrapCaptureFile, 'capture.ndjson'),
      ),
    }
  }

  if (payload.chat) {
    const currentChat = asObject(rawSettings.Chat)
    nextSettings.Chat = {
      ...currentChat,
      // merge parcial: sin provider en el payload se conserva el actual
      // (un save de solo model no debe degradar el proveedor a BridgeSession)
      Provider: readString(payload.chat.provider, readString(currentChat.Provider, 'BridgeSession')) === 'OpenAiCompatible'
        ? 'OpenAiCompatible'
        : 'BridgeSession',
      BaseUrl: ensureTrailingSlash(readString(payload.chat.baseUrl, readString(currentChat.BaseUrl, DEFAULT_CHAT_BASE_URL))),
      Endpoint: readString(payload.chat.endpoint, readString(currentChat.Endpoint, DEFAULT_CHAT_ENDPOINT)),
      Model: readString(payload.chat.model, readString(currentChat.Model, DEFAULT_CHAT_MODEL)),
      TimeoutSeconds: readInteger(payload.chat.timeoutSeconds, readInteger(currentChat.TimeoutSeconds, 60, 5, 240), 5, 240),
    }
    delete (nextSettings.Chat as Record<string, unknown>).ApiKey
  }

  if (payload.memory) {
    const currentMemory = asObject(rawSettings.Memory)
    nextSettings.Memory = {
      ...currentMemory,
      Enabled: readBoolean(payload.memory.enabled, readBoolean(currentMemory.Enabled, true)),
      FreezeOwnerStylometry: readBoolean(
        payload.memory.freezeOwnerStylometry,
        readBoolean(currentMemory.FreezeOwnerStylometry, false),
      ),
      ActiveOperator: readString(payload.memory.activeOperator, readString(currentMemory.ActiveOperator, 'owner', true), true),
    }
  }

  if (payload.voice) {
    const currentVoice = asObject(rawSettings.Voice)
    nextSettings.Voice = {
      ...currentVoice,
      Enabled: readBoolean(payload.voice.enabled, readBoolean(currentVoice.Enabled, false)),
      Engine: isKnownVoiceEngine(payload.voice.engine) ? payload.voice.engine : DEFAULT_VOICE_ENGINE,
      ServiceBaseUrl: normalizeVoiceServiceBaseUrl(
        payload.voice.serviceBaseUrl,
        normalizeVoiceServiceBaseUrl(currentVoice.ServiceBaseUrl, DEFAULT_VOICE_BASE_URL),
      ),
      RefAudio: readString(payload.voice.refAudio, readString(currentVoice.RefAudio, DEFAULT_VOICE_REF_AUDIO, true), true),
      RefText: readString(payload.voice.refText, readString(currentVoice.RefText, DEFAULT_VOICE_REF_TEXT, true), true),
      Style: readString(payload.voice.style, readString(currentVoice.Style, 'neutral', true), true) || 'neutral',
      Speed: readNumber(payload.voice.speed, readNumber(currentVoice.Speed, 1.0, 0.5, 1.5), 0.5, 1.5),
      NfeStep: readInteger(payload.voice.nfeStep, readInteger(currentVoice.NfeStep, 24, 4, 64), 4, 64),
      Quality: readString(payload.voice.quality ?? 'balanced', readString(currentVoice.Quality ?? 'balanced', 'balanced', true), true) || 'balanced',
      Exaggeration: readNumber(
        payload.voice.exaggeration,
        readNumber(currentVoice.Exaggeration, 0.5, 0, 1),
        0,
        1,
      ),
      Watermark: readBoolean(payload.voice.watermark, readBoolean(currentVoice.Watermark, true)),
      Device: payload.voice.device === 'cpu' ? 'cpu' : payload.voice.device === 'cuda' ? 'cuda' : 'auto',
      Volume: readNumber(
        payload.voice.volume,
        readNumber(currentVoice.Volume, 1.0, 0.1, 2.0),
        0.1,
        2.0,
      ),
      TimeoutSeconds: readInteger(
        payload.voice.timeoutSeconds,
        readInteger(currentVoice.TimeoutSeconds, 300, 10, 900),
        10,
        900,
      ),
    }
  }

  if (payload.audio) {
    const currentAudio = asObject(rawSettings.Audio)
    nextSettings.Audio = {
      ...currentAudio,
      SilenceToCloseMs: readInteger(
        payload.audio.silenceToCloseMs,
        readInteger(currentAudio.SilenceToCloseMs, 900, 250, 20_000),
        250,
        20_000,
      ),
      MaxTurnSeconds: readInteger(
        payload.audio.maxTurnSeconds,
        readInteger(currentAudio.MaxTurnSeconds, 25, 4, 120),
        4,
        120,
      ),
      SpeechDbThreshold: readNumber(
        payload.audio.speechDbThreshold,
        readNumber(currentAudio.SpeechDbThreshold, -38, -80, 0),
        -80,
        0,
      ),
      MinTurnDurationMs: readInteger(
        payload.audio.minTurnDurationMs,
        readInteger(currentAudio.MinTurnDurationMs, 600, 150, 20_000),
        150,
        20_000,
      ),
      TargetSource:
        payload.audio.targetSource === 'Microphone'
          ? 'Microphone'
          : payload.audio.targetSource === 'SystemLoopback'
            ? 'SystemLoopback'
            : readString(currentAudio.TargetSource, 'SystemLoopback'),
    }
  }

  if (payload.transcription) {
    const currentTranscription = asObject(rawSettings.Transcription)
    nextSettings.Transcription = {
      ...currentTranscription,
      Enabled: readBoolean(
        payload.transcription.enabled,
        readBoolean(currentTranscription.Enabled, true),
      ),
      Engine:
        payload.transcription.engine === 'OpenAiCompatible'
          ? 'OpenAiCompatible'
          : payload.transcription.engine === 'WhisperLocal'
            ? 'WhisperLocal'
            : payload.transcription.engine === 'BridgeSession'
              ? 'BridgeSession'
              : readString(currentTranscription.Engine, 'BridgeSession'),
      WhisperExecutablePath: readString(
        payload.transcription.whisperExecutablePath,
        readString(currentTranscription.WhisperExecutablePath, '', true),
        true,
      ),
      WhisperModelPath: readString(
        payload.transcription.whisperModelPath,
        readString(currentTranscription.WhisperModelPath, '', true),
        true,
      ),
      WhisperThreads: readInteger(
        payload.transcription.whisperThreads,
        readInteger(currentTranscription.WhisperThreads, 8, 1, 32),
        1,
        32,
      ),
      BaseUrl: ensureTrailingSlash(
        readString(
          payload.transcription.baseUrl,
          readString(currentTranscription.BaseUrl, 'https://api.openai.com/v1/'),
        ),
      ),
      Endpoint: readString(
        payload.transcription.endpoint,
        readString(currentTranscription.Endpoint, 'audio/transcriptions'),
      ),
      ApiKey: readString(
        payload.transcription.apiKey,
        readString(currentTranscription.ApiKey, '', true),
        true,
      ),
      Model: readString(
        payload.transcription.model,
        readString(currentTranscription.Model, 'gpt-4o-mini-transcribe'),
      ),
      Language: readString(
        payload.transcription.language,
        readString(currentTranscription.Language, 'es'),
      ),
      Prompt: readString(
        payload.transcription.prompt,
        readString(currentTranscription.Prompt, 'Transcribe de forma clara y breve.'),
        true,
      ),
      TimeoutSeconds: readInteger(
        payload.transcription.timeoutSeconds,
        readInteger(currentTranscription.TimeoutSeconds, 40, 5, 240),
        5,
        240,
      ),
    }
  }

  if (payload.overlay) {
    const currentOverlay = asObject(rawSettings.Overlay)
    nextSettings.Overlay = {
      ...currentOverlay,
      Opacity: normalizeOverlayOpacity(
        payload.overlay.opacity,
        normalizeOverlayOpacity(currentOverlay.Opacity, 0.9),
      ),
      MessageFontSize: readInteger(
        payload.overlay.messageFontSize,
        readInteger(currentOverlay.MessageFontSize, 17, 10, 24),
        10,
        24,
      ),
      MaxMessages: readInteger(
        payload.overlay.maxMessages,
        readInteger(currentOverlay.MaxMessages, 12, 1, 60),
        1,
        60,
      ),
      EnableAnimations: readBoolean(
        payload.overlay.enableAnimations,
        readBoolean(currentOverlay.EnableAnimations, true),
      ),
      EnableRoleColors: readBoolean(
        payload.overlay.enableRoleColors,
        readBoolean(currentOverlay.EnableRoleColors, true),
      ),
      ShowWaitingIndicator: readBoolean(
        payload.overlay.showWaitingIndicator,
        readBoolean(currentOverlay.ShowWaitingIndicator, true),
      ),
      DockSide: normalizeOverlaySide(
        payload.overlay.dockSide,
        normalizeOverlaySide(currentOverlay.DockSide, 'Right'),
      ),
    }
  }

  if (payload.diagnostics) {
    // OUTPUT DIRECTORY persistente (revisión FASE 2.7): Diagnostics en appsettings.
    const currentDiagnostics = asObject(rawSettings.Diagnostics)
    nextSettings.Diagnostics = {
      ...currentDiagnostics,
      OutputDirectory: readString(payload.diagnostics.outputDirectory, readString(currentDiagnostics.OutputDirectory, '', true), true),
    }
  }

  if (payload.sessionHealth) {
    const currentSessionHealth = asObject(rawSettings.SessionHealth)
    nextSettings.SessionHealth = {
      ...currentSessionHealth,
      WarnBeforeSeconds: readInteger(
        payload.sessionHealth.warnBeforeSeconds,
        readInteger(currentSessionHealth.WarnBeforeSeconds, 900, 30, 86_400),
        30,
        86_400,
      ),
      CheckIntervalSeconds: readInteger(
        payload.sessionHealth.checkIntervalSeconds,
        readInteger(currentSessionHealth.CheckIntervalSeconds, 45, 15, 1_800),
        15,
        1_800,
      ),
      MinHealthySecondsLeft: readInteger(
        payload.sessionHealth.minHealthySecondsLeft,
        readInteger(currentSessionHealth.MinHealthySecondsLeft, 120, 15, 86_400),
        15,
        86_400,
      ),
      AutoRecover: readBoolean(
        payload.sessionHealth.autoRecover,
        readBoolean(currentSessionHealth.AutoRecover, true),
      ),
    }
  }

  return nextSettings
}

const getApiRuntimeForNetworkCalls = (
  settings: AppSettings | null,
  apiOverride?: ApiRuntimeUpdatePayload,
) => {
  const baseUrl = ensureTrailingSlash(
    readString(apiOverride?.baseUrl, (settings?.Api?.BaseUrl || DEFAULT_API_BASE_URL).trim()),
  )
  const timeoutSeconds = readInteger(
    apiOverride?.timeoutSeconds,
    Math.max(5, Number(settings?.Api?.TimeoutSeconds) || DEFAULT_API_TIMEOUT_SECONDS),
    5,
    240,
  )

  return {
    baseUrl,
    timeoutSeconds,
  }
}

const applyTranscriptionOverride = (
  baseOptions: TranscriptionRuntimeOptions,
  override?: TranscriptionRuntimeUpdatePayload,
) => {
  if (!override) {
    return baseOptions
  }

  return {
    enabled: readBoolean(override.enabled, baseOptions.enabled),
    engine:
      override.engine === 'OpenAiCompatible'
        ? 'OpenAiCompatible'
        : override.engine === 'WhisperLocal'
          ? 'WhisperLocal'
          : override.engine === 'BridgeSession'
            ? 'BridgeSession'
            : baseOptions.engine,
    whisperExecutablePath: readString(override.whisperExecutablePath, baseOptions.whisperExecutablePath, true),
    whisperModelPath: readString(override.whisperModelPath, baseOptions.whisperModelPath, true),
    whisperThreads: readInteger(override.whisperThreads, baseOptions.whisperThreads, 1, 32),
    baseUrl: ensureTrailingSlash(readString(override.baseUrl, baseOptions.baseUrl)),
    endpoint: readString(override.endpoint, baseOptions.endpoint),
    apiKey: readString(override.apiKey, baseOptions.apiKey, true),
    model: readString(override.model, baseOptions.model),
    language: readString(override.language, baseOptions.language),
    prompt: readString(override.prompt, baseOptions.prompt, true),
    timeoutSeconds: readInteger(override.timeoutSeconds, baseOptions.timeoutSeconds, 5, 240),
  }
}

const normalizeAssistantText = (value: string) => {
  const trimmed = value.trim()
  if (!trimmed) {
    return ''
  }

  if (/^(true|false)$/i.test(trimmed)) {
    return ''
  }

  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(trimmed)) {
    return ''
  }

  return trimmed
}

const extractTextFromUnknown = (value: unknown, allowScalarString: boolean, depth: number): string => {
  if (depth > 10) {
    return ''
  }

  if (typeof value === 'string') {
    return allowScalarString ? normalizeAssistantText(value) : ''
  }

  if (!value || typeof value !== 'object') {
    return ''
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const nested = extractTextFromUnknown(item, allowScalarString, depth + 1)
      if (nested) {
        return nested
      }
    }

    return ''
  }

  const objectValue = value as Record<string, unknown>
  const keys = ['text', 'transcript', 'content', 'message', 'response', 'reply', 'assistant_text', 'answer', 'output_text']

  for (const key of keys) {
    for (const [entryKey, entryValue] of Object.entries(objectValue)) {
      if (entryKey.localeCompare(key, undefined, { sensitivity: 'accent' }) !== 0) {
        continue
      }

      const direct = extractTextFromUnknown(entryValue, true, depth + 1)
      if (direct) {
        return direct
      }
    }
  }

  for (const entryValue of Object.values(objectValue)) {
    const nested = extractTextFromUnknown(entryValue, false, depth + 1)
    if (nested) {
      return nested
    }
  }

  return ''
}

const normalizeWhisperOutput = (raw: string) => {
  if (!raw.trim()) {
    return ''
  }

  const lines = raw
    .split(/\r?\n/g)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

  const cleaned = lines
    .map((line) => {
      if (!line.startsWith('[')) {
        return line
      }

      const closeIndex = line.indexOf(']')
      if (closeIndex <= 0 || closeIndex >= line.length - 1) {
        return line
      }

      return line.slice(closeIndex + 1).trim()
    })
    .filter((line) => line.length > 0)

  return cleaned.join(' ').trim()
}

const withTimeout = async <T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
): Promise<T> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs)

  try {
    return await operation(controller.signal)
  } finally {
    clearTimeout(timer)
  }
}

const readResponseBodyText = async (response: Response) => {
  if (!response.body) {
    return ''
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let body = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }

    body += decoder.decode(value, { stream: true })
  }

  body += decoder.decode()
  return body
}

const transcribeWithOpenAiCompatible = async (
  waveBytes: Uint8Array,
  options: TranscriptionRuntimeOptions,
) => {
  const endpoint = new URL(options.endpoint, options.baseUrl).toString()

  const form = new FormData()
  form.set('file', new Blob([waveBytes], { type: 'audio/wav' }), 'turn.wav')
  form.set('model', options.model)

  if (options.language) {
    form.set('language', options.language)
  }

  if (options.prompt) {
    form.set('prompt', options.prompt)
  }

  const headers: Record<string, string> = {}
  const secretKey = await readTranscribeApiKey()
  if (secretKey) {
    headers.Authorization = `Bearer ${secretKey}`
  }

  const payload = await withTimeout(async (signal) => {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: form,
      signal,
    })

    if (!response.ok) {
      const body = await response.text()
      throw new Error(`STT OpenAI-compatible fallo (${response.status}): ${body}`)
    }

    return (await response.json()) as unknown
  }, Math.max(5000, options.timeoutSeconds * 1000))

  return extractTextFromUnknown(payload, false, 0)
}

/**
 * Transcribe usando el backend local (POST /sessions/{id}/voice/chat).
 * Ese endpoint usa la sesion capturada de ChatGPT: no requiere API key
 * y es bastante mas rapido que Whisper en CPU.
 */
const transcribeWithBridgeSession = async (
  waveBytes: Uint8Array,
  sessionId: string,
): Promise<{ text: string; reply: string }> => {
  if (!sessionId) {
    throw new Error('No hay sesion activa para transcribir con el puente.')
  }

  const { settings } = await loadSettings()
  const rawBase = String(settings?.Api?.BaseUrl || 'http://127.0.0.1:8010/')
  const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`

  const timeoutMs = Math.max(5, Number(settings?.Api?.TimeoutSeconds) || 45) * 1000
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetch(
      new URL(`sessions/${encodeURIComponent(sessionId)}/voice/chat`, base).toString(),
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          audio_base64: Buffer.from(waveBytes).toString('base64'),
          filename: 'audio.wav',
          content_type: 'audio/wav',
          auto_recover: true,
        }),
        signal: controller.signal,
      },
    )

    const raw = await response.text()
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${raw.slice(0, 200)}`)
    }

    const parsed = JSON.parse(raw) as {
      transcript?: string
      reply?: string
      error?: string
      ok?: boolean
    }

    if (parsed.error) {
      throw new Error(String(parsed.error))
    }

    return {
      text: String(parsed.transcript ?? '').trim(),
      reply: String(parsed.reply ?? '').trim(),
    }
  } finally {
    clearTimeout(timer)
  }
}

const transcribeWithWhisperLocal = async (
  waveBytes: Uint8Array,
  options: TranscriptionRuntimeOptions,
) => {
  if (!options.whisperExecutablePath || !(await isAccessible(options.whisperExecutablePath))) {
    throw new Error(`Whisper executable no encontrado: ${options.whisperExecutablePath || '(vacio)'}`)
  }

  if (!options.whisperModelPath || !(await isAccessible(options.whisperModelPath))) {
    throw new Error(`Whisper model no encontrado: ${options.whisperModelPath || '(vacio)'}`)
  }

  const tempDirectory = await mkdtemp(join(tmpdir(), 'aria-whisper-'))
  const jobId = `${Date.now()}-${Math.random().toString(16).slice(2)}`
  const wavPath = join(tempDirectory, `${jobId}.wav`)
  const outputBasePath = join(tempDirectory, `${jobId}_result`)
  const outputCandidates = [
    `${outputBasePath}.txt`,
    `${wavPath}.txt`,
    wavPath.replace(/\.wav$/i, '.txt'),
  ]

  await writeFile(wavPath, waveBytes)

  try {
    const args = [
      '-m',
      options.whisperModelPath,
      '-f',
      wavPath,
      '-otxt',
      '-of',
      outputBasePath,
      '-nt',
      '-sns',
      '-nth',
      '0.72',
      '-l',
      options.language || 'es',
      '-t',
      String(Math.max(1, options.whisperThreads)),
    ]

    const execution = await withTimeout(
      (signal) =>
        new Promise<{ exitCode: number; stdout: string; stderr: string }>((resolvePromise, rejectPromise) => {
          const child = spawn(options.whisperExecutablePath, args, {
            cwd: dirname(options.whisperExecutablePath),
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
          })

          let stdout = ''
          let stderr = ''

          child.stdout.on('data', (chunk) => {
            stdout += chunk.toString()
          })

          child.stderr.on('data', (chunk) => {
            stderr += chunk.toString()
          })

          child.on('error', rejectPromise)
          child.on('close', (exitCode) => {
            resolvePromise({
              exitCode: exitCode ?? -1,
              stdout,
              stderr,
            })
          })

          signal.addEventListener(
            'abort',
            () => {
              try {
                child.kill('SIGKILL')
              } catch {
                // no-op
              }
            },
            { once: true },
          )
        }),
      Math.max(5000, options.timeoutSeconds * 1000),
    )

    if (execution.exitCode !== 0) {
      throw new Error(
        `Whisper local finalizo con codigo ${execution.exitCode}. STDERR: ${execution.stderr || '(vacio)'}`,
      )
    }

    for (const candidate of outputCandidates) {
      if (!(await isAccessible(candidate))) {
        continue
      }

      const content = await readFile(candidate, 'utf-8')
      return normalizeWhisperOutput(content)
    }

    return normalizeWhisperOutput(execution.stdout)
  } finally {
    await rm(tempDirectory, { recursive: true, force: true })
  }
}

const normalizeWaveBytes = (payload: unknown) => {
  if (payload instanceof Uint8Array) {
    return payload
  }

  if (payload instanceof ArrayBuffer) {
    return new Uint8Array(payload)
  }

  if (Array.isArray(payload)) {
    return Uint8Array.from(payload)
  }

  return new Uint8Array()
}

const resolvePreloadEntryPath = async () => {
  const candidates = [
    join(currentDir, '../preload/index.js'),
    join(currentDir, '../preload/index.cjs'),
    join(currentDir, '../preload/index.mjs'),
  ]

  for (const candidate of candidates) {
    if (await isAccessible(candidate)) {
      return candidate
    }
  }

  // Fallback para mantener comportamiento si electron-vite cambia el formato de salida.
  return candidates[0]
}

const resolveOverlayDisplayBounds = () => {
  const cursorPoint = screen.getCursorScreenPoint()
  const cursorDisplay = screen.getDisplayNearestPoint(cursorPoint)
  if (cursorDisplay?.bounds) {
    return cursorDisplay.bounds
  }

  return screen.getPrimaryDisplay().bounds
}

const resolveRendererViewUrl = (view: WindowViewMode) => {
  const baseUrl = process.env.ELECTRON_RENDERER_URL
  if (!baseUrl) {
    return null
  }

  const url = new URL(baseUrl)
  url.searchParams.set('view', view)
  return url.toString()
}

const loadRendererView = async (targetWindow: BrowserWindow, view: WindowViewMode) => {
  const resolvedUrl = resolveRendererViewUrl(view)
  if (resolvedUrl) {
    await targetWindow.loadURL(resolvedUrl)
    return
  }

  await targetWindow.loadFile(join(currentDir, '../renderer/index.html'), {
    query: {
      view,
    },
  })
}

const restoreMainWindowForPanel = (targetWindow: BrowserWindow) => {
  if (targetWindow.isDestroyed()) {
    return
  }

  if (targetWindow.isFullScreen()) {
    targetWindow.setFullScreen(false)
  }

  if (targetWindow.isMinimized()) {
    targetWindow.restore()
  }

  targetWindow.setAlwaysOnTop(false)
  targetWindow.setVisibleOnAllWorkspaces(false)
  targetWindow.setIgnoreMouseEvents(false)
  targetWindow.setSkipTaskbar(false)
  targetWindow.setMovable(true)
  targetWindow.setResizable(true)
  targetWindow.setFullScreenable(true)
  targetWindow.setClosable(true)
  targetWindow.setMinimizable(true)
  targetWindow.setMaximizable(true)
  targetWindow.setHasShadow(true)
  targetWindow.setAutoHideMenuBar(false)
  targetWindow.setMenuBarVisibility(true)
  targetWindow.setBackgroundColor('#05080f')

  if (panelWasMaximizedBeforeOverlay) {
    targetWindow.maximize()
  } else if (panelBoundsBeforeOverlay) {
    targetWindow.setBounds(panelBoundsBeforeOverlay)
  }

  panelBoundsBeforeOverlay = null
  panelWasMaximizedBeforeOverlay = false
  overlayMousePassthroughEnabled = false
  targetWindow.show()
  targetWindow.focus()
}

const createOverlayWindow = async (preloadEntry: string) => {
  if (overlayWindowRef && !overlayWindowRef.isDestroyed()) {
    if (overlayWindowInitializationPromise) {
      return overlayWindowInitializationPromise
    }

    return overlayWindowRef
  }

  if (overlayWindowInitializationPromise) {
    return overlayWindowInitializationPromise
  }

  overlayWindowInitializationPromise = (async () => {
    const displayBounds = resolveOverlayDisplayBounds()
    const overlayWindow = new BrowserWindow({
      x: displayBounds.x,
      y: displayBounds.y,
      width: displayBounds.width,
      height: displayBounds.height,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      autoHideMenuBar: true,
      skipTaskbar: true,
      movable: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      webPreferences: {
        preload: preloadEntry,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })

    overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })

    hardenWebContents(overlayWindow.webContents)
    overlayWindowRef = overlayWindow
    overlayWindow.on('closed', () => {
      if (overlayWindowRef === overlayWindow) {
        overlayWindowRef = null
      }

      overlayWindowInitializationPromise = null
      overlayMousePassthroughEnabled = false

      const mainWindow = mainWindowRef
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
        restoreMainWindowForPanel(mainWindow)
      }
    })

    await loadRendererView(overlayWindow, 'overlay')
    return overlayWindow
  })()

  try {
    return await overlayWindowInitializationPromise
  } finally {
    overlayWindowInitializationPromise = null
  }
}

const applyWindowViewMode = async (
  targetWindow: BrowserWindow,
  mode: WindowViewMode,
): Promise<WindowViewModeResult> => {
  return enqueueWindowViewTransition(async () => {
    try {
      const mainWindow = mainWindowRef ?? targetWindow
      if (!mainWindow || mainWindow.isDestroyed()) {
        return {
          ok: false,
          mode,
          error: 'Ventana principal no disponible.',
        }
      }

      if (mode === 'overlay') {
        if (!panelBoundsBeforeOverlay) {
          panelBoundsBeforeOverlay = mainWindow.getBounds()
          panelWasMaximizedBeforeOverlay = mainWindow.isMaximized()
        }

        const preloadEntry = await resolvePreloadEntryPath()
        const overlayWindow = await createOverlayWindow(preloadEntry)
        const displayBounds = resolveOverlayDisplayBounds()
        overlayWindow.setBounds(displayBounds)
        overlayWindow.setBackgroundColor('#00000000')
        overlayWindow.setIgnoreMouseEvents(false)
        overlayWindow.setAlwaysOnTop(true, 'screen-saver', 1)
        overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
        overlayWindow.show()
        overlayWindow.focus()

        if (!mainWindow.isDestroyed() && mainWindow.isVisible()) {
          await fadeWindowOpacity(mainWindow, 0)
          if (!mainWindow.isDestroyed()) {
            mainWindow.hide()
            setWindowOpacitySafely(mainWindow, 1)
          }
        }

        overlayMousePassthroughEnabled = false

        return {
          ok: true,
          mode,
        }
      }

      const overlayWindow =
        overlayWindowRef && !overlayWindowRef.isDestroyed() ? overlayWindowRef : null
      const overlayIsVisible = !!(overlayWindow && overlayWindow.isVisible())

      if (!overlayIsVisible && mainWindow.isVisible() && !panelBoundsBeforeOverlay) {
        return {
          ok: true,
          mode,
        }
      }

      if (overlayWindow) {
        overlayWindow.setIgnoreMouseEvents(false)
      }

      if (overlayIsVisible) {
        setWindowOpacitySafely(mainWindow, 0)
      }

      restoreMainWindowForPanel(mainWindow)

      if (overlayIsVisible) {
        await Promise.all([
          fadeWindowOpacity(mainWindow, 1),
          (async () => {
            await sleep(Math.min(60, WINDOW_SWITCH_FADE_MS))
            if (overlayWindow && !overlayWindow.isDestroyed()) {
              overlayWindow.hide()
            }
          })(),
        ])
      } else {
        setWindowOpacitySafely(mainWindow, 1)
        if (overlayWindow && !overlayWindow.isDestroyed()) {
          overlayWindow.hide()
        }
      }

      return {
        ok: true,
        mode,
      }
    } catch (error) {
      return {
        ok: false,
        mode,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  })
}

const setOverlayMousePassthrough = (
  targetWindow: BrowserWindow,
  enabled: boolean,
): OverlayMousePassthroughResult => {
  try {
    targetWindow.setIgnoreMouseEvents(enabled, { forward: enabled })
    overlayMousePassthroughEnabled = enabled

    return {
      ok: true,
      enabled,
    }
  } catch (error) {
    return {
      ok: false,
      enabled,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

const createWindow = async () => {
  const preloadEntry = await resolvePreloadEntryPath()

  const mainWindow = new BrowserWindow({
    width: 1220,
    height: 780,
    minWidth: 1024,
    minHeight: 640,
    center: true,
    show: false,
    transparent: useTransparentWindow,
    frame: true,
    titleBarStyle: 'default',
    thickFrame: true,
    closable: true,
    minimizable: true,
    maximizable: true,
    fullscreenable: true,
    backgroundColor: '#05080f',
    title: 'KIVA v2.1',
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadEntry,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  hardenWebContents(mainWindow.webContents)
  mainWindowRef = mainWindow
  mainWindow.on('closed', () => {
    if (mainWindowRef === mainWindow) {
      mainWindowRef = null
    }

    if (overlayWindowRef && !overlayWindowRef.isDestroyed()) {
      overlayWindowRef.close()
      overlayWindowRef = null
    }

    panelBoundsBeforeOverlay = null
    panelWasMaximizedBeforeOverlay = false
    overlayWindowInitializationPromise = null
    overlayMousePassthroughEnabled = false
  })

  mainWindow.once('ready-to-show', () => {
    if (!mainWindow.isDestroyed()) {
      mainWindow.show()
      mainWindow.focus()
    }
  })

  await loadRendererView(mainWindow, 'panel')

  if (!mainWindow.isDestroyed() && !mainWindow.isVisible()) {
    mainWindow.show()
    mainWindow.focus()
  }

  setTimeout(() => {
    if (!mainWindow.isDestroyed()) {
      void createOverlayWindow(preloadEntry).catch(() => {
        // Si la precarga falla, se reintentara al solicitar overlay.
      })
    }
  }, OVERLAY_PREWARM_DELAY_MS)
}

// Blindaje de webContents: sin navegación cross-origin ni popups. El app es
// de una sola página; recargas same-origin siguen permitidas.
const hardenWebContents = (contents: Electron.WebContents) => {
  contents.on('will-navigate', (event, url) => {
    try {
      const target = new URL(url)
      const current = new URL(contents.getURL())
      const sameOrigin = target.origin === current.origin
      const bothLocalFile = current.protocol === 'file:' && target.protocol === 'file:'
      if (!sameOrigin && !bothLocalFile) {
        event.preventDefault()
      }
    } catch {
      event.preventDefault()
    }
  })
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
}

// Consentimiento para captura de pantalla/audio: el renderer arma la ventana
// (TTL 15s) justo antes de pedir el stream; sin armado, se deniega.
let displayCaptureArmedUntil = 0

app.whenReady().then(async () => {
  // A3 (carrera de arranque): currentOperator se hidrata desde appsettings
  // ANTES de registrar handlers o crear ventanas — una get-runtime-config
  // temprana del renderer ya ve el operador persistido, no el default 'owner'
  // (que permitía reentrar en owner sin PIN tras reiniciar en un secundario).
  try {
    const bootSettings = await loadSettings()
    currentOperator = bootSettings.settings?.Memory?.ActiveOperator?.trim() || 'owner'
  } catch {
    currentOperator = 'owner'
  }

  // CSP base: sin object/frame remotos, connect solo a orígenes locales + fonts.
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' http://127.0.0.1:* http://localhost:* ws://localhost:* ws://127.0.0.1:* https://fonts.googleapis.com; object-src 'none'; frame-src 'none'; base-uri 'self'",
        ],
      },
    })
  })

  const chatStreamAbortControllers = new Map<string, AbortController>()
  ipcMain.handle('aria:chat-stream-abort', (_event, requestId: string) => {
    chatStreamAbortControllers.get(requestId)?.abort()
    chatStreamAbortControllers.delete(requestId)
  })
  // Identidad de la corrida de aceptación: el driver verifica que la
  // instancia a la que se conecta por CDP es la que él mismo lanzó.
  ipcMain.handle('aria:acceptance-identity', () => ({
    runId: process.env.KIVA_RUN_ID ?? null,
    dbPath: process.env.ARIA_DB_PATH ?? null,
    acceptance: process.env.KIVA_ACCEPTANCE === '1',
  }))
  // Cambio de operador controlado por main: renderer lo solicita, main
  // autentica (diálogo nativo para owner) y actualiza sesión + servicio.
  // ── Verificación real del propietario ──
  // La credencial vive en el userData del perfil activo (el sandbox de
  // acceptance usa su propio perfil vía KIVA_USER_DATA_DIR).
  const activeUserDataDir = () => process.env.KIVA_USER_DATA_DIR || app.getPath('userData')
  let ownerPinFailures = 0

  /** Escritura atómica + estado de sesión + tenant + broadcast: la ÚNICA
   *  vía por la que cambia el operador activo tras una verificación. */
  const commitOperator = async (nextOperator: string): Promise<{ ok: boolean; operator?: string; error?: string }> => {
    const writeOk = await withSettingsLock(async () => {
      const writable = await loadSettingsForWrite()
      if (!writable.settingsPath || !writable.raw) return false
      const next = { ...writable.raw, Memory: { ...((writable.raw.Memory as Record<string, unknown> | undefined) ?? {}), ActiveOperator: nextOperator } }
      const tmpPath = `${writable.settingsPath}.tmp`
      await writeFile(tmpPath, `${JSON.stringify(next, null, 2)}\n`, 'utf-8')
      await rename(tmpPath, writable.settingsPath)
      invalidateSettingsCache()
      return true
    })
    if (!writeOk) {
      return { ok: false, error: 'No se pudo escribir appsettings.json.' }
    }
    currentOperator = nextOperator
    const service = await getMemoryService()
    service.setTenantContext({ active_operator: nextOperator })
    // Sincronía inmediata de TODAS las ventanas: consola y HUD reciben el
    // operador confirmado; la UI jamás lo cambia antes de este evento.
    for (const win of [mainWindowRef, overlayWindowRef]) {
      if (win && !win.isDestroyed()) {
        win.webContents.send('aria:operator-changed', { operator: nextOperator })
      }
    }
    return { ok: true, operator: nextOperator }
  }

  // Lectura REAL y asíncrona de la credencial (revisión R1): la forma
  // síncrona devolvía configured:true al 100% (Promise !== null).
  const ownerCredentialConfigured = () => hasCredential(activeUserDataDir())

  ipcMain.handle('aria:owner-auth-status', async (event) => {
    if (!assertMainSender(event)) {
      return { ok: false, error: 'Canal no autorizado para esta ventana.' }
    }
    return { ok: true, configured: await ownerCredentialConfigured() }
  })

  ipcMain.handle('aria:owner-verify', async (event, payload: { pin?: string; setup?: boolean }) => {
    if (!assertMainSender(event)) {
      return { ok: false, error: 'Canal no autorizado para esta ventana.' }
    }
    const pin = typeof payload?.pin === 'string' ? payload.pin : ''
    const userDataDir = activeUserDataDir()
    const credential = await loadCredential(userDataDir)
    const state = {
      currentOperator,
      credentialConfigured: credential !== null,
      acceptanceSandbox: process.env.KIVA_ACCEPTANCE === '1' && !app.isPackaged,
    }
    // POLÍTICA pura (testeada): el handler solo ejecuta la decisión.
    let pinVerified = false
    if (credential && payload?.setup !== true) {
      pinVerified = await verifyPin(credential, pin)
    }
    const decision = decideOwnerVerify(state, { setup: payload?.setup === true, pinVerified })

    if (decision.kind === 'create-pin') {
      const created = await ensureCredential(userDataDir, pin)
      if (!created.ok) {
        return { ok: false, error: created.error }
      }
      ownerPinFailures = 0
      return commitOperator('owner')
    }
    if (decision.kind === 'need-setup') {
      return { ok: false, error: 'No hay PIN de dueño configurado; define uno primero.', needsSetup: true }
    }
    if (decision.kind === 'reject') {
      if (decision.retryable) {
        // Fricción creciente por intentos fallidos: 0.4s por fallo, techo 5s.
        ownerPinFailures += 1
        const delay = Math.min(5_000, 400 * ownerPinFailures)
        await new Promise((r) => setTimeout(r, delay))
      }
      return { ok: false, error: decision.error }
    }
    ownerPinFailures = 0
    return commitOperator(decision.operator)
  })

  ipcMain.handle('aria:owner-set-pin', async (event, payload: { currentPin?: string; newPin?: string }) => {
    if (!assertMainSender(event)) {
      return { ok: false, error: 'Canal no autorizado para esta ventana.' }
    }
    // Definir/rotar el PIN solo desde la sesión OWNER (Settings › MEMORY).
    if (currentOperator !== 'owner' && !(process.env.KIVA_ACCEPTANCE === '1' && !app.isPackaged)) {
      return { ok: false, error: 'El PIN del dueño se gestiona solo desde la sesión OWNER.' }
    }
    const newPin = typeof payload?.newPin === 'string' ? payload.newPin : ''
    const check = validatePin(newPin)
    if (!check.ok) return { ok: false, error: check.error }
    const userDataDir = activeUserDataDir()
    const credential = await loadCredential(userDataDir)
    if (credential) {
      // Rotación: el PIN VIGENTE se verifica antes de reemplazar el hash.
      const currentPin = typeof payload?.currentPin === 'string' ? payload.currentPin : ''
      if (!(await verifyPin(credential, currentPin))) {
        ownerPinFailures += 1
        return { ok: false, error: 'El PIN actual no coincide.' }
      }
    }
    const created = await ensureCredential(userDataDir, newPin)
    if (!created.ok) return { ok: false, error: created.error }
    ownerPinFailures = 0
    return { ok: true }
  })

  ipcMain.handle('aria:set-operator', async (event, operator: string) => {
    if (!assertMainSender(event)) {
      return { ok: false, error: 'Canal no autorizado para esta ventana.' }
    }
    const nextOperator = typeof operator === 'string' ? operator.trim() : ''
    if (!nextOperator || nextOperator === currentOperator) {
      return { ok: true, operator: nextOperator || currentOperator }
    }
    const decision = decideSetOperator(
      {
        currentOperator,
        credentialConfigured: await ownerCredentialConfigured(),
        acceptanceSandbox: process.env.KIVA_ACCEPTANCE === '1' && !app.isPackaged,
      },
      nextOperator,
    )
    if (decision.kind === 'commit') {
      return commitOperator(decision.operator)
    }
    if (decision.kind === 'need-verify') {
      return { ok: false, needsOwnerAuth: true, setup: false, error: 'Verificación del dueño requerida.' }
    }
    if (decision.kind === 'need-setup') {
      return {
        ok: false,
        needsOwnerSetup: true,
        error: 'Define tu PIN de dueño antes de abandonar la sesión OWNER.',
      }
    }
    return { ok: false, error: decision.error }
  })
  ipcMain.handle('aria:arm-display-capture', async (event) => {
    if (!assertMainSender(event)) {
      return { ok: false, error: 'Canal no autorizado para esta ventana.' }
    }
    // El acceptance corre desatendido: con la env explícita se auto-permite.
    // Restricción TÉCNICA (no convención): en build empaquetado app.isPackaged
    // es true y el bypass queda inalcanzable.
    if (process.env.KIVA_ACCEPTANCE === '1' && !app.isPackaged) {
      displayCaptureArmedUntil = Date.now() + 15_000
      return { ok: true, ttlMs: 15_000 }
    }
    // El consentimiento no se autoconcede desde el renderer: el usuario
    // responde a un diálogo NATIVO del main.
    const owner = BrowserWindow.getFocusedWindow() ?? mainWindowRef
    const { response } = await dialog.showMessageBox(owner ?? ({} as BrowserWindow), {
      type: 'question',
      buttons: ['Permitir', 'Cancelar'],
      defaultId: 1,
      cancelId: 1,
      title: 'KIVA — Captura de pantalla',
      message: '¿Permitir que KIVA capture la pantalla?',
      detail: 'La captura se usa solo para la consulta de visión en curso y expira en 15 segundos.',
    })
    if (response !== 0) {
      return { ok: false, error: 'Captura denegada por el usuario.' }
    }
    displayCaptureArmedUntil = Date.now() + 15_000
    return { ok: true, ttlMs: 15_000 }
  })

  try {
    session.defaultSession.setDisplayMediaRequestHandler(
      async (_request, callback) => {
        if (Date.now() > displayCaptureArmedUntil) {
          callback(null as never)
          return
        }
        const sources = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width: 0, height: 0 },
        })

        callback({
          video: sources[0],
          audio: 'loopback',
        } as never)
      },
      {
        useSystemPicker: false,
      },
    )
  } catch {
    // Si no se puede fijar handler, fallback al picker nativo del SO.
  }

  registerMemoryIpc(ipcMain, (event) => assertMainSender(event))

  // Auditoría de herramientas del agente en SQLite.
  ipcMain.handle('aria:tool-execute', async (_event, payload: { tool: string; args: Record<string, unknown> }) => {
    const service = await getMemoryService()
    const memSearch = async (query: string) => {
      const results = await service.search(query, 3)
      return results.map((r) => `[${r.timestamp.slice(0, 10)}] ${r.summary}`).join(String.fromCharCode(10)) || 'Sin resultados.'
    }
    const activeOp = currentOperator
    const entry = await executeAgentTool(payload.tool, payload.args ?? {}, memSearch, activeOp)
    // audit log en SQLite
    try {
      const db = (service as unknown as { db: { prepare: (sql: string) => { run: (...args: unknown[]) => void } } }).db
      db.prepare('CREATE TABLE IF NOT EXISTS tool_audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, tool TEXT, args_json TEXT, result TEXT, ok INTEGER, timestamp TEXT)').run()
      db.prepare('INSERT INTO tool_audit_log (tool, args_json, result, ok, timestamp) VALUES (?, ?, ?, ?, ?)').run(
        entry.tool, JSON.stringify(entry.args), entry.result.slice(0, 2000), entry.ok ? 1 : 0, entry.timestamp,
      )
    } catch { /* auditoría nunca rompe la ejecución */ }
    return entry
  })

  // Visión: captura la pantalla activa y la envía al modelo de visión.
  ipcMain.handle('aria:vision-capture', async () => {
    if (Date.now() > displayCaptureArmedUntil) {
      return { ok: false, error: 'Captura de pantalla sin consentimiento armado.' }
    }
    try {
      // La visión viaja como image_url en chat/completions: si el proveedor o
      // endpoint activo no la soporta, fallar antes de capturar la pantalla.
      const { settings } = await loadSettings()
      const chat = getChatRuntime(settings)
      if (chat.provider !== 'OpenAiCompatible') {
        return { ok: false, error: 'La visión requiere el proveedor OpenAiCompatible.' }
      }
      if (isResponsesEndpoint(chat.endpoint)) {
        return { ok: false, error: 'La visión requiere un endpoint de chat/completions (el endpoint activo no soporta image_url).' }
      }
      // Resolución de captura: 1280x720 sobre un escritorio 2560x1440 dejaba el
// texto pequeño (el nonce K4-XXXX del acceptance era ilegible para el VL y
// respondía "no hay código"). A resolución nativa del primario el OCR deja
// de ser el cuello (payload ~2x: sigue cabiendo en el turno).
      const primary = screen.getPrimaryDisplay()
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: primary.size.width, height: primary.size.height },
      })
      if (!sources[0]?.thumbnail) {
        return { ok: false, error: 'No se pudo capturar la pantalla.' }
      }
      const base64 = sources[0].thumbnail.toPNG().toString('base64')
      return { ok: true, imageBase64: base64 }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })
  // Provisioning de engines de voz (venv + pip): estado e instalacion on-demand.
  registerVoiceEnvIpc(() => mainWindowRef)
  startPlanner(() => mainWindowRef)

  // Prewarm: DB + modelo ONNX en background para latencia cero en el primer turno.
  void getMemoryService()
    .then(async (service) => {
      const { settings } = await loadSettings()
      // La hidratación de currentOperator ocurre ANTES de este prewarm (en
      // whenReady): aquí ya no se reasigna — un prewarm lento jamás pisa un
      // cambio de operador confirmado (revisión PASO 0.3).
      const runtime = buildRuntimeConfig(settings)
      service.setTenantContext(runtime.memory)
      service.status()
    })
    .catch(() => {
      // La memoria degrada a vacio; nunca bloquea el arranque.
    })

  ipcMain.handle('aria:get-runtime-config', async () => {
    const { settingsPath, settings } = await loadSettings()
    if (!settingsPath) {
      const runtime = buildRuntimeConfig(null)
      runtime.chat.hasApiKey = await hasChatApiKey()
      return {
        ...runtime,
        settingsPath: null,
      }
    }

    // El tenant del servicio de memoria lo controla la SESIÓN (prewarm al
    // arrancar, aria:set-operator en cada transición confirmada): una simple
    // lectura de config NO reescribe el contexto del operador activo.
    const runtime = buildRuntimeConfig(settings)
    runtime.chat.hasApiKey = await hasChatApiKey()
    return {
      ...runtime,
      settingsPath,
    }
  })

  ipcMain.handle(
    'aria:set-window-view-mode',
    async (event, modeLike: unknown): Promise<WindowViewModeResult> => {
      const mode: WindowViewMode = modeLike === 'overlay' ? 'overlay' : 'panel'
      const targetWindow =
        BrowserWindow.fromWebContents(event.sender) ?? mainWindowRef

      if (!targetWindow || targetWindow.isDestroyed()) {
        return {
          ok: false,
          mode,
          error: 'Ventana principal no disponible.',
        }
      }

      return applyWindowViewMode(targetWindow, mode)
    },
  )

  // El HUD en modo overlay abre el centro proactivo de la CONSOLA: restaura la
  // ventana principal (si estaba oculta por el overlay) y le pide abrir el panel.
  ipcMain.handle('aria:open-proactive-center', async () => {
    const mainWindow = mainWindowRef
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { ok: false, error: 'Ventana de consola no disponible.' }
    }

    if (!mainWindow.isVisible()) {
      restoreMainWindowForPanel(mainWindow)
    } else {
      mainWindow.show()
      mainWindow.focus()
    }

    mainWindow.webContents.send('aria:proactive-open-request')
    return { ok: true }
  })

  ipcMain.handle(
    'aria:set-overlay-mouse-passthrough',
    async (event, enabledLike: unknown): Promise<OverlayMousePassthroughResult> => {
      const enabled = Boolean(enabledLike)
      const targetWindow =
        BrowserWindow.fromWebContents(event.sender) ?? mainWindowRef

      if (!targetWindow || targetWindow.isDestroyed()) {
        return {
          ok: false,
          enabled,
          error: 'Ventana principal no disponible.',
        }
      }

      if (overlayMousePassthroughEnabled === enabled) {
        return {
          ok: true,
          enabled,
        }
      }

      return setOverlayMousePassthrough(targetWindow, enabled)
    },
  )

  ipcMain.handle(
    'aria:save-runtime-config',
    async (
      event,
      payload: RuntimeConfigUpdatePayload,
    ): Promise<RuntimeConfigSaveResult> => {
      try {
        if (!assertMainSender(event)) {
          return {
            ok: false,
            settingsPath: null,
            error: 'Canal no autorizado para esta ventana.',
          }
        }
        // TODO el read-modify-write dentro del mutex de settings: sin esto,
        // un save concurrente con el selector de whisper o la migración pisa
        // cambios y colisiona el .tmp compartido.
        // await: un rechazo del lock/flujo debe caer al catch exterior y
        // llegar como { ok: false } estructurado, no como rejection de IPC
        return await withSettingsLock(async () => {
          const writable = await loadSettingsForWrite()
          if (!writable.settingsPath) {
            return {
              ok: false,
              settingsPath: null,
              error: 'No se encontro appsettings.json para guardar cambios.',
            }
          }

          const safePayload = asObject(payload) as RuntimeConfigUpdatePayload
          // las rutas de Whisper las fija el main vía diálogo nativo: se filtran
          // del payload ANTES del merge — después sería tarde (ya habrían
          // sobrescrito las existentes en next)
          if (safePayload.transcription && typeof safePayload.transcription === 'object') {
            const t = safePayload.transcription as { whisperExecutablePath?: unknown; whisperModelPath?: unknown }
            delete t.whisperExecutablePath
            delete t.whisperModelPath
          }
          // El renderer NO puede cambiar el operador activo: la identidad la
          // controla main via aria:set-operator (con autenticación para owner).
          if (safePayload.memory && typeof safePayload.memory === 'object') {
            delete (safePayload.memory as { activeOperator?: unknown }).activeOperator
          }
          const current = writable.raw || {}
          // La key de transcripción nunca toca el appsettings: se guarda cifrada
          // en userData. Un valor no vacío en el payload = reemplazo.
          if (typeof payload.transcription?.apiKey === 'string' && payload.transcription.apiKey.trim()) {
            await updateTranscribeApiKey(payload.transcription.apiKey.trim())
            payload.transcription.apiKey = ''
          }
          const next = applyRuntimeUpdateToSettings(current, safePayload)
          await updateChatApiKey(safePayload.chat)
          // la key de transcripción tampoco se persiste en claro (mismo trato que
          // la de chat): vive cifrada en userData
          if ((next as Record<string, unknown>).Transcription && typeof (next as { Transcription?: { ApiKey?: unknown } }).Transcription === 'object') {
            delete (next as { Transcription?: { ApiKey?: unknown } }).Transcription!.ApiKey
          }

          // Escritura atómica: tmp + rename evita dejar un appsettings truncado
          // (un crash a mitad de writeFile corrompe el JSON y resetea settings).
          const tmpPath = `${writable.settingsPath}.tmp`
          await writeFile(tmpPath, `${JSON.stringify(next, null, 2)}
`, 'utf-8')
          await rename(tmpPath, writable.settingsPath)
          invalidateSettingsCache()
          // El toggle FREEZE OWNER STYLOMETRY surte efecto en caliente: el
          // tenant del servicio se actualiza con el valor guardado, sin tocar
          // la autoridad de sesión (currentOperator queda intacto — A3).
          try {
            const service = await getMemoryService()
            service.setTenantContext({
              active_operator: currentOperator,
              freeze_owner_stylometry:
                ((next as AppSettings).Memory as { FreezeOwnerStylometry?: boolean } | undefined)?.FreezeOwnerStylometry === true,
            })
          } catch {
            // la memoria degrada; el guardado de settings no se bloquea
          }

          return {
            ok: true,
            settingsPath: writable.settingsPath,
          }
        })
      } catch (error) {
        return {
          ok: false,
          settingsPath: null,
          error: error instanceof Error ? error.message : String(error),
        }
      }
    },
  )

  ipcMain.handle('aria:chat-list-models', async (_event, override?: ChatRuntimeUpdatePayload) => {
    try {
      const { settings } = await loadSettings()
      const chat = getChatRuntime(settings, override)
      const response = await withTimeout(
        async (signal) => fetch(new URL('models', chat.baseUrl), { headers: await probeHeaders(settings, override), signal }),
        chat.timeoutSeconds * 1000,
      )
      if (!response.ok) {
        await readChatError(response)
      }
      const payload = await response.json() as { data?: Array<Record<string, unknown>> }
      const models = (Array.isArray(payload.data) ? payload.data : []).map((item) => {
        const id = String(item.id || '').trim()
        const pricing = asObject(item.pricing)
        const freeByMetadata = item.free === true || item.is_free === true
          || (Number(pricing.input ?? pricing.prompt ?? 1) === 0 && Number(pricing.output ?? pricing.completion ?? 1) === 0)
        return { id, free: id.toLowerCase().endsWith('-free') || freeByMetadata, metadata: item }
      }).filter((item) => item.id)
      return { ok: true, models }
    } catch (error) {
      return { ok: false, models: [], error: error instanceof Error ? error.message : String(error) }
    }
  })

  // Streaming chat — mismo body que chat-response pero con stream:true.
  // Los deltas viajan por el canal aria:chat-stream-event como el proxy API.
// Auditoría de tool calls en SQLite (nunca rompe el flujo del chat).
const auditToolEntry = async (entry: ToolAuditEntry): Promise<void> => {
  try {
    const svc = await getMemoryService()
    const db = (svc as unknown as { db: { prepare: (sql: string) => { run: (...args: unknown[]) => void } } }).db
    db.prepare('CREATE TABLE IF NOT EXISTS tool_audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, tool TEXT, args_json TEXT, result TEXT, ok INTEGER, timestamp TEXT)').run()
    db.prepare('INSERT INTO tool_audit_log (tool, args_json, result, ok, timestamp) VALUES (?, ?, ?, ?, ?)').run(
      entry.tool, JSON.stringify(entry.args), entry.result.slice(0, 2000), entry.ok ? 1 : 0, entry.timestamp)
    // retención: la tabla ad hoc crece sin límite — conservar solo los últimos 1000
    db.prepare('DELETE FROM tool_audit_log WHERE id NOT IN (SELECT id FROM tool_audit_log ORDER BY id DESC LIMIT 1000)').run()
  } catch { /* auditoría nunca rompe */ }
}

  // Auditoría de herramientas (revisión FASE 2.7): últimas entradas reales
  // de tool_audit_log — SOLO owner (assertMainSender + operador de sesión).
  ipcMain.handle('aria:tool-audit-recent', async (event) => {
    if (!assertMainSender(event)) {
      return { ok: false, error: 'Canal no autorizado para esta ventana.' }
    }
    if (currentOperator !== 'owner') {
      return { ok: false, error: 'La auditoría de herramientas es exclusiva del owner.' }
    }
    try {
      const svc = await getMemoryService()
      const db = (svc as unknown as { db: { prepare: (sql: string) => { all: (...args: unknown[]) => Array<Record<string, unknown>> } } }).db
      const rows = db
        .prepare('SELECT tool, args_json, result, ok, timestamp FROM tool_audit_log ORDER BY id DESC LIMIT 12')
        .all() as Array<Record<string, unknown>>
      return {
        ok: true,
        data: rows.map((r) => ({
          tool: String(r['tool'] ?? ''),
          argsJson: String(r['args_json'] ?? ''),
          result: String(r['result'] ?? ''),
          ok: r['ok'] === 1,
          timestamp: String(r['timestamp'] ?? ''),
        })),
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle(
    'aria:chat-response-stream',
    async (event, payload: { input?: unknown[]; instructions?: string; requestId: string }) => {
      const requestId = payload.requestId
      const abortController = new AbortController()
      chatStreamAbortControllers.set(requestId, abortController)
      const pushDelta = (delta: string) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('aria:chat-stream-event', { requestId, type: 'chunk', chunk: delta })
        }
      }
      const pushDone = (error?: string) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('aria:chat-stream-event', { requestId, type: 'done', error })
        }
      }
      // Timers armados a lo largo del flujo; la limpieza total vive en finally,
      // así ningún camino de error deja un interval o timeout vivo.
      const pendingTimers = new Set<ReturnType<typeof setTimeout>>()
      const armTimer = (ms: number) => {
        const id = setTimeout(() => abortController.abort(), ms)
        pendingTimers.add(id)
        return id
      }
      try {
        const { settings } = await loadSettings()
        const chat = getChatRuntime(settings)
        if (chat.provider !== 'OpenAiCompatible') {
          throw new Error('El proveedor de chat activo no es OpenAiCompatible.')
        }
        const { body } = buildChatRequestBody(
          chat.model,
          chat.endpoint,
          payload.instructions,
          (Array.isArray(payload.input) ? payload.input : []) as ChatInputItem[],
        )
        const activeOperator = currentOperator
        const tools = activeOperator === 'owner' ? getAgentTools() : []
        const memSearch = async (query: string) => {
          const results = await getMemoryService().then((svc) => svc.search(query, 3))
          return results.map((r) => `[${r.timestamp.slice(0, 10)}] ${r.summary}`).join(String.fromCharCode(10)) || 'Sin resultados.'
        }

        // ── Agent loop multi-paso (ReAct): stream → tool_calls → ejecutar → repetir ──
        await runAgentStreamLoop({
          deps: {
            postChat: async (requestBody, budgetMs) => {
              // Timer SOLO hasta headers (se cancela al llegar): un stream
              // activo no muere al alcanzar timeoutSeconds. El estancamiento
              // del body lo cubre el idle check de consumeSseStream y el
              // presupuesto global del turno vive en agentLoop (deadlineTimer).
              const timeoutId = armTimer(Math.min(chat.timeoutSeconds * 1000, Math.max(1_000, budgetMs)))
              try {
                const response = await fetch(new URL(chat.endpoint, chat.baseUrl), {
                  method: 'POST',
                  headers: await chatHeaders(),
                  body: JSON.stringify(requestBody),
                  signal: abortController.signal,
                })
                return response
              } finally {
                clearTimeout(timeoutId)
                pendingTimers.delete(timeoutId)
              }
            },
            assertOk: async (response) => {
              if (!response.ok) await readChatError(response)
            },
            armTimer,
            clearTimer: (id) => {
              clearTimeout(id)
              pendingTimers.delete(id)
            },
            pushDelta,
            auditTool: auditToolEntry,
            // trazas 2b: fases del turno al renderer (mismo canal del stream)
            // y al log de main para diagnóstico de latencia sin UI abierta
            onPhase: (mark) => {
              console.log(`[kiva:timing] ${JSON.stringify(mark)}`)
              if (!event.sender.isDestroyed()) {
                event.sender.send('aria:chat-stream-event', { requestId, type: 'phase', phase: mark })
              }
            },
          },
          timeoutMs: chat.timeoutSeconds * 1000,
          requestBody: body,
          tools,
          activeOperator,
          executeAgentTool,
          memorySearch: memSearch,
          controller: abortController,
        })

        pushDone()
      } catch (error) {
        pushDone(error instanceof Error ? error.message : String(error))
      } finally {
        for (const id of pendingTimers) clearTimeout(id)
        pendingTimers.clear()
        chatStreamAbortControllers.delete(requestId)
      }
    },
  )

  ipcMain.handle('aria:chat-probe', async (_event, override?: ChatRuntimeUpdatePayload) => {
    try {
      const { settings } = await loadSettings()
      const chat = getChatRuntime(settings, override)
      if (chat.provider === 'BridgeSession') {
        return { ok: true, provider: chat.provider }
      }
      const response = await withTimeout(
        async (signal) => fetch(new URL('models', chat.baseUrl), { headers: await probeHeaders(settings, override), signal }),
        chat.timeoutSeconds * 1000,
      )
      if (!response.ok) {
        await readChatError(response)
      }
      return { ok: true, provider: chat.provider, statusCode: response.status }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle('aria:chat-response', async (_event, payload: { input?: unknown[]; instructions?: string }) => {
    try {
      const { settings } = await loadSettings()
      const chat = getChatRuntime(settings)
      if (chat.provider !== 'OpenAiCompatible') {
        throw new Error('El proveedor de chat activo no es OpenAiCompatible.')
      }
      const { body } = buildChatRequestBody(
        chat.model,
        chat.endpoint,
        payload.instructions,
        (Array.isArray(payload.input) ? payload.input : []) as ChatInputItem[],
      )
      const response = await withTimeout(
        async (signal) => fetch(new URL(chat.endpoint, chat.baseUrl), {
          method: 'POST',
          headers: await chatHeaders(),
          body: JSON.stringify(body),
          signal,
        }),
        chat.timeoutSeconds * 1000,
      )
      if (!response.ok) {
        await readChatError(response)
      }
      const data = await response.json() as Record<string, unknown>
      return { ok: true, data: normalizeChatResponseData(chat.endpoint, data) }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle(
    'aria:probe-api',
    async (
      _event,
      payload?: { api?: ApiRuntimeUpdatePayload },
    ): Promise<RuntimeApiProbeResult> => {
      try {
        const { settings } = await loadSettings()
        const apiRuntime = getApiRuntimeForNetworkCalls(settings, payload?.api)

        const healthResponse = await withTimeout(
          (signal) =>
            fetch(new URL('health', apiRuntime.baseUrl).toString(), {
              method: 'GET',
              signal,
            }),
          apiRuntime.timeoutSeconds * 1000,
        )

        if (!healthResponse.ok) {
          const body = await healthResponse.text()
          return {
            ok: false,
            statusCode: healthResponse.status,
            error: body || `HTTP ${healthResponse.status}`,
          }
        }

        const sessionsResponse = await withTimeout(
          (signal) =>
            fetch(new URL('sessions', apiRuntime.baseUrl).toString(), {
              method: 'GET',
              signal,
            }),
          apiRuntime.timeoutSeconds * 1000,
        )

        let activeSessions = 0
        if (sessionsResponse.ok) {
          try {
            const payloadJson = (await sessionsResponse.json()) as Record<string, unknown>
            if (Array.isArray(payloadJson.sessions)) {
              activeSessions = payloadJson.sessions.length
            } else {
              activeSessions = Math.max(0, Number(payloadJson.count) || 0)
            }
          } catch {
            activeSessions = 0
          }
        }

        return {
          ok: true,
          statusCode: healthResponse.status,
          activeSessions,
        }
      } catch (error) {
        return {
          ok: false,
          statusCode: 0,
          error: error instanceof Error ? error.message : String(error),
        }
      }
    },
  )

  ipcMain.handle(
    'aria:probe-transcription',
    async (
      _event,
      payload?: { transcription?: TranscriptionRuntimeUpdatePayload },
    ): Promise<RuntimeTranscriptionProbeResult> => {
      try {
        const { settingsPath, settings } = await loadSettings()
        const base = normalizeTranscriptionOptions(settings, settingsPath)
        const options = applyTranscriptionOverride(base, payload?.transcription)

        if (!options.enabled) {
          return {
            ok: false,
            engine: options.engine,
            error: 'STT deshabilitado en configuracion.',
          }
        }

        if (options.engine === 'BridgeSession') {
          // No se puede transcribir sin audio aca: validamos que el backend
          // este vivo y tenga sesion, que es lo que el puente necesita.
          const rawBase = String(settings?.Api?.BaseUrl || 'http://127.0.0.1:8010/')
          const apiBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`

          try {
            const healthResponse = await fetch(new URL('health', apiBase).toString())
            if (!healthResponse.ok) {
              return {
                ok: false,
                engine: options.engine,
                error: `Backend no disponible: HTTP ${healthResponse.status}`,
              }
            }

            const sessionsResponse = await fetch(new URL('sessions', apiBase).toString())
            if (!sessionsResponse.ok) {
              return {
                ok: false,
                engine: options.engine,
                error: `No se pudo consultar sesiones: HTTP ${sessionsResponse.status}`,
              }
            }

            const sessionsJson = (await sessionsResponse.json()) as {
              count?: number
              sessions?: unknown[]
            }
            const activeSessions = Array.isArray(sessionsJson.sessions)
              ? sessionsJson.sessions.length
              : Math.max(0, Number(sessionsJson.count) || 0)

            if (activeSessions === 0) {
              return {
                ok: false,
                engine: options.engine,
                error:
                  'Backend vivo pero sin sesiones activas. Reinicia la sesion desde la app.',
              }
            }

            return {
              ok: true,
              engine: options.engine,
            }
          } catch (error) {
            return {
              ok: false,
              engine: options.engine,
              error: `Backend no disponible: ${
                error instanceof Error ? error.message : String(error)
              }`,
            }
          }
        }

        if (options.engine === 'WhisperLocal') {
          if (!options.whisperExecutablePath || !(await isAccessible(options.whisperExecutablePath))) {
            return {
              ok: false,
              engine: options.engine,
              error: `Whisper executable no encontrado: ${options.whisperExecutablePath || '(vacio)'}`,
            }
          }

          if (!options.whisperModelPath || !(await isAccessible(options.whisperModelPath))) {
            return {
              ok: false,
              engine: options.engine,
              error: `Whisper model no encontrado: ${options.whisperModelPath || '(vacio)'}`,
            }
          }

          return {
            ok: true,
            engine: options.engine,
          }
        }

        if (!options.apiKey) {
          // la key puede vivir cifrada en userData: cargarla ANTES de fallar
          options.apiKey = await readTranscribeApiKey()
        }
        if (!options.apiKey) {
          return {
            ok: false,
            engine: options.engine,
            error: 'API key vacia para STT OpenAI-compatible.',
          }
        }

        const modelsUrl = new URL('models', options.baseUrl).toString()
        const response = await withTimeout(
          (signal) =>
            fetch(modelsUrl, {
              method: 'GET',
              headers: {
                Authorization: `Bearer ${options.apiKey}`,
              },
              signal,
            }),
          Math.max(5000, options.timeoutSeconds * 1000),
        )

        if (!response.ok) {
          const body = await response.text()
          return {
            ok: false,
            engine: options.engine,
            error: `STT API fallo (${response.status}): ${body || 'sin detalle'}`,
          }
        }

        return {
          ok: true,
          engine: options.engine,
        }
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        }
      }
    },
  )

  ipcMain.handle('aria:api-request', async (_event, payload: ApiProxyRequest): Promise<ApiProxyResponse> => {
    try {
      const { settings } = await loadSettings()
      const api = settings?.Api

      const baseUrl = ensureTrailingSlash((api?.BaseUrl || 'http://127.0.0.1:8010/').trim())
      const timeoutSeconds = Math.max(5, Number(api?.TimeoutSeconds) || 20)
      const route = String(payload.route || '').trim()
      const method = String(payload.method || 'GET').toUpperCase()
      const url = resolveConfiguredOriginUrl(route, baseUrl).toString()

      const headers = new Headers(payload.headers || {})
      const body = payload.body ?? ''

      const response = await withTimeout(
        async (signal) =>
          fetch(url, {
            method,
            headers,
            body: body && method !== 'GET' && method !== 'HEAD' ? body : undefined,
            signal,
          }),
        timeoutSeconds * 1000,
      )

      const responseBody = await readResponseBodyText(response)
      return {
        ok: response.ok,
        status: response.status,
        body: responseBody,
      }
    } catch (error) {
      return {
        ok: false,
        status: 0,
        body: '',
        error: error instanceof Error ? error.message : String(error),
      }
    }
  })

  ipcMain.handle(
    'aria:api-request-stream-start',
    async (event, payload: ApiProxyRequest): Promise<ApiProxyStreamStartResponse> => {
      const requestId = randomUUID()
      const controller = new AbortController()
      activeApiStreamRequests.set(requestId, controller)

      const pushEvent = (streamEvent: ApiProxyStreamEvent) => {
        if (event.sender.isDestroyed()) {
          return
        }

        event.sender.send('aria:api-request-stream-event', streamEvent)
      }

      void (async () => {
        let timeoutHandle: ReturnType<typeof setTimeout> | undefined
        let idleHandle: ReturnType<typeof setInterval> | undefined

        try {
          const { settings } = await loadSettings()
          const api = settings?.Api

          const baseUrl = ensureTrailingSlash((api?.BaseUrl || 'http://127.0.0.1:8010/').trim())
          const timeoutSeconds = Math.max(5, Number(api?.TimeoutSeconds) || 20)
          const route = String(payload.route || '').trim()
          const method = String(payload.method || 'GET').toUpperCase()
          const url = resolveConfiguredOriginUrl(route, baseUrl).toString()

          const headers = new Headers(payload.headers || {})
          const body = payload.body ?? ''

          // El timeout cubre solo hasta headers: un stream largo no muere a
          // mitad de lectura; el estancamiento se cubre con el idle check.
          timeoutHandle = setTimeout(() => {
            controller.abort(new Error(`Timeout de ${timeoutSeconds}s alcanzando ${route}`))
          }, timeoutSeconds * 1000)

          const response = await fetch(url, {
            method,
            headers,
            body: body && method !== 'GET' && method !== 'HEAD' ? body : undefined,
            signal: controller.signal,
          })

          if (timeoutHandle) {
            clearTimeout(timeoutHandle)
            timeoutHandle = undefined
          }
          // idle guard del body: sin datos en timeoutSeconds → abort
          let lastDataTime = Date.now()
          idleHandle = setInterval(() => {
            if (Date.now() - lastDataTime > timeoutSeconds * 1000) {
              controller.abort(new Error(`Stream estancado ${timeoutSeconds}s en ${route}`))
            }
          }, 5000)

          if (!response.ok) {
            const errorBody = await readResponseBodyText(response)
            pushEvent({
              requestId,
              type: 'error',
              status: response.status,
              body: errorBody,
              error: errorBody || `HTTP ${response.status}`,
            })
            return
          }

          if (!response.body) {
            const bodyText = await response.text()
            pushEvent({
              requestId,
              type: 'done',
              status: response.status,
              body: bodyText,
            })
            return
          }

          const reader = response.body.getReader()
          const decoder = new TextDecoder()
          let fullBody = ''
          while (true) {
            const { done, value } = await reader.read()
            if (done) {
              break
            }

            lastDataTime = Date.now()
            const chunkText = decoder.decode(value, { stream: true })
            if (chunkText) {
              fullBody += chunkText
              pushEvent({
                requestId,
                type: 'chunk',
                status: response.status,
                chunk: chunkText,
              })
            }
          }

          const tail = decoder.decode()
          if (tail) {
            fullBody += tail
            pushEvent({
              requestId,
              type: 'chunk',
              status: response.status,
              chunk: tail,
            })
          }

          pushEvent({
            requestId,
            type: 'done',
            status: response.status,
            body: fullBody,
          })
        } catch (error) {
          if (event.sender.isDestroyed()) {
            return
          }

          if (controller.signal.aborted) {
            // un abort (timeout de usuario o estancamiento) NO es un done
            // normal: se reporta el motivo para que la UI no trague cortes
            const reason = controller.signal.reason instanceof Error
              ? controller.signal.reason.message
              : 'Stream cancelado'
            pushEvent({
              requestId,
              type: 'error',
              status: 0,
              error: reason,
            })
            return
          }

          pushEvent({
            requestId,
            type: 'error',
            status: 0,
            error: error instanceof Error ? error.message : String(error),
          })
        } finally {
          if (timeoutHandle) {
            clearTimeout(timeoutHandle)
          }
          clearInterval(idleHandle)

          activeApiStreamRequests.delete(requestId)
        }
      })()

      return { requestId }
    },
  )

  ipcMain.handle('aria:api-request-stream-cancel', async (_event, requestId: string) => {
    const controller = activeApiStreamRequests.get(requestId)
    if (!controller) {
      return false
    }

    controller.abort(new Error('stream cancelled'))
    activeApiStreamRequests.delete(requestId)
    return true
  })


  ipcMain.handle(
    'aria:transcribe-audio-bridge',
    async (_event, rawWaveBytes: unknown, rawSessionId: unknown) => {
      const waveBytes = normalizeWaveBytes(rawWaveBytes)
      if (waveBytes.length === 0) {
        return { text: '', reply: '' }
      }

      const sessionId = String(rawSessionId ?? '').trim()

      try {
        const result = await transcribeWithBridgeSession(waveBytes, sessionId)
        return { text: result.text, reply: result.reply }
      } catch (error) {
        return {
          text: '',
          reply: '',
          error: error instanceof Error ? error.message : String(error),
        }
      }
    },
  )

  ipcMain.handle('aria:transcribe-audio', async (_event, rawWaveBytes: unknown) => {
    const waveBytes = normalizeWaveBytes(rawWaveBytes)
    if (waveBytes.length === 0) {
      return { text: '' }
    }

    const { settingsPath, settings } = await loadSettings()

    const options = normalizeTranscriptionOptions(settings, settingsPath)
    if (!options.enabled) {
      return { text: '', engine: options.engine }
    }

    try {
      // BridgeSession se resuelve en el renderer (necesita sessionId vivo).
      // Si llega aqui sin sesion, caemos a Whisper para no perder el turno.
      const text =
        options.engine === 'OpenAiCompatible'
          ? await transcribeWithOpenAiCompatible(waveBytes, options)
          : await transcribeWithWhisperLocal(waveBytes, options)

      const normalizedText = normalizeTranscript(text)

      return {
        text: normalizedText,
        engine: options.engine,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return {
        text: '',
        engine: options.engine,
        error: message,
      }
    }
  })
  ipcMain.handle('aria:voice-probe', async () => {
    try {
      const { settings } = await loadSettings()
      const options = normalizeVoiceOptions(settings)
      return await probeVoiceService(options)
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle('aria:voice-stop', () => {
    if (!voiceSynthJob) return { ok: true, cancelled: false }
    voiceSynthJob.abort()
    return { ok: true, cancelled: true }
  })
  ipcMain.handle(
    'aria:voice-synthesize',
    async (_event, payload?: { text?: unknown; engine?: unknown; style?: unknown; allowWhenDisabled?: unknown }) => {
      try {
        const { settings } = await loadSettings()
        const options = normalizeVoiceOptions(settings)
        // PROBAR VOZ (revisión S5): probar un motor NO exige que la voz esté
        // habilitada en appsettings — el caller opta con allowWhenDisabled.
        if (!options.enabled && payload?.allowWhenDisabled !== true) {
          return { ok: false, error: 'Voz KIVA deshabilitada en configuracion.' }
        }

        const result = await synthesizeVoiceWithService(options, {
          text: typeof payload?.text === 'string' ? payload.text : '',
          engine:
            payload?.engine === 'Kokoro'
              ? 'Kokoro'
              : payload?.engine === 'Chatterbox'
                ? 'Chatterbox'
                : payload?.engine === 'F5'
                  ? 'F5'
                  : options.engine,
          style: typeof payload?.style === 'string' ? payload.style : undefined,
        })

        return { ok: true, ...result }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },
  )

  ipcMain.handle('aria:load-session-bundle', async (_event, bundlePath?: string) => {
    const normalized = bundlePath?.trim()
    if (!normalized) {
      return null
    }

    // Solo se permiten bundles dentro de los directorios configurados
    // (SessionBundlePath / BootstrapCaptureFile): lectura arbitraria de JSON
    // desde el renderer queda bloqueada.
    const { settings } = await loadSettings()
    const configuredCandidates = [
      settings?.Api?.SessionBundlePath?.trim(),
      settings?.Api?.BootstrapCaptureFile?.trim(),
    ].filter((value): value is string => Boolean(value))
    const allowedDirs = new Set(configuredCandidates.map((candidate) => dirname(resolve(candidate))))
    if (allowedDirs.size === 0) {
      return null
    }

    const requested = resolve(normalized)
    const isAllowed = [...allowedDirs].some((dir) => {
      const rel = relative(dir, requested)
      return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
    })
    if (!isAllowed) {
      return null
    }

    const candidates = [
      requested,
      resolve(process.cwd(), normalized),
    ]

    for (const candidate of candidates) {
      if (!(await isAccessible(candidate))) {
        continue
      }

      try {
        return await readJsonObject(candidate)
      } catch {
        return null
      }
    }

    return null
  })

  await createWindow()

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      await createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
