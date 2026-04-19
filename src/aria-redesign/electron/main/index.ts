import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, desktopCapturer, ipcMain, screen, session } from 'electron'
import { normalizeTranscript } from '../../src/lib/transcriptNormalizer'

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
  engine?: 'WhisperLocal' | 'OpenAiCompatible'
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

interface RuntimeConfigUpdatePayload {
  api?: ApiRuntimeUpdatePayload
  audio?: AudioRuntimeUpdatePayload
  transcription?: TranscriptionRuntimeUpdatePayload
  overlay?: OverlayRuntimeUpdatePayload
  sessionHealth?: SessionHealthRuntimeUpdatePayload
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

const activeApiStreamRequests = new Map<string, AbortController>()
let mainWindowRef: BrowserWindow | null = null
let panelBoundsBeforeOverlay: Electron.Rectangle | null = null
let panelWasMaximizedBeforeOverlay = false
let panelWasFullScreenBeforeOverlay = false
let overlayMousePassthroughEnabled = false

const currentDir = dirname(fileURLToPath(import.meta.url))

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

const loadSettings = async () => {
  const settingsPath = await resolveSettingsPath()
  if (!settingsPath) {
    return {
      settingsPath: null,
      settings: null as AppSettings | null,
    }
  }

  try {
    const parsed = (await readJsonObject(settingsPath)) as AppSettings
    return {
      settingsPath,
      settings: parsed,
    }
  } catch {
    return {
      settingsPath,
      settings: null as AppSettings | null,
    }
  }
}

const ensureTrailingSlash = (value: string) => (value.endsWith('/') ? value : `${value}/`)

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
    transcription: {
      enabled: transcription?.Enabled,
      engine: transcription?.Engine,
      whisperExecutablePath: transcription?.WhisperExecutablePath,
      whisperModelPath: transcription?.WhisperModelPath,
      whisperThreads: transcription?.WhisperThreads,
      baseUrl: transcription?.BaseUrl,
      endpoint: transcription?.Endpoint,
      apiKey: transcription?.ApiKey,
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

const normalizeTranscriptionOptions = (
  settings: AppSettings | null,
  settingsPath: string | null,
): TranscriptionRuntimeOptions => {
  const section = settings?.Transcription
  const baseDir = settingsPath ? dirname(settingsPath) : process.cwd()
  const selectedEngine =
    String(section?.Engine || '').toLowerCase() === 'openaicompatible'
      ? 'OpenAiCompatible'
      : 'WhisperLocal'

  return {
    enabled: section?.Enabled ?? true,
    engine: selectedEngine,
    whisperExecutablePath: resolveMaybeRelativePath(
      section?.WhisperExecutablePath?.trim() || '',
      baseDir,
    ),
    whisperModelPath: resolveMaybeRelativePath(
      section?.WhisperModelPath?.trim() || '',
      baseDir,
    ),
    whisperThreads: Math.max(1, Number(section?.WhisperThreads) || 8),
    baseUrl: ensureTrailingSlash((section?.BaseUrl || 'https://api.openai.com/v1/').trim()),
    endpoint: (section?.Endpoint || 'audio/transcriptions').trim(),
    apiKey: (section?.ApiKey || '').trim(),
    model: (section?.Model || 'gpt-4o-mini-transcribe').trim(),
    language: (section?.Language || 'es').trim(),
    prompt: (section?.Prompt || 'Transcribe de forma clara y breve.').trim(),
    timeoutSeconds: Math.max(5, Number(section?.TimeoutSeconds) || 40),
  }
}

const DEFAULT_API_BASE_URL = 'http://127.0.0.1:8010/'
const DEFAULT_API_TIMEOUT_SECONDS = 20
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
            : readString(currentTranscription.Engine, 'WhisperLocal'),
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
    engine: override.engine === 'OpenAiCompatible' ? 'OpenAiCompatible' : override.engine === 'WhisperLocal' ? 'WhisperLocal' : baseOptions.engine,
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
  if (options.apiKey) {
    headers.Authorization = `Bearer ${options.apiKey}`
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
    join(currentDir, '../preload/index.mjs'),
    join(currentDir, '../preload/index.js'),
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

const applyWindowViewMode = (
  targetWindow: BrowserWindow,
  mode: WindowViewMode,
): WindowViewModeResult => {
  try {
    if (mode === 'overlay') {
      if (!panelBoundsBeforeOverlay) {
        panelBoundsBeforeOverlay = targetWindow.getBounds()
        panelWasMaximizedBeforeOverlay = targetWindow.isMaximized()
        panelWasFullScreenBeforeOverlay = targetWindow.isFullScreen()
      }

      if (targetWindow.isMaximized()) {
        targetWindow.unmaximize()
      }

      if (targetWindow.isFullScreen()) {
        targetWindow.setFullScreen(false)
      }

      const displayBounds = resolveOverlayDisplayBounds()
      targetWindow.setBounds(displayBounds)
      targetWindow.setBackgroundColor('#00000000')
      targetWindow.setHasShadow(false)
      targetWindow.setAutoHideMenuBar(true)
      targetWindow.setMenuBarVisibility(false)
      targetWindow.setIgnoreMouseEvents(false)
      targetWindow.setAlwaysOnTop(true, 'screen-saver', 1)
      targetWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
      targetWindow.setSkipTaskbar(true)
      targetWindow.setMovable(false)
      targetWindow.setResizable(false)
      targetWindow.setMinimizable(false)
      targetWindow.setMaximizable(false)
      targetWindow.setFullScreen(true)
      targetWindow.focus()
      overlayMousePassthroughEnabled = false

      return {
        ok: true,
        mode,
      }
    }

    targetWindow.setAlwaysOnTop(false)
    targetWindow.setVisibleOnAllWorkspaces(false)
    targetWindow.setIgnoreMouseEvents(false)
    targetWindow.setSkipTaskbar(false)
    targetWindow.setMovable(true)
    targetWindow.setResizable(true)
    targetWindow.setMinimizable(true)
    targetWindow.setMaximizable(true)
    targetWindow.setHasShadow(true)
    targetWindow.setAutoHideMenuBar(false)
    targetWindow.setMenuBarVisibility(true)
    targetWindow.setBackgroundColor('#05080f')

    if (targetWindow.isFullScreen()) {
      targetWindow.setFullScreen(false)
    }

    if (panelWasFullScreenBeforeOverlay) {
      targetWindow.setFullScreen(true)
    } else if (panelWasMaximizedBeforeOverlay) {
      targetWindow.maximize()
    } else if (panelBoundsBeforeOverlay) {
      targetWindow.setBounds(panelBoundsBeforeOverlay)
    }

    panelBoundsBeforeOverlay = null
    panelWasMaximizedBeforeOverlay = false
    panelWasFullScreenBeforeOverlay = false
    overlayMousePassthroughEnabled = false
    targetWindow.focus()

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
    width: 1460,
    height: 920,
    minWidth: 1200,
    minHeight: 720,
    transparent: true,
    backgroundColor: '#05080f',
    title: 'ARIA v2.1',
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadEntry,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  mainWindowRef = mainWindow
  mainWindow.on('closed', () => {
    if (mainWindowRef === mainWindow) {
      mainWindowRef = null
    }

    panelBoundsBeforeOverlay = null
    panelWasMaximizedBeforeOverlay = false
    panelWasFullScreenBeforeOverlay = false
    overlayMousePassthroughEnabled = false
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    await mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    await mainWindow.loadFile(join(currentDir, '../renderer/index.html'))
  }
}

app.whenReady().then(async () => {
  try {
    session.defaultSession.setDisplayMediaRequestHandler(
      async (_request, callback) => {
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

  ipcMain.handle('aria:get-runtime-config', async () => {
    const { settingsPath, settings } = await loadSettings()
    if (!settingsPath) {
      return {
        ...buildRuntimeConfig(null),
        settingsPath: null,
      }
    }

    return {
      ...buildRuntimeConfig(settings),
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
      _event,
      payload: RuntimeConfigUpdatePayload,
    ): Promise<RuntimeConfigSaveResult> => {
      try {
        const writable = await loadSettingsForWrite()
        if (!writable.settingsPath) {
          return {
            ok: false,
            settingsPath: null,
            error: 'No se encontro appsettings.json para guardar cambios.',
          }
        }

        const safePayload = asObject(payload) as RuntimeConfigUpdatePayload
        const current = writable.raw || {}
        const next = applyRuntimeUpdateToSettings(current, safePayload)

        await writeFile(
          writable.settingsPath,
          `${JSON.stringify(next, null, 2)}\n`,
          'utf-8',
        )

        return {
          ok: true,
          settingsPath: writable.settingsPath,
        }
      } catch (error) {
        return {
          ok: false,
          settingsPath: null,
          error: error instanceof Error ? error.message : String(error),
        }
      }
    },
  )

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
      const url = new URL(route, baseUrl).toString()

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

        try {
          const { settings } = await loadSettings()
          const api = settings?.Api

          const baseUrl = ensureTrailingSlash((api?.BaseUrl || 'http://127.0.0.1:8010/').trim())
          const timeoutSeconds = Math.max(5, Number(api?.TimeoutSeconds) || 20)
          const route = String(payload.route || '').trim()
          const method = String(payload.method || 'GET').toUpperCase()
          const url = new URL(route, baseUrl).toString()

          const headers = new Headers(payload.headers || {})
          const body = payload.body ?? ''

          timeoutHandle = setTimeout(() => {
            controller.abort(new Error(`Timeout de ${timeoutSeconds}s en ${route}`))
          }, timeoutSeconds * 1000)

          const response = await fetch(url, {
            method,
            headers,
            body: body && method !== 'GET' && method !== 'HEAD' ? body : undefined,
            signal: controller.signal,
          })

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
          if (controller.signal.aborted && event.sender.isDestroyed()) {
            return
          }

          if (controller.signal.aborted) {
            pushEvent({
              requestId,
              type: 'done',
              status: 0,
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
  ipcMain.handle('aria:load-session-bundle', async (_event, bundlePath?: string) => {
    const normalized = bundlePath?.trim()
    if (!normalized) {
      return null
    }

    const candidates = [
      normalized,
      resolve(process.cwd(), normalized),
      resolve(process.cwd(), '..', normalized),
      resolve(process.cwd(), '../..', normalized),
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
