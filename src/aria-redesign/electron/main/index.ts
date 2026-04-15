import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, desktopCapturer, ipcMain, session } from 'electron'

interface AppSettings {
  Api?: {
    BaseUrl?: string
    TimeoutSeconds?: number
    RetryCount?: number
    InitialBackoffMs?: number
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

  return {
    api: {
      baseUrl: api?.BaseUrl,
      timeoutSeconds: api?.TimeoutSeconds,
      retryCount: api?.RetryCount,
      initialBackoffMs: api?.InitialBackoffMs,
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

const createWindow = async () => {
  const preloadEntry = await resolvePreloadEntryPath()

  const mainWindow = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 1200,
    minHeight: 720,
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
          while (true) {
            const { done, value } = await reader.read()
            if (done) {
              break
            }

            const chunkText = decoder.decode(value, { stream: true })
            if (chunkText) {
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

      return {
        text: text.trim(),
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
