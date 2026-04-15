import { AriaApiClient, resolveDynamicString } from './ariaApi'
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
  const initialPayload = await backend.client.getSessionWatchdog(
    backend.sessionId,
    options.warnBeforeSeconds,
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
      await backend.client.listConversations(
        backend.sessionId,
        {
          limit: 1,
          offset: 0,
          includeArchived: false,
          autoRecover: true,
        },
      )
    } catch {
      // Keep going; second watchdog read will decide final status.
    }

    const recoveredPayload = await backend.client.getSessionWatchdog(
      backend.sessionId,
      options.warnBeforeSeconds,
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
      resolveDynamicString(created, ['conversation_id', 'conversationId', 'id']) || ''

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

const buildBackendSession = async (): Promise<BackendSessionState> => {
  const runtime = await loadRuntimeConfig()
  const client = new AriaApiClient(runtime.config)

  const health = await client.getHealth()
  if (!health.ok) {
    throw new Error('Endpoint /health reporta ok=false')
  }

  let sessions = await client.listSessions()
  let sessionId = sessions.sessions[0] || ''

  if (!sessionId && runtime.config.autoImportBundleOnEmptySessions) {
    const bundle = await loadSessionBundle(runtime.config.sessionBundlePath)
    if (bundle) {
      try {
        const imported = await client.importSessionBundle({
          bundle,
          strict_check: runtime.config.sessionImportStrictCheck,
        })

        sessionId =
          resolveDynamicString(imported, ['session_id', 'sessionId', 'id']) || ''
      } catch {
        // If import fails, continue to bootstrap fallback.
      }
    }
  }

  if (!sessionId) {
    try {
      const bootstrapped = await client.bootstrapSession({
        capture_file: runtime.config.bootstrapCaptureFile,
        refresh_sentinel: true,
        refresh_conduit: true,
        allow_mode_fallback: true,
        strict_check: runtime.config.sessionImportStrictCheck,
      })

      sessionId =
        resolveDynamicString(bootstrapped, ['session_id', 'sessionId', 'id']) || ''
    } catch {
      // Final retry by listing sessions again.
    }
  }

  if (!sessionId) {
    sessions = await client.listSessions()
    sessionId = sessions.sessions[0] || ''
  }

  if (!sessionId) {
    throw new Error('API conectada pero sessions=0')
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
