import { ApiRequestError, AriaApiClient } from './ariaApi'
import {
  DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS,
  loadRuntimeConfig,
  type RuntimeConfigResult,
  type SessionHealthRuntimeOptions,
} from './runtimeBridge'

export interface BackendSessionState {
  runtime: RuntimeConfigResult
  client: AriaApiClient
  sessionId: string
  conversationId: string
}

export type BackendWatchdogState = 'idle' | 'healthy' | 'degraded' | 'recovering' | 'error'

export interface BackendWatchdogSnapshot {
  state: BackendWatchdogState
  message: string
  bearerSecondsLeft: number | null
  checkedAt: number | null
}

interface WatchdogCheckResult {
  healthy: boolean
  recovered: boolean
  recoveryAttempted: boolean
  bearerSecondsLeft: number | null
  message: string
}

let cachedBackendSession: BackendSessionState | null = null
let initializingBackendSession: Promise<BackendSessionState> | null = null
let watchdogTimer: number | null = null
let watchdogTickInFlight = false
const watchdogListeners = new Set<(snapshot: BackendWatchdogSnapshot) => void>()
const WATCHDOG_WARN_BEFORE_SECONDS = 900
let watchdogSnapshot: BackendWatchdogSnapshot = {
  state: 'idle',
  message: 'Watchdog inactivo',
  bearerSecondsLeft: null,
  checkedAt: null,
}

const notifyWatchdogSnapshot = () => {
  for (const listener of watchdogListeners) {
    listener(watchdogSnapshot)
  }
}

const updateWatchdogSnapshot = (next: Partial<BackendWatchdogSnapshot>) => {
  watchdogSnapshot = {
    ...watchdogSnapshot,
    ...next,
  }
  notifyWatchdogSnapshot()
}

const resetWatchdogSnapshot = () => {
  watchdogSnapshot = {
    state: 'idle',
    message: 'Watchdog inactivo',
    bearerSecondsLeft: null,
    checkedAt: null,
  }
  notifyWatchdogSnapshot()
}

const getSessionHealthOptions = (runtime: RuntimeConfigResult): SessionHealthRuntimeOptions => {
  return runtime.sessionHealth ?? DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS
}

const evaluateWatchdogPayload = (
  rawWatchdog: Record<string, unknown> | undefined,
  options: SessionHealthRuntimeOptions,
) => {
  const watchdog = rawWatchdog ?? {}
  const rawSeconds = Number(watchdog.bearer_seconds_left)
  const bearerSecondsLeft = Number.isFinite(rawSeconds)
    ? Math.max(0, Math.trunc(rawSeconds))
    : null

  const bearerExpired = Boolean(watchdog.bearer_expired)
  const recommendRecapture = Boolean(watchdog.recommend_recapture)
  const missingHeaders = Array.isArray(watchdog.missing_headers)
    ? watchdog.missing_headers.filter((item): item is string => typeof item === 'string')
    : []
  const warnings = Array.isArray(watchdog.warnings)
    ? watchdog.warnings.filter((item): item is string => typeof item === 'string')
    : []

  let healthy = !bearerExpired && !recommendRecapture && missingHeaders.length === 0

  if (bearerSecondsLeft !== null && bearerSecondsLeft < options.minHealthySecondsLeft) {
    healthy = false
  }

  let message = healthy
    ? `Watchdog OK (${bearerSecondsLeft ?? '--'}s)`
    : `Watchdog degradado (${bearerSecondsLeft ?? '--'}s)`

  if (warnings.length > 0) {
    message = `${message} · ${warnings[0]}`
  }

  if (!healthy && missingHeaders.length > 0) {
    message = `${message} · headers faltantes`
  }

  return {
    healthy,
    bearerSecondsLeft,
    message,
  }
}

const runWatchdogCheck = async (
  backend: BackendSessionState,
  options: SessionHealthRuntimeOptions,
  triggerRecovery: boolean,
) => {
  const normalizedSessionId = backend.sessionId.trim()
  if (!normalizedSessionId) {
    return {
      healthy: false,
      recovered: false,
      recoveryAttempted: false,
      bearerSecondsLeft: null,
      message: 'session_id vacio: se omite watchdog',
    } satisfies WatchdogCheckResult
  }

  const initialPayload = await backend.client.getSessionWatchdog(
    normalizedSessionId,
    WATCHDOG_WARN_BEFORE_SECONDS,
  )

  let evaluated = evaluateWatchdogPayload(
    initialPayload.watchdog as Record<string, unknown> | undefined,
    options,
  )

  let recovered = false
  let recoveryAttempted = false

  if (!evaluated.healthy && triggerRecovery && options.autoRecover) {
    recoveryAttempted = true
    updateWatchdogSnapshot({
      state: 'recovering',
      message: 'Watchdog recover en progreso...',
      bearerSecondsLeft: evaluated.bearerSecondsLeft,
      checkedAt: Date.now(),
    })

    try {
      await backend.client.recoverSession(normalizedSessionId, {
        require_backend_api: false,
      })
    } catch {
      // Fallback para backend legacy o recovery parcial.
      await backend.client.listConversations(
        normalizedSessionId,
        {
          limit: 1,
          offset: 0,
          includeArchived: false,
          autoRecover: true,
        },
      )
    }

    const recoveredPayload = await backend.client.getSessionWatchdog(
      normalizedSessionId,
      WATCHDOG_WARN_BEFORE_SECONDS,
    )

    evaluated = evaluateWatchdogPayload(
      recoveredPayload.watchdog as Record<string, unknown> | undefined,
      options,
    )

    recovered = evaluated.healthy
  }

  return {
    healthy: evaluated.healthy,
    recovered,
    recoveryAttempted,
    bearerSecondsLeft: evaluated.bearerSecondsLeft,
    message: recovered
      ? `Watchdog recover OK (${evaluated.bearerSecondsLeft ?? '--'}s)`
      : evaluated.message,
  } satisfies WatchdogCheckResult
}

const applyWatchdogCheckResult = (result: WatchdogCheckResult) => {
  updateWatchdogSnapshot({
    state: result.healthy ? 'healthy' : 'degraded',
    message: result.message,
    bearerSecondsLeft: result.bearerSecondsLeft,
    checkedAt: Date.now(),
  })
}

const stopWatchdogLoop = (resetSnapshot = false) => {
  if (watchdogTimer !== null) {
    window.clearInterval(watchdogTimer)
    watchdogTimer = null
  }

  watchdogTickInFlight = false

  if (resetSnapshot) {
    resetWatchdogSnapshot()
  }
}

const runWatchdogTick = async () => {
  if (watchdogTickInFlight || !cachedBackendSession) {
    return
  }

  watchdogTickInFlight = true

  try {
    const options = getSessionHealthOptions(cachedBackendSession.runtime)
    const result = await runWatchdogCheck(cachedBackendSession, options, true)
    applyWatchdogCheckResult(result)
  } catch (error) {
    updateWatchdogSnapshot({
      state: 'error',
      message: error instanceof Error ? `Watchdog error: ${error.message}` : 'Watchdog error temporal',
      checkedAt: Date.now(),
    })
  } finally {
    watchdogTickInFlight = false
  }
}

const ensureWatchdogLoop = (backend: BackendSessionState) => {
  if (watchdogTimer !== null) {
    return
  }

  const options = getSessionHealthOptions(backend.runtime)
  const intervalSeconds = Math.max(15, options.checkIntervalSeconds)

  updateWatchdogSnapshot({
    state: 'healthy',
    message: 'Watchdog activo',
    checkedAt: Date.now(),
  })

  watchdogTimer = window.setInterval(() => {
    void runWatchdogTick()
  }, intervalSeconds * 1000)

  void runWatchdogTick()
}

const ensureConversation = async (client: AriaApiClient, sessionId: string) => {
  try {
    const listed = await client.listConversations(sessionId, {
      limit: 1,
      offset: 0,
      includeArchived: false,
      autoRecover: true,
    })

    const existing = listed.items[0]?.id
    if (existing) {
      return existing
    }
  } catch {
    // Continue to create a new conversation as fallback.
  }

  try {
    const created = await client.startNewConversation(sessionId, true)
    const createdConversation =
      resolveDynamicIdentifier(created, ['conversation_id', 'conversationId', 'id'])

    if (createdConversation) {
      return createdConversation
    }
  } catch {
    // Final retry by listing again.
  }

  try {
    const listedAfterCreate = await client.listConversations(sessionId, {
      limit: 1,
      offset: 0,
      includeArchived: false,
      autoRecover: true,
    })

    return listedAfterCreate.items[0]?.id || ''
  } catch {
    return ''
  }
}

const coerceBoolean = (value: unknown): boolean | null => {
  if (typeof value === 'boolean') {
    return value
  }

  if (typeof value === 'number') {
    return value !== 0
  }

  if (typeof value === 'string') {
    const lowered = value.trim().toLowerCase()
    if (lowered === 'true') {
      return true
    }

    if (lowered === 'false') {
      return false
    }
  }

  return null
}

const findFirstByKeys = (
  value: unknown,
  candidateKeys: readonly string[],
  depth: number,
): unknown => {
  if (depth > 10 || !value || typeof value !== 'object') {
    return undefined
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const nested = findFirstByKeys(item, candidateKeys, depth + 1)
      if (typeof nested !== 'undefined') {
        return nested
      }
    }

    return undefined
  }

  const objectValue = value as Record<string, unknown>

  for (const key of candidateKeys) {
    const matchingEntry = Object.entries(objectValue).find(([entryKey]) =>
      entryKey.localeCompare(key, undefined, { sensitivity: 'accent' }) === 0,
    )

    if (matchingEntry) {
      return matchingEntry[1]
    }
  }

  for (const nestedValue of Object.values(objectValue)) {
    const nested = findFirstByKeys(nestedValue, candidateKeys, depth + 1)
    if (typeof nested !== 'undefined') {
      return nested
    }
  }

  return undefined
}

const resolveDynamicBoolean = (
  payload: unknown,
  candidateKeys: readonly string[],
): boolean | null => {
  const value = findFirstByKeys(payload, candidateKeys, 0)
  return coerceBoolean(value)
}

const resolveDynamicIdentifier = (
  payload: unknown,
  candidateKeys: readonly string[],
) => {
  const value = findFirstByKeys(payload, candidateKeys, 0)
  if (typeof value !== 'string') {
    return ''
  }

  return value.trim()
}

const resolveSessionIdFromInitPayload = (payload: unknown) => {
  return resolveDynamicIdentifier(payload, ['session_id'])
}

const extractApiErrorDetail = (body: string) => {
  if (!body) {
    return ''
  }

  try {
    const parsed = JSON.parse(body) as Record<string, unknown>
    const detail = parsed.detail
    if (typeof detail === 'string') {
      return detail
    }

    if (typeof detail !== 'undefined') {
      return JSON.stringify(detail)
    }

    return ''
  } catch {
    return ''
  }
}

const logSessionInitError = (context: string, error: unknown) => {
  if (error instanceof ApiRequestError) {
    const detail = extractApiErrorDetail(error.body)
    const detailSuffix = detail ? ` | detail=${detail}` : ''
    console.error(
      `[backendSession] ${context} fallo HTTP ${error.statusCode}${detailSuffix} | body=${error.body || '(vacio)'}`,
    )
    return
  }

  if (error instanceof Error) {
    console.error(`[backendSession] ${context} fallo: ${error.message}`)
    return
  }

  console.error(`[backendSession] ${context} fallo`, error)
}

const isRouteNotFoundDetail = (detail: string) => {
  return detail.trim().localeCompare('Not Found', undefined, { sensitivity: 'accent' }) === 0
}

const isSessionNotFoundDetail = (detail: string, body: string) => {
  if (/session\s*not\s*found/i.test(detail)) {
    return true
  }

  return /session\s*not\s*found/i.test(body)
}

const isWatchdogRouteMalformedError = (error: unknown) => {
  if (!(error instanceof ApiRequestError) || error.statusCode !== 404) {
    return false
  }

  const detail = extractApiErrorDetail(error.body)
  return isRouteNotFoundDetail(detail)
}

const isWatchdogSessionMissingError = (error: unknown) => {
  if (!(error instanceof ApiRequestError) || error.statusCode !== 404) {
    return false
  }

  const detail = extractApiErrorDetail(error.body)
  return isSessionNotFoundDetail(detail, error.body)
}

const buildBackendSession = async (): Promise<BackendSessionState> => {
  const runtime = await loadRuntimeConfig()
  const client = new AriaApiClient(runtime.config)
  const bootstrapCaptureFile =
    runtime.config.bootstrapCaptureFile?.trim() || 'capture.ndjson'

  const health = await client.getHealth()
  if (!health.ok) {
    throw new Error('Endpoint /health reporta ok=false')
  }

  let sessions = await client.listSessions()
  let sessionId = (sessions.sessions[0] || '').trim()
  let relaxedInitUsed = false
  let relaxedInitCheckOk: boolean | null = null

  if (!sessionId && runtime.config.autoImportBundleOnEmptySessions) {
    const bundle = await loadSessionBundle(runtime.config.sessionBundlePath)
    if (bundle) {
      const primaryStrictCheck = runtime.config.sessionImportStrictCheck

      const tryImportBundle = async (strictCheck: boolean) => {
        const imported = await client.importSessionBundle({
          bundle,
          strict_check: strictCheck,
        })

        const importedSessionId = resolveSessionIdFromInitPayload(imported)

        if (!importedSessionId) {
          return ''
        }

        sessionId = importedSessionId
        if (!strictCheck) {
          relaxedInitUsed = true
          relaxedInitCheckOk = resolveDynamicBoolean(imported, ['check_ok', 'checkOk'])
        }

        return importedSessionId
      }

      try {
        await tryImportBundle(primaryStrictCheck)
      } catch (error) {
        logSessionInitError(
          `Import de bundle (strict_check=${String(primaryStrictCheck)})`,
          error,
        )
      }

      if (!sessionId && primaryStrictCheck !== false) {
        try {
          await tryImportBundle(false)
        } catch (error) {
          logSessionInitError('Import de bundle diagnostico (strict_check=false)', error)
        }
      }
    }
  }

  if (!sessionId) {
    const primaryStrictCheck = runtime.config.sessionImportStrictCheck

    const tryBootstrap = async (strictCheck: boolean) => {
      const bootstrapped = await client.bootstrapSession({
        capture_file: bootstrapCaptureFile,
        refresh_sentinel: true,
        refresh_conduit: true,
        allow_mode_fallback: true,
        strict_check: strictCheck,
      })

      const bootstrappedSessionId = resolveSessionIdFromInitPayload(bootstrapped)

      if (!bootstrappedSessionId) {
        return ''
      }

      sessionId = bootstrappedSessionId
      if (!strictCheck) {
        relaxedInitUsed = true
        relaxedInitCheckOk = resolveDynamicBoolean(bootstrapped, ['check_ok', 'checkOk'])
      }

      return bootstrappedSessionId
    }

    try {
      await tryBootstrap(primaryStrictCheck)
    } catch (error) {
      logSessionInitError(
        `Bootstrap de sesion (strict_check=${String(primaryStrictCheck)})`,
        error,
      )
    }

    if (!sessionId && primaryStrictCheck !== false) {
      try {
        await tryBootstrap(false)
      } catch (error) {
        logSessionInitError('Bootstrap diagnostico (strict_check=false)', error)
      }
    }
  }

  if (!sessionId) {
    sessions = await client.listSessions()
    sessionId = (sessions.sessions[0] || '').trim()
  }

  if (!sessionId) {
    throw new Error('API conectada pero sessions=0')
  }

  if (relaxedInitUsed && relaxedInitCheckOk === false) {
    console.warn(
      '[backendSession] La sesion se creo con strict_check=false pero check_ok=false. Ejecutando recover antes de /message.',
    )

    try {
      await client.recoverSession(sessionId, {
        require_backend_api: false,
      })
    } catch (error) {
      logSessionInitError('Recover posterior a strict_check=false (check_ok=false)', error)
    }

    try {
      const watchdog = await client.getSessionWatchdog(
        sessionId,
        WATCHDOG_WARN_BEFORE_SECONDS,
      )

      if (
        watchdog.watchdog.bearer_expired ||
        watchdog.watchdog.recommend_recapture
      ) {
        console.warn(
          '[backendSession] La sesion continua degradada tras recover. Se recomienda recapturar flujo/cookies antes de usar /message.',
        )
      }
    } catch (error) {
      logSessionInitError('Validacion watchdog tras recover diagnostico', error)
    }
  }

  const conversationId = await ensureConversation(client, sessionId)

  return {
    runtime,
    client,
    sessionId,
    conversationId,
  }
}

export const getCachedBackendSession = () => {
  return cachedBackendSession
}

export const getBackendWatchdogSnapshot = () => {
  return watchdogSnapshot
}

export const subscribeBackendWatchdog = (
  listener: (snapshot: BackendWatchdogSnapshot) => void,
) => {
  watchdogListeners.add(listener)
  listener(watchdogSnapshot)

  return () => {
    watchdogListeners.delete(listener)
  }
}

export const checkBackendSessionHealth = async () => {
  if (!cachedBackendSession) {
    return {
      healthy: true,
      recovered: false,
      recoveryAttempted: false,
      bearerSecondsLeft: null,
      message: 'Watchdog sin sesion activa',
    } satisfies WatchdogCheckResult
  }

  try {
    const options = getSessionHealthOptions(cachedBackendSession.runtime)
    const result = await runWatchdogCheck(cachedBackendSession, options, true)
    applyWatchdogCheckResult(result)
    return result
  } catch (error) {
    if (isWatchdogRouteMalformedError(error)) {
      const detail = error instanceof ApiRequestError ? extractApiErrorDetail(error.body) : ''
      const message = `Watchdog 404: ruta mal construida (${detail || 'Not Found'})`
      updateWatchdogSnapshot({
        state: 'error',
        message,
        checkedAt: Date.now(),
      })

      return {
        healthy: false,
        recovered: false,
        recoveryAttempted: false,
        bearerSecondsLeft: null,
        message,
      } satisfies WatchdogCheckResult
    }

    if (isWatchdogSessionMissingError(error)) {
      try {
        const sessions = await cachedBackendSession.client.listSessions()
        const availableSessions = sessions.sessions
          .filter((entry): entry is string => typeof entry === 'string')
          .map((entry) => entry.trim())
          .filter((entry) => entry.length > 0)

        if (availableSessions.length === 0) {
          console.warn(
            '[backendSession] /sessions count=0 tras Session not found. Reimportando y reemplazando session_id...',
          )

          const refreshed = await ensureBackendSession(true)
          const options = getSessionHealthOptions(refreshed.runtime)
          const recoveredResult = await runWatchdogCheck(refreshed, options, true)
          applyWatchdogCheckResult(recoveredResult)
          return recoveredResult
        }

        const replacementSessionId = availableSessions[0]
        if (replacementSessionId && replacementSessionId !== cachedBackendSession.sessionId) {
          const replacementConversationId = await ensureConversation(
            cachedBackendSession.client,
            replacementSessionId,
          )

          cachedBackendSession = {
            ...cachedBackendSession,
            sessionId: replacementSessionId,
            conversationId: replacementConversationId,
          }

          const options = getSessionHealthOptions(cachedBackendSession.runtime)
          const recoveredResult = await runWatchdogCheck(cachedBackendSession, options, true)
          applyWatchdogCheckResult(recoveredResult)
          return recoveredResult
        }
      } catch (recoveryError) {
        logSessionInitError('Reconexion tras Session not found en watchdog', recoveryError)
      }
    }

    const message = error instanceof Error ? `Watchdog error: ${error.message}` : 'Watchdog error temporal'
    updateWatchdogSnapshot({
      state: 'error',
      message,
      checkedAt: Date.now(),
    })

    return {
      healthy: false,
      recovered: false,
      recoveryAttempted: false,
      bearerSecondsLeft: null,
      message,
    } satisfies WatchdogCheckResult
  }
}

export const resetCachedBackendSession = () => {
  cachedBackendSession = null
  stopWatchdogLoop(true)
}

export const ensureBackendSession = async (forceRefresh = false) => {
  if (forceRefresh) {
    resetCachedBackendSession()
  }

  if (cachedBackendSession) {
    ensureWatchdogLoop(cachedBackendSession)
    return cachedBackendSession
  }

  if (initializingBackendSession && !forceRefresh) {
    return initializingBackendSession
  }

  const pending = buildBackendSession()
  initializingBackendSession = pending

  try {
    const ready = await pending
    cachedBackendSession = ready
    ensureWatchdogLoop(ready)
    return ready
  } finally {
    if (initializingBackendSession === pending) {
      initializingBackendSession = null
    }
  }
}

export const formatBackendStatus = (sessionId: string, conversationId: string) => {
  const pieces = ['API conectada']

  if (sessionId) {
    pieces.push(`sesion ${sessionId.slice(0, 8)}`)
  }

  if (conversationId) {
    pieces.push(`conv ${conversationId.slice(0, 8)}`)
  }

  return pieces.join(' · ')
}

const loadSessionBundle = async (bundlePath?: string) => {
  if (!window.ariaDesktop) {
    return null
  }

  try {
    return await window.ariaDesktop.loadSessionBundle(bundlePath)
  } catch {
    return null
  }
}
