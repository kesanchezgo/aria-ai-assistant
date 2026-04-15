export interface ApiRuntimeConfig {
  baseUrl: string
  timeoutSeconds: number
  retryCount: number
  initialBackoffMs: number
  enableStreaming: boolean
  streamEndpointTemplate: string
  autoImportBundleOnEmptySessions: boolean
  sessionBundlePath: string
  sessionImportStrictCheck: boolean
  bootstrapCaptureFile: string
}

export interface HealthResponse {
  ok: boolean
  active_sessions: number
}

export interface SessionsResponse {
  sessions: string[]
  count: number
}

export interface ConversationItem {
  id: string
  title: string
  update_time?: string
  is_archived: boolean
}

export interface ConversationsResponse {
  session_id?: string
  items: ConversationItem[]
  count: number
  recovered?: boolean
  recovery_note?: string
}

export interface SessionStatusResponse {
  source_note?: string
  mode?: string
  api_prefix?: string
  conversation_id?: string
  parent_message_id?: string
  status_lines?: string[]
  session_id?: string
}

export interface SessionWatchdogResponse {
  session_id: string
  watchdog: {
    mode?: string
    api_prefix?: string
    warn_before_seconds?: number
    bearer_seconds_left?: number
    bearer_expired?: boolean
    bearer_expiring_soon?: boolean
    missing_headers?: string[]
    warnings?: string[]
    recommend_recapture?: boolean
    refresh_token_present?: boolean
  }
}

export interface BootstrapSessionRequest {
  capture_file: string
  refresh_auth?: boolean
  refresh_sentinel?: boolean
  refresh_conduit?: boolean
  allow_mode_fallback?: boolean
  debug?: boolean
  force_anon?: boolean
  strict_check?: boolean
}

export interface ImportBundleRequest {
  bundle: unknown
  strict_check?: boolean
}

export interface SendMessageRequest {
  text: string
  auto_recover?: boolean
}

export type DynamicApiResponse = Record<string, unknown>

interface DesktopApiRequestPayload {
  route: string
  method: string
  headers?: Record<string, string>
  body?: string
}

interface DesktopApiResponse {
  ok: boolean
  status: number
  body: string
  error?: string
}

interface DesktopApiStreamStartResponse {
  requestId: string
}

interface DesktopApiStreamEvent {
  requestId: string
  type: 'chunk' | 'done' | 'error'
  chunk?: string
  status?: number
  body?: string
  error?: string
}

interface StreamRequestResult {
  body: string
  hadLiveText: boolean
}

interface StreamTextState {
  lineBuffer: string
  emittedText: string
  hadLiveText: boolean
  onTextDelta?: (deltaText: string) => void
}

export interface SendMessageStreamingResult {
  response: DynamicApiResponse | null
  text: string
  streamed: boolean
}

interface DesktopBridge {
  apiRequest?: (payload: DesktopApiRequestPayload) => Promise<DesktopApiResponse>
  startApiRequestStream?: (
    payload: DesktopApiRequestPayload,
  ) => Promise<DesktopApiStreamStartResponse>
  cancelApiRequestStream?: (requestId: string) => Promise<boolean>
  onApiRequestStreamEvent?: (listener: (event: DesktopApiStreamEvent) => void) => () => void
}

const ASSISTANT_TEXT_KEYS = [
  'reply',
  'assistant_text',
  'answer',
  'output_text',
  'response',
  'text',
  'message',
  'content',
  'delta',
] as const

const STREAM_TEXT_KEYS = [
  ...ASSISTANT_TEXT_KEYS,
  'token',
] as const

const getDesktopBridge = (): DesktopBridge | undefined => {
  if (typeof window === 'undefined') {
    return undefined
  }

  return (window as typeof window & { ariaDesktop?: DesktopBridge }).ariaDesktop
}

export const DEFAULT_API_RUNTIME_CONFIG: ApiRuntimeConfig = {
  baseUrl: 'http://127.0.0.1:8010/',
  timeoutSeconds: 20,
  retryCount: 2,
  initialBackoffMs: 250,
  enableStreaming: true,
  streamEndpointTemplate: 'sessions/{sessionId}/message',
  autoImportBundleOnEmptySessions: true,
  sessionBundlePath: '',
  sessionImportStrictCheck: true,
  bootstrapCaptureFile: 'capture.ndjson',
}

export class ApiRequestError extends Error {
  readonly route: string
  readonly statusCode: number
  readonly body: string
  readonly isTransient: boolean

  constructor(route: string, statusCode: number, body: string) {
    super(`HTTP ${statusCode} en ${route}`)
    this.name = 'ApiRequestError'
    this.route = route
    this.statusCode = statusCode
    this.body = body
    this.isTransient = isTransientStatusCode(statusCode)
  }
}

export const normalizeApiRuntimeConfig = (
  raw: Partial<ApiRuntimeConfig> | null | undefined,
): ApiRuntimeConfig => {
  const merged: ApiRuntimeConfig = {
    ...DEFAULT_API_RUNTIME_CONFIG,
    ...raw,
  }

  const baseUrl = ensureTrailingSlash(merged.baseUrl)

  return {
    ...merged,
    baseUrl,
    timeoutSeconds: Math.max(5, Number(merged.timeoutSeconds) || DEFAULT_API_RUNTIME_CONFIG.timeoutSeconds),
    retryCount: Math.max(0, Number(merged.retryCount) || DEFAULT_API_RUNTIME_CONFIG.retryCount),
    initialBackoffMs: Math.max(100, Number(merged.initialBackoffMs) || DEFAULT_API_RUNTIME_CONFIG.initialBackoffMs),
    enableStreaming: merged.enableStreaming ?? DEFAULT_API_RUNTIME_CONFIG.enableStreaming,
    streamEndpointTemplate:
      merged.streamEndpointTemplate?.trim() || DEFAULT_API_RUNTIME_CONFIG.streamEndpointTemplate,
    bootstrapCaptureFile:
      merged.bootstrapCaptureFile?.trim() || DEFAULT_API_RUNTIME_CONFIG.bootstrapCaptureFile,
    sessionBundlePath: merged.sessionBundlePath?.trim() || '',
  }
}

export const resolveDynamicString = (
  payload: unknown,
  candidateKeys: readonly string[],
): string | null => {
  const value = findFirstString(payload, candidateKeys, 0)
  return value && value.trim().length > 0 ? value.trim() : null
}

export const resolveAssistantText = (payload: unknown): string | null => {
  if (!payload || typeof payload !== 'object') {
    return null
  }

  const objectPayload = payload as Record<string, unknown>

  for (const key of ASSISTANT_TEXT_KEYS) {
    const direct = extractTextFromUnknown(objectPayload[key], true, 0)
    if (direct) {
      return direct
    }
  }

  for (const value of Object.values(objectPayload)) {
    const nested = extractTextFromUnknown(value, false, 0)
    if (nested) {
      return nested
    }
  }

  return null
}

export class AriaApiClient {
  private readonly config: ApiRuntimeConfig

  constructor(config: ApiRuntimeConfig) {
    this.config = normalizeApiRuntimeConfig(config)
  }

  getConfig() {
    return this.config
  }

  getHealth(signal?: AbortSignal) {
    return this.requestJson<HealthResponse>('health', { method: 'GET' }, signal)
  }

  listSessions(signal?: AbortSignal) {
    return this.requestJson<SessionsResponse>('sessions', { method: 'GET' }, signal)
  }

  bootstrapSession(request: BootstrapSessionRequest, signal?: AbortSignal) {
    return this.requestJson<DynamicApiResponse>(
      'sessions/bootstrap',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
      },
      signal,
    )
  }

  importSessionBundle(request: ImportBundleRequest, signal?: AbortSignal) {
    return this.requestJson<DynamicApiResponse>(
      'sessions/import',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
      },
      signal,
    )
  }

  getSessionStatus(sessionId: string, signal?: AbortSignal) {
    return this.requestJson<SessionStatusResponse>(
      `sessions/${encodeURIComponent(sessionId)}/status`,
      { method: 'GET' },
      signal,
    )
  }

  getSessionWatchdog(sessionId: string, warnBeforeSeconds = 900, signal?: AbortSignal) {
    return this.requestJson<SessionWatchdogResponse>(
      `sessions/${encodeURIComponent(sessionId)}/watchdog?warn_before_seconds=${warnBeforeSeconds}`,
      { method: 'GET' },
      signal,
    )
  }

  listConversations(
    sessionId: string,
    options?: {
      limit?: number
      offset?: number
      includeArchived?: boolean
      autoRecover?: boolean
    },
    signal?: AbortSignal,
  ) {
    const limit = options?.limit ?? 20
    const offset = options?.offset ?? 0
    const includeArchived = options?.includeArchived ?? false
    const autoRecover = options?.autoRecover ?? true

    const query = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
      include_archived: String(includeArchived),
      auto_recover: String(autoRecover),
    })

    return this.requestJson<ConversationsResponse>(
      `sessions/${encodeURIComponent(sessionId)}/conversations?${query.toString()}`,
      { method: 'GET' },
      signal,
    )
  }

  startNewConversation(sessionId: string, autoRecover = true, signal?: AbortSignal) {
    return this.requestJson<DynamicApiResponse>(
      `sessions/${encodeURIComponent(sessionId)}/conversation/new?auto_recover=${String(autoRecover)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      },
      signal,
    )
  }

  sendMessage(sessionId: string, request: SendMessageRequest, signal?: AbortSignal) {
    return this.requestJson<DynamicApiResponse>(
      `sessions/${encodeURIComponent(sessionId)}/message`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
      },
      signal,
    )
  }

  async sendMessageStreaming(
    sessionId: string,
    request: SendMessageRequest,
    handlers?: {
      onTextDelta?: (deltaText: string) => void
    },
    signal?: AbortSignal,
  ): Promise<SendMessageStreamingResult> {
    if (!this.config.enableStreaming) {
      const response = await this.sendMessage(sessionId, request, signal)
      const text = resolveAssistantText(response) || ''
      if (text) {
        handlers?.onTextDelta?.(text)
      }

      return {
        response,
        text,
        streamed: false,
      }
    }

    const route = this.resolveStreamRoute(sessionId)
    const init: RequestInit = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    }

    const maxAttempts = Math.max(1, this.config.retryCount + 1)
    let backoffMs = Math.max(100, this.config.initialBackoffMs)

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const streamState = createStreamTextState(handlers?.onTextDelta)

      try {
        const streamResult = await this.requestStream(route, init, streamState, signal)
        const finalPayload = tryParseJsonBody<DynamicApiResponse>(streamResult.body)
        const finalText = finalPayload ? resolveAssistantText(finalPayload) : null

        if (finalText) {
          consumeStreamCandidateText(finalText, streamState, false)
        }

        return {
          response: finalPayload,
          text: streamState.emittedText,
          streamed: streamResult.hadLiveText,
        }
      } catch (error) {
        const isLastAttempt = attempt >= maxAttempts
        const shouldRetry = !isLastAttempt && isTransientError(error)
        if (!shouldRetry || isAbortError(error, signal)) {
          throw error
        }

        await delay(backoffMs, signal)
        backoffMs = Math.min(backoffMs * 2, 5000)
      }
    }

    throw new Error('No se pudo completar la solicitud en streaming.')
  }

  private resolveStreamRoute(sessionId: string) {
    const encodedSessionId = encodeURIComponent(sessionId)
    const template = this.config.streamEndpointTemplate

    if (!template) {
      return `sessions/${encodedSessionId}/message`
    }

    if (template.includes('{sessionId}')) {
      return template.replace(/\{sessionId\}/g, encodedSessionId)
    }

    if (template.includes(':sessionId')) {
      return template.replace(/:sessionId/g, encodedSessionId)
    }

    return template
  }

  private async requestStream(
    route: string,
    init: RequestInit,
    streamState: StreamTextState,
    signal?: AbortSignal,
  ): Promise<StreamRequestResult> {
    const desktopResult = await this.requestStreamViaDesktop(route, init, streamState, signal)
    if (desktopResult) {
      return desktopResult
    }

    return this.requestStreamViaFetch(route, init, streamState, signal)
  }

  private async requestJson<T>(
    route: string,
    init: RequestInit,
    signal?: AbortSignal,
  ): Promise<T> {
    const maxAttempts = Math.max(1, this.config.retryCount + 1)
    let backoffMs = Math.max(100, this.config.initialBackoffMs)

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const desktopResponse = await this.requestViaDesktop(route, init, signal)
        if (desktopResponse) {
          if (!desktopResponse.ok) {
            const statusCode = desktopResponse.status > 0 ? desktopResponse.status : 503
            throw new ApiRequestError(route, statusCode, desktopResponse.body || desktopResponse.error || '')
          }

          return parseJsonBody<T>(route, desktopResponse.body)
        }

        const response = await this.fetchWithTimeout(route, init, signal)

        if (!response.ok) {
          const body = await response.text()
          throw new ApiRequestError(route, response.status, body)
        }

        const body = await response.text()
        return parseJsonBody<T>(route, body)
      } catch (error) {
        const isLastAttempt = attempt >= maxAttempts
        const shouldRetry = !isLastAttempt && isTransientError(error)
        if (!shouldRetry || isAbortError(error, signal)) {
          throw error
        }

        await delay(backoffMs, signal)
        backoffMs = Math.min(backoffMs * 2, 5000)
      }
    }

    throw new Error('No se pudo completar la solicitud.')
  }

  private async requestViaDesktop(
    route: string,
    init: RequestInit,
    signal?: AbortSignal,
  ): Promise<DesktopApiResponse | null> {
    const bridge = getDesktopBridge()
    if (!bridge?.apiRequest) {
      return null
    }

    const body = typeof init.body === 'string' ? init.body : undefined
    const headers = AriaApiClient.normalizeHeaders(init.headers)

    const response = await bridge.apiRequest({
      route,
      method: (init.method ?? 'GET').toUpperCase(),
      headers,
      body,
    })

    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }

    return response
  }

  private async requestStreamViaDesktop(
    route: string,
    init: RequestInit,
    streamState: StreamTextState,
    signal?: AbortSignal,
  ): Promise<StreamRequestResult | null> {
    const bridge = getDesktopBridge()
    if (!bridge?.startApiRequestStream || !bridge?.onApiRequestStreamEvent) {
      return null
    }

    const body = typeof init.body === 'string' ? init.body : undefined
    const headers = AriaApiClient.normalizeHeaders(init.headers)

    const started = await bridge.startApiRequestStream({
      route,
      method: (init.method ?? 'GET').toUpperCase(),
      headers,
      body,
    })

    const requestId = started.requestId
    if (!requestId) {
      return null
    }

    return new Promise<StreamRequestResult>((resolve, reject) => {
      let rawBody = ''

      const unsubscribe = bridge.onApiRequestStreamEvent?.((eventPayload) => {
        if (eventPayload.requestId !== requestId) {
          return
        }

        if (eventPayload.type === 'chunk') {
          const chunkText = eventPayload.chunk || ''
          rawBody += chunkText
          consumeStreamChunk(chunkText, streamState, true)
          return
        }

        if (eventPayload.type === 'error') {
          cleanup()
          reject(
            new ApiRequestError(
              route,
              eventPayload.status && eventPayload.status > 0 ? eventPayload.status : 503,
              eventPayload.error || eventPayload.body || '',
            ),
          )
          return
        }

        if (eventPayload.body) {
          rawBody += eventPayload.body
          consumeStreamChunk(eventPayload.body, streamState, false)
        }

        flushStreamLineBuffer(streamState, true)
        cleanup()
        resolve({
          body: rawBody,
          hadLiveText: streamState.hadLiveText,
        })
      })

      const onAbort = () => {
        void bridge.cancelApiRequestStream?.(requestId)
        cleanup()
        reject(new DOMException('Aborted', 'AbortError'))
      }

      const cleanup = () => {
        signal?.removeEventListener('abort', onAbort)
        unsubscribe?.()
      }

      signal?.addEventListener('abort', onAbort, { once: true })
      if (signal?.aborted) {
        onAbort()
      }
    })
  }

  private async requestStreamViaFetch(
    route: string,
    init: RequestInit,
    streamState: StreamTextState,
    signal?: AbortSignal,
  ): Promise<StreamRequestResult> {
    const response = await this.fetchWithTimeout(route, init, signal)

    if (!response.ok) {
      const body = await response.text()
      throw new ApiRequestError(route, response.status, body)
    }

    if (!response.body) {
      const body = await response.text()
      return {
        body,
        hadLiveText: false,
      }
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let rawBody = ''

    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }

      const chunkText = decoder.decode(value, { stream: true })
      if (!chunkText) {
        continue
      }

      rawBody += chunkText
      consumeStreamChunk(chunkText, streamState, true)
    }

    const tail = decoder.decode()
    if (tail) {
      rawBody += tail
      consumeStreamChunk(tail, streamState, true)
    }

    flushStreamLineBuffer(streamState, true)

    return {
      body: rawBody,
      hadLiveText: streamState.hadLiveText,
    }
  }

  private static normalizeHeaders(headers?: HeadersInit): Record<string, string> | undefined {
    if (!headers) {
      return undefined
    }

    const normalized: Record<string, string> = {}

    if (headers instanceof Headers) {
      headers.forEach((value, key) => {
        normalized[key] = value
      })
    } else if (Array.isArray(headers)) {
      for (const [key, value] of headers) {
        normalized[key] = String(value)
      }
    } else {
      for (const [key, value] of Object.entries(headers)) {
        if (typeof value === 'undefined') {
          continue
        }

        normalized[key] = String(value)
      }
    }

    return Object.keys(normalized).length > 0 ? normalized : undefined
  }

  private fetchWithTimeout(route: string, init: RequestInit, signal?: AbortSignal) {
    const timeoutMs = this.config.timeoutSeconds * 1000
    const controller = new AbortController()

    const onAbort = () => {
      controller.abort(signal?.reason)
    }

    signal?.addEventListener('abort', onAbort, { once: true })

    const timer = window.setTimeout(() => {
      controller.abort(new Error(`Timeout de ${this.config.timeoutSeconds}s en ${route}`))
    }, timeoutMs)

    const url = new URL(route, this.config.baseUrl).toString()

    return fetch(url, {
      ...init,
      signal: controller.signal,
    }).finally(() => {
      window.clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    })
  }
}

const ensureTrailingSlash = (value: string) => {
  const trimmed = (value || DEFAULT_API_RUNTIME_CONFIG.baseUrl).trim()
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`
}

const isAbortError = (error: unknown, signal?: AbortSignal) => {
  if (signal?.aborted) {
    return true
  }

  return error instanceof DOMException && error.name === 'AbortError'
}

const isTransientError = (error: unknown) => {
  if (error instanceof ApiRequestError) {
    return error.isTransient
  }

  if (error instanceof TypeError) {
    return true
  }

  if (error instanceof Error && /timeout/i.test(error.message)) {
    return true
  }

  return false
}

const isTransientStatusCode = (statusCode: number) => {
  return statusCode === 408 || statusCode === 429 || statusCode >= 500
}

const delay = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup()
      resolve()
    }, ms)

    const onAbort = () => {
      window.clearTimeout(timer)
      cleanup()
      reject(new DOMException('Aborted', 'AbortError'))
    }

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort)
    }

    signal?.addEventListener('abort', onAbort, { once: true })
  })

const parseJsonBody = <T>(route: string, body: string): T => {
  try {
    return JSON.parse(body) as T
  } catch {
    throw new Error(`Respuesta JSON invalida en ${route}`)
  }
}

const tryParseJsonBody = <T>(body: string): T | null => {
  try {
    return JSON.parse(body) as T
  } catch {
    return null
  }
}

const createStreamTextState = (
  onTextDelta?: (deltaText: string) => void,
): StreamTextState => ({
  lineBuffer: '',
  emittedText: '',
  hadLiveText: false,
  onTextDelta,
})

const consumeStreamChunk = (
  chunkText: string,
  streamState: StreamTextState,
  markAsLive: boolean,
) => {
  if (!chunkText) {
    return
  }

  streamState.lineBuffer += chunkText

  while (true) {
    const lineBreakIndex = streamState.lineBuffer.indexOf('\n')
    if (lineBreakIndex < 0) {
      break
    }

    const line = streamState.lineBuffer.slice(0, lineBreakIndex)
    streamState.lineBuffer = streamState.lineBuffer.slice(lineBreakIndex + 1)
    consumeStreamLine(line, streamState, markAsLive)
  }
}

const flushStreamLineBuffer = (streamState: StreamTextState, markAsLive: boolean) => {
  if (!streamState.lineBuffer) {
    return
  }

  consumeStreamLine(streamState.lineBuffer, streamState, markAsLive)
  streamState.lineBuffer = ''
}

const consumeStreamLine = (
  streamLine: string,
  streamState: StreamTextState,
  markAsLive: boolean,
) => {
  const trimmedLine = streamLine.trim()
  if (!trimmedLine) {
    return
  }

  const payload = trimmedLine.startsWith('data:')
    ? trimmedLine.slice(5).trim()
    : trimmedLine

  if (!payload || payload === '[DONE]') {
    return
  }

  const parsedPayload = tryParseJsonBody<Record<string, unknown>>(payload)
  if (parsedPayload) {
    const parsedText = resolveAssistantText(parsedPayload)
    if (parsedText) {
      consumeStreamCandidateText(parsedText, streamState, markAsLive)
    }

    return
  }

  if (payload.startsWith('{') || payload.startsWith('[')) {
    return
  }

  consumeStreamCandidateText(payload, streamState, markAsLive)
}

const consumeStreamCandidateText = (
  candidateText: string,
  streamState: StreamTextState,
  markAsLive: boolean,
) => {
  const deltaText = resolveDeltaFromCandidate(candidateText, streamState.emittedText)
  if (!deltaText) {
    return
  }

  streamState.emittedText += deltaText
  if (markAsLive) {
    streamState.hadLiveText = true
  }

  streamState.onTextDelta?.(deltaText)
}

const resolveDeltaFromCandidate = (candidateText: string, emittedText: string) => {
  if (!candidateText) {
    return ''
  }

  if (!emittedText) {
    return candidateText
  }

  if (candidateText.startsWith(emittedText)) {
    return candidateText.slice(emittedText.length)
  }

  if (emittedText.startsWith(candidateText)) {
    return ''
  }

  return candidateText
}

const findFirstString = (
  value: unknown,
  candidateKeys: readonly string[],
  depth: number,
): string | null => {
  if (depth > 8) {
    return null
  }

  if (typeof value === 'string') {
    return normalizePotentialText(value)
  }

  if (!value || typeof value !== 'object') {
    return null
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const nested = findFirstString(item, candidateKeys, depth + 1)
      if (nested) {
        return nested
      }
    }

    return null
  }

  const objectValue = value as Record<string, unknown>

  for (const key of candidateKeys) {
    const exact = Object.entries(objectValue).find(([entryKey]) =>
      entryKey.localeCompare(key, undefined, { sensitivity: 'accent' }) === 0,
    )

    if (!exact) {
      continue
    }

    const direct = findFirstString(exact[1], candidateKeys, depth + 1)
    if (direct) {
      return direct
    }
  }

  for (const nestedValue of Object.values(objectValue)) {
    const nested = findFirstString(nestedValue, candidateKeys, depth + 1)
    if (nested) {
      return nested
    }
  }

  return null
}

const extractTextFromUnknown = (
  value: unknown,
  allowScalarString: boolean,
  depth: number,
): string | null => {
  if (depth > 10) {
    return null
  }

  if (typeof value === 'string') {
    if (!allowScalarString) {
      return null
    }

    return normalizePotentialText(value)
  }

  if (!value || typeof value !== 'object') {
    return null
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const nested = extractTextFromUnknown(item, allowScalarString, depth + 1)
      if (nested) {
        return nested
      }
    }

    return null
  }

  const objectValue = value as Record<string, unknown>

  for (const key of STREAM_TEXT_KEYS) {
    const matchingEntry = Object.entries(objectValue).find(([entryKey]) =>
      entryKey.localeCompare(key, undefined, { sensitivity: 'accent' }) === 0,
    )

    if (!matchingEntry) {
      continue
    }

    const direct = extractTextFromUnknown(matchingEntry[1], true, depth + 1)
    if (direct) {
      return direct
    }
  }

  for (const nestedValue of Object.values(objectValue)) {
    const nested = extractTextFromUnknown(nestedValue, false, depth + 1)
    if (nested) {
      return nested
    }
  }

  return null
}

const normalizePotentialText = (value: string): string | null => {
  const trimmed = value.trim()
  if (!trimmed) {
    return null
  }

  if (/^(true|false)$/i.test(trimmed)) {
    return null
  }

  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(trimmed)) {
    return null
  }

  return trimmed
}
