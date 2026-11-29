/**
 * runTurnStream — ciclo de turno de chat extraído de MainWindow.tsx sin
 * cambiar comportamiento (extracción 3/3; contrato documentado en
 * docs/turn-stream-contract.md). Framework-agnostic: todo el estado de React
 * llega como deps explícitas, lo que permite testear cancelación, cambio de
 * sesión, errores y consolidación con node:test sin DOM.
 *
 * Dos rutas mutuamente excluyentes: OpenAiCompatible (streaming por IPC,
 * sentence-TTS) y backend (cliente API con recuperación de sesión).
 */
import { SentenceTTSScheduler } from './sentenceTTS'
import { ApiRequestError, resolveDynamicString, type AriaApiClient } from './ariaApi'
import { bindConversationIdToMode, ensureModeConversation } from './modeConversations'
import { formatBackendStatus } from './backendSession'
import type { PromptMode } from './promptPolicy'
import type { Cue } from './sound'
import type { VoiceSynthesizeResult } from './runtimeBridge'

/** Forma estructural mínima de RuntimeConfigResult que el turno consume. */
export interface TurnRuntimeConfig {
  chat: { provider: string; model: string }
  voice: { enabled?: boolean; volume?: number }
}

export interface TurnStatsSnapshot {
  stt: number
  api: number
  p95: number
  tokens: number
  words: number
}

export interface TurnCounters {
  ok: number
  total: number
}

/** El foco del turno es un concepto de UI (TurnFocus en MessageStreamItem):
 *  el controlador solo lo copia de turnFocus() al draft, nunca lo inspecciona
 *  — por eso el draft es genérico y la UI instancia F = TurnFocus. */
export interface TurnMessageDraft<F = unknown> {
  role: 'ai'
  content: string
  time: string
  focus?: F
}

export interface TurnStreamDeps<F = unknown> {
  loadRuntimeConfig: () => Promise<TurnRuntimeConfig>
  activeMode: PromptMode
  operatorLabel: string
  /** turnFocusRef.current se lee al crear cada mensaje (por eso getter). */
  turnFocus: () => F | undefined
  play: (sound: Cue) => void
  nowClock: () => string

  addMessage: (msg: TurnMessageDraft<F>) => number
  appendMessageDelta: (id: number, delta: string) => void
  replaceMessageContent: (id: number, content: string) => void
  attachReplyMeta: (id: number | null, apiMs: number) => void
  attachMemoryFootprint: (id: number | null) => void

  setThinking: (v: boolean) => void
  setLiveThroughput: (v: number | null) => void
  setLastLatencyMs: (v: number) => void
  setStats: (fn: (prev: TurnStatsSnapshot) => TurnStatsSnapshot) => void
  setTurnStats: (fn: (prev: TurnCounters) => TurnCounters) => void
  setApiConnection: (v: 'connecting' | 'online' | 'offline') => void
  setApiStatusText: (v: string) => void
  setSpeakingMessageId: (v: number | null) => void
  setConversationId: (v: string) => void
  conversationIdRef: { current: string }

  /** El scheduler de TTS vive en un ref compartido con el barge-in: el
   *  controlador LO CREA por turno y el barge-in lo detiene desde fuera. */
  sentenceTTSRef: { current: SentenceTTSScheduler | null }
  synthesizeVoiceReply: (args: { text: string }) => Promise<VoiceSynthesizeResult>
  speakWithKivaVoice: (text: string, messageId?: number) => Promise<void>

  apiClientRef: { current: AriaApiClient | null }
  sessionIdRef: { current: string }
  initializeBackend: (forceRefresh?: boolean) => Promise<boolean>
  checkBackendSessionHealth: () => Promise<{ healthy: boolean; message?: string }>
  recoverConversationAfterDeletion: (client: AriaApiClient, sessionId: string) => Promise<boolean>

  /** Frontera del proveedor: se inyecta (no se importa) para poder mockear
   *  el streaming en tests sin window.ariaDesktop. */
  sendWithOpenAiProviderStreaming: (
    mode: PromptMode,
    prompt: string,
    onDelta: (delta: string) => void,
    abortSignal?: AbortSignal,
    chatMessageId?: number,
    imageBase64?: string,
  ) => Promise<string>
  consolidateTurn: (prompt: string, reply: string) => Promise<unknown>
}

export interface TurnStreamParams {
  prompt: string
  fallbackText: string
  signal?: AbortSignal
  allowRecovery?: boolean
  /** Captura adjunta con consentimiento: viaja SOLO en este turno y el
   *  llamador la retira al confirmar el envío. */
  imageBase64?: string
}

// ── helpers puros movidos desde MainWindow.tsx (verbatim) ──────────────────

export const messageWords = (value: string) => {
  return value.trim().split(/\s+/).filter(Boolean).length
}

export const messageTokens = (value: string) => {
  return Math.max(1, Math.ceil(value.length / 4))
}

export const looksLikeMissingSession = (error: unknown) => {
  if (error instanceof ApiRequestError) {
    if (error.statusCode === 404) {
      return true
    }

    return /session\s*not\s*found/i.test(error.body)
  }

  if (error instanceof Error) {
    return /session\s*not\s*found/i.test(error.message)
  }

  return false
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

export const resolveDynamicIdentifier = (
  payload: unknown,
  candidateKeys: readonly string[],
) => {
  const value = findFirstByKeys(payload, candidateKeys, 0)
  if (typeof value !== 'string') {
    return ''
  }

  return value.trim()
}

export const parseMessagePayloadMeta = (payload: unknown) => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      ok: null as boolean | null,
      replyText: '',
      errorText: '',
      conversationDeleted: false,
    }
  }

  const objectPayload = payload as Record<string, unknown>
  const ok = typeof objectPayload.ok === 'boolean' ? objectPayload.ok : null
  const replyText =
    resolveDynamicString(objectPayload, [
      'reply',
      'assistant_text',
      'answer',
      'output_text',
      'response',
      'text',
      'message',
      'content',
    ]) || ''
  const errorText =
    resolveDynamicString(objectPayload, ['error'])
    || resolveDynamicString(objectPayload, ['detail'])
    || ''

  return {
    ok,
    replyText,
    errorText,
    conversationDeleted:
      /conversation[_\s-]*deleted/i.test(errorText)
      || /conversation\s+has\s+been\s+deleted/i.test(errorText),
  }
}

// ── el ciclo del turno ─────────────────────────────────────────────────────

export const runTurnStream = async <F = unknown>(deps: TurnStreamDeps<F>, params: TurnStreamParams): Promise<void> => {
  const { prompt, fallbackText, signal, allowRecovery = true, imageBase64 } = params
  const startedAt = performance.now()
  const voiceSynth = async (text: string) => deps.synthesizeVoiceReply({ text })
  deps.setThinking(true)
  deps.setLiveThroughput(null)

  try {
    const runtime = await deps.loadRuntimeConfig()
    if (runtime.chat.provider === 'OpenAiCompatible') {
      // Streaming: primer token ~1-2s, sentenceTTS suena mientras llega el resto.
      // El scheduler ES la voz: speakWithKivaVoice NO se llama (evita doble audio).
      const createdId = deps.addMessage({ role: 'ai', content: '', time: deps.nowClock(), focus: deps.turnFocus() ?? undefined })
      deps.sentenceTTSRef.current?.stop()
      const voiceRuntime = (await deps.loadRuntimeConfig()).voice
      let finalText = ''
      if (voiceRuntime.enabled) {
        deps.sentenceTTSRef.current = new SentenceTTSScheduler(
          voiceSynth,
          Math.min(1, Math.max(0.1, voiceRuntime.volume || 1.0)),
          (state) => {
            if (state === 'speaking') deps.setSpeakingMessageId(createdId)
            else deps.setSpeakingMessageId(null)
          },
        )
        let streamedText = ''
        finalText = await deps.sendWithOpenAiProviderStreaming(deps.activeMode, prompt, (delta) => {
          streamedText += delta
          deps.appendMessageDelta(createdId, delta)
          deps.sentenceTTSRef.current?.feed(delta)
        }, signal, createdId, imageBase64)
        deps.sentenceTTSRef.current?.flush(finalText.slice(streamedText.length))
      } else {
        finalText = await deps.sendWithOpenAiProviderStreaming(deps.activeMode, prompt, (delta) => {
          deps.appendMessageDelta(createdId, delta)
        }, signal, createdId, imageBase64)
      }
      deps.play('seal')
      const apiMs = Math.max(1, Math.round(performance.now() - startedAt))
      deps.setLastLatencyMs(apiMs)
      deps.attachReplyMeta(createdId, apiMs)
      // Consolidación del turno también en la ruta OpenAiCompatible (antes
      // solo ocurría en el puente: los turnos no llegaban a L2).
      void deps.consolidateTurn(prompt, finalText).then(() => deps.attachMemoryFootprint(createdId))
      deps.setLiveThroughput(Math.round(messageTokens(finalText) / Math.max(apiMs / 1000, 0.001)))
      deps.setStats((prev) => ({
        ...prev,
        api: apiMs,
        p95: Math.max(prev.p95, apiMs),
        tokens: prev.tokens + messageTokens(finalText),
        words: prev.words + messageWords(finalText),
      }))
      deps.setTurnStats((prev) => ({ ok: prev.ok + 1, total: prev.total + 1 }))
      deps.setApiConnection('online')
      deps.setApiStatusText(`Chat · ${runtime.chat.model}`)
      return
    }
    if (!deps.apiClientRef.current || !deps.sessionIdRef.current) {
      const ready = await deps.initializeBackend()
      if (!ready) {
        throw new Error('No hay sesion activa en backend')
      }
    }

    const client = deps.apiClientRef.current
    const activeSessionId = deps.sessionIdRef.current
    if (!client || !activeSessionId) {
      throw new Error('No hay cliente API activo')
    }

    // Un chat remoto por modo: evita mezclar dominios en el contexto.
    // Si no se puede preparar, no enviamos al chat anterior por accidente.
    const modeConversationId = await ensureModeConversation(
      client,
      activeSessionId,
      deps.activeMode,
      deps.operatorLabel,
    )
    if (modeConversationId && modeConversationId !== deps.conversationIdRef.current) {
      deps.conversationIdRef.current = modeConversationId
      deps.setConversationId(modeConversationId)
    }

    // El watchdog ya corre en loop global; aqui lo hacemos no-bloqueante
    // para no sumar latencia extra antes de /message.
    void deps.checkBackendSessionHealth()
      .then((health) => {
        if (!health.healthy) {
          deps.setApiStatusText(health.message ?? '')
        }
      })
      .catch(() => {
        // No bloqueamos el envio por watchdog temporal.
      })

    let streamMessageId: number | null = null
    let streamedText = ''
    let streamStartedAt: number | null = null

    // Sentence-level TTS — genera audio por oración durante el streaming.
    // La primera oración suena mientras el resto del texto sigue llegando.
    // Solo con la voz HABILITADA: sin gate, el scheduler pedía síntesis
    // aunque la voz estuviera apagada.
    deps.sentenceTTSRef.current?.stop()
    if (runtime.voice?.enabled) {
      deps.sentenceTTSRef.current = new SentenceTTSScheduler(
        voiceSynth,
        Math.min(1, Math.max(0.1, runtime.voice?.volume || 1.0)),
        (state) => {
          if (state === 'speaking') deps.setSpeakingMessageId(streamMessageId ?? -1)
          else deps.setSpeakingMessageId(null)
        },
      )
    } else {
      deps.sentenceTTSRef.current = null
    }
    const sentenceTTS = deps.sentenceTTSRef.current

    const response = await client.sendMessageStreaming(
      activeSessionId,
      {
        text: prompt,
        auto_recover: false,
      },
      {
        onTextDelta: (deltaText) => {
          if (!deltaText) {
            return
          }

          if (streamStartedAt === null) {
            streamStartedAt = performance.now()
          }
          if (!streamMessageId) {
            streamMessageId = deps.addMessage({ role: 'ai', content: '', time: deps.nowClock(), focus: deps.turnFocus() ?? undefined })
            deps.play('seal')
          }

          streamedText += deltaText
          deps.appendMessageDelta(streamMessageId, deltaText)
          sentenceTTS?.feed(deltaText)
          const elapsedSeconds = Math.max((performance.now() - streamStartedAt) / 1000, 0.001)
          deps.setLiveThroughput(Math.round(messageTokens(streamedText) / elapsedSeconds))
        },
      },
      signal,
    )

    const payloadMeta = parseMessagePayloadMeta(response.response)

    // conversation/init no da id: se asigna en el primer /message.
    // Bindeamos aca el id real al modo que iniciamos el chat.
    const boundConversationId = resolveDynamicIdentifier(response.response, [
      'conversation_id',
      'conversationId',
    ])

    if (boundConversationId) {
      const boundMode = bindConversationIdToMode(
        boundConversationId,
        client,
        activeSessionId,
        deps.activeMode,
        deps.operatorLabel,
      )

      if (boundConversationId !== deps.conversationIdRef.current) {
        deps.conversationIdRef.current = boundConversationId
        deps.setConversationId(boundConversationId)
      }

      if (boundMode) {
        deps.setApiStatusText(`Chat de modo listo: ${boundMode}`)
      }
    }

    if (allowRecovery && payloadMeta.conversationDeleted) {
      console.warn(
        `[MainWindow] /message respondio conversation_deleted. Reintentando una vez con sesion refrescada. error=${payloadMeta.errorText}`,
      )

      deps.setApiStatusText('Conversacion eliminada detectada. Recuperando y reintentando...')
      const recovered = await deps.recoverConversationAfterDeletion(client, activeSessionId)
      if (recovered) {
        await runTurnStream(deps, { prompt, fallbackText, signal, allowRecovery: false })
        return
      }
    }

    const backendText = response.text || payloadMeta.replyText || ''
    if (!backendText) {
      const reason = payloadMeta.errorText || 'respuesta vacia del backend'

      if (allowRecovery) {
        console.warn(
          `[MainWindow] /message sin texto util. Reintentando una vez tras refresh de sesion. reason=${reason}`,
        )

        deps.setApiStatusText('API devolvio respuesta vacia. Reintentando una vez...')
        deps.setApiConnection('connecting')

        const recovered = await deps.initializeBackend(true)
        if (recovered) {
          await runTurnStream(deps, { prompt, fallbackText, signal, allowRecovery: false })
          return
        }
      }

      throw new Error(`API sin respuesta util: ${reason}`)
    }

    const finalText = backendText
    deps.sentenceTTSRef.current?.flush(finalText.slice(streamedText.length))
    if (!streamMessageId) {
      const createdId = deps.addMessage({ role: 'ai', content: finalText, time: deps.nowClock(), focus: deps.turnFocus() ?? undefined })
      deps.play('seal')
      if (runtime.voice?.enabled) {
        void deps.speakWithKivaVoice(finalText, createdId)
      }
    } else if (!streamedText) {
      deps.replaceMessageContent(streamMessageId, finalText)
    } else if (finalText.startsWith(streamedText) && finalText.length > streamedText.length) {
      deps.appendMessageDelta(streamMessageId, finalText.slice(streamedText.length))
    } else if (finalText !== streamedText) {
      deps.replaceMessageContent(streamMessageId, finalText)
    }

    // El gemelo recuerda: consolidacion episodica del turno (puente) y
    // huella de memoria real para el inspector del turno.
    void deps.consolidateTurn(prompt, finalText).then(() => deps.attachMemoryFootprint(streamMessageId))

    if (!response.text && payloadMeta.ok === false && payloadMeta.errorText) {
      console.warn(
        `[MainWindow] /message devolvio ok=false sin texto util. error=${payloadMeta.errorText}`,
      )
    }

    const apiMs = Math.max(1, Math.round(performance.now() - startedAt))
    deps.setLastLatencyMs(apiMs)
    deps.attachReplyMeta(streamMessageId, apiMs)
    if (!streamMessageId) {
      deps.setLiveThroughput(Math.round(messageTokens(finalText) / Math.max(apiMs / 1000, 0.001)))
    }
    deps.setStats((prev) => ({
      ...prev,
      api: apiMs,
      p95: Math.max(prev.p95, apiMs),
      tokens: prev.tokens + messageTokens(finalText),
      words: prev.words + messageWords(finalText),
    }))

    deps.setTurnStats((prev) => ({ ok: prev.ok + 1, total: prev.total + 1 }))
    deps.setApiConnection('online')
    deps.setApiStatusText(
      formatBackendStatus(activeSessionId, deps.conversationIdRef.current),
    )
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return
    }

    if (allowRecovery && looksLikeMissingSession(error)) {
      const recovered = await deps.initializeBackend(true)
      if (recovered) {
        await runTurnStream(deps, { prompt, fallbackText, signal, allowRecovery: false })
        return
      }
    }

    // Con OpenAiCompatible NO hay fallback silencioso: mostrar el error real
    // para diagnosticar (401/404/modelo/timeout) en vez de un mock generico.
    const runtimeNow = await deps.loadRuntimeConfig().catch(() => null)
    if (runtimeNow?.chat.provider === 'OpenAiCompatible') {
      const detail = error instanceof Error ? error.message : String(error)
      deps.setTurnStats((prev) => ({ ok: prev.ok, total: prev.total + 1 }))
      deps.addMessage({ role: 'ai', content: `No pude responder con ${runtimeNow.chat.model}: ${detail}`, time: deps.nowClock() })
      deps.setApiConnection('offline')
      deps.setApiStatusText(`Chat no disponible: ${detail}`)
      return
    }

    deps.setTurnStats((prev) => ({ ok: prev.ok, total: prev.total + 1 }))
    deps.addMessage({ role: 'ai', content: fallbackText, time: deps.nowClock(), focus: deps.turnFocus() ?? undefined })
    deps.play('seal')
    deps.setLiveThroughput(null)
    deps.setStats((prev) => ({
      ...prev,
      tokens: prev.tokens + messageTokens(fallbackText),
      words: prev.words + messageWords(fallbackText),
    }))
    deps.setApiConnection('offline')
    deps.setApiStatusText(
      `Error de API: ${error instanceof Error ? error.message : String(error)}. Fallback temporal.`,
    )
  } finally {
    deps.setThinking(false)
  }
}
