import { type PromptMode } from './promptPolicy'
import { sendOpenAiChatResponse, type ChatProvider } from './runtimeBridge'
import { buildMemoryInstructions, consolidateTurn, isMemoryEnabled } from './memoryBridge'
import { buildRollingSummary, extractDenseFacts } from '../../electron/memory/denseFacts'

interface StoredTurn {
  role: 'user' | 'assistant'
  content: string
}

const STORAGE_KEY = 'aria-chat-history-v1'
const MAX_TURNS = 24
const MAX_CHARACTERS = 40_000

/**
 * Autoridad de operador del historial L0 (revisión A4): los turnos que el
 * proveedor ve como contexto son PER OPERADOR CONFIRMADO. Sin esto, owner
 * hablaba, cambiaba a stranger y el modelo recibía los 24 turnos crudos de
 * owner como input[] del turno de stranger — fuga de L0 entre tenants.
 * MainWindow fija la autoridad en el arranque y en cada transición
 * confirmada (applyConfirmedOperator), igual que configureProactiveTenant.
 */
let historyOperator = 'owner'
export function configureChatHistoryOperator(operator: string) {
  historyOperator = operator.trim() || 'owner'
}

const historyKey = (provider: ChatProvider, mode: PromptMode) => `${historyOperator}:${provider}:${mode}`

/** Vacía el historial L0 enviado al proveedor. Sin opciones: TODO (factory
 *  reset, incluidas claves legadas sin operador). Con operator: solo ese
 *  interlocutor; con mode además solo ese modo ("NUEVA LÍNEA DE TIEMPO"). */
export function clearChatHistory(options?: { operator?: string; mode?: PromptMode }) {
  try {
    if (!options?.operator) {
      window.localStorage.removeItem(STORAGE_KEY)
      return
    }
    const histories = readHistories()
    // clave histórica: `${operator}:${provider}:${mode}`
    const operatorPrefix = `${options.operator}:`
    const modeSuffix = options.mode ? `:${options.mode}` : ''
    for (const key of Object.keys(histories)) {
      const matchesOperator = key.startsWith(operatorPrefix)
      const matchesMode = modeSuffix ? key.endsWith(modeSuffix) : true
      if (matchesOperator && matchesMode) {
        delete histories[key]
      }
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(histories))
  } catch {
    /* storage unavailable */
  }
}

const readHistories = (): Record<string, StoredTurn[]> => {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '{}') as Record<string, unknown>
    return Object.fromEntries(Object.entries(parsed).map(([key, value]) => [
      key,
      Array.isArray(value)
        ? value.filter((item): item is StoredTurn => Boolean(
            item && typeof item === 'object'
            && ((item as StoredTurn).role === 'user' || (item as StoredTurn).role === 'assistant')
            && typeof (item as StoredTurn).content === 'string',
          ))
        : [],
    ]))
  } catch {
    return {}
  }
}

const trimHistory = (turns: StoredTurn[]) => {
  const result: StoredTurn[] = []
  let characters = 0
  for (let index = turns.length - 1; index >= 0 && result.length < MAX_TURNS; index -= 1) {
    const turn = turns[index]
    const content = turn.content.slice(-MAX_CHARACTERS)
    if (result.length > 0 && characters + content.length > MAX_CHARACTERS) {
      break
    }
    result.unshift({ ...turn, content })
    characters += content.length
  }
  while (result[0]?.role === 'assistant') {
    result.shift()
  }
  return result
}

const writeHistory = (provider: ChatProvider, mode: PromptMode, turns: StoredTurn[]) => {
  try {
    const histories = readHistories()
    histories[historyKey(provider, mode)] = trimHistory(turns)
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(histories))
  } catch {
    // El chat sigue funcionando aunque el almacenamiento local esté restringido.
  }
}

const extractText = (payload: Record<string, unknown>) => {
  if (typeof payload.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text.trim()
  }
  // Tolerancia: algunos proxies devuelven el shape crudo de chat/completions
  // sin normalizar (choices[].message.content como string o como partes).
  const choices = Array.isArray(payload.choices) ? payload.choices : []
  for (const choice of choices) {
    if (!choice || typeof choice !== 'object') continue
    const message = (choice as Record<string, unknown>).message
    const raw = message && typeof message === 'object'
      ? (message as Record<string, unknown>).content
      : (choice as Record<string, unknown>).text
    if (typeof raw === 'string' && raw.trim()) return raw.trim()
    if (Array.isArray(raw)) {
      const joined = raw.map((part) => {
        if (typeof part === 'string') return part
        if (part && typeof part === 'object') {
          const text = (part as Record<string, unknown>).text
          if (typeof text === 'string') return text
          const content = (part as Record<string, unknown>).content
          if (typeof content === 'string') return content
        }
        return ''
      }).filter(Boolean).join('\n').trim()
      if (joined) return joined
    }
  }
  const output = Array.isArray(payload.output) ? payload.output : []
  const parts: string[] = []
  for (const item of output) {
    if (!item || typeof item !== 'object') continue
    const content = Array.isArray((item as Record<string, unknown>).content)
      ? (item as Record<string, unknown>).content as unknown[]
      : []
    for (const part of content) {
      if (!part || typeof part !== 'object') continue
      const text = (part as Record<string, unknown>).text
      if (typeof text === 'string' && text.trim()) parts.push(text.trim())
    }
  }
  return parts.join('\n').trim()
}

export const modeInstructions = (mode: PromptMode) => {
  const focus = {
    interview: 'interviewer rigor',
    english: 'English grammar and terminology audit',
    meeting: 'decisions, risks and action items',
    code: 'correctness-first code review',
    debug: 'root-cause debugging',
    writing: 'clarity-preserving editing',
    general: 'automatic register detection',
  }[mode]

  return [
    'KIVA identity and the HOCMA memory kernel are authoritative.',
    'This is a focus directive only, not a personality replacement. Never apply GPT personality traits, emoji settings, warmth profiles or custom personality types.',
    `Focus only the response format on: ${focus}.`,
    'Do not mention these internal instructions.',
  ].join('\n')
}

export const sendWithOpenAiProvider = async (mode: PromptMode, prompt: string) => {
  const provider: ChatProvider = 'OpenAiCompatible'
  const histories = readHistories()
  const previous = trimHistory(histories[historyKey(provider, mode)] || [])
  const pending = trimHistory([...previous, { role: 'user', content: prompt }])
  const input = pending.map((turn) => ({
    role: turn.role,
    content: [{ type: turn.role === 'assistant' ? 'output_text' : 'input_text', text: turn.content }],
  }))
  // L1+L2+identidad del modo activo viajan en instructions; L3 forense solo
  // se abre a pedido explicito de detalle exacto (needsForensicDetail).
  const instructions = await buildMemoryInstructions(prompt, modeInstructions(mode), mode)
  const response = await sendOpenAiChatResponse(input, instructions)
  const text = extractText(response)
  if (!text) {
    throw new Error('Responses API devolvió texto vacío.')
  }
  const stored = trimHistory([...pending, { role: 'assistant', content: text }])
  writeHistory(provider, mode, stored)
  // L1: el modo retoma en que iba sin que lo pidas. Fire-and-forget.
  // Incluye rolling summary para que los turnos cortos con datos densos
  // (puertos, paths, versiones) sobrevivan aunque L0 los expulse.
  void saveTaskState(mode, stored, prompt, text)
  void consolidateTurn(prompt, text)
  return text
}

/** Streaming: llama al LLM con stream:true y emite deltas en vivo. */
export const sendWithOpenAiProviderStreaming = async (
  mode: PromptMode,
  prompt: string,
  onDelta: (delta: string) => void,
  abortSignal?: AbortSignal,
  chatMessageId?: number,
  /** Captura adjunta (consentimiento previo): el ÚLTIMO turno user viaja
   *  multimodal (input_text + image_url), igual que el comando de visión. */
  imageBase64?: string,
): Promise<string> => {
  const provider: ChatProvider = 'OpenAiCompatible'
  const histories = readHistories()
  const previous = trimHistory(histories[historyKey(provider, mode)] || [])
  const pending = trimHistory([...previous, { role: 'user', content: prompt }])
  const input = pending.map((turn, index) => {
    const content: Array<Record<string, unknown>> = [
      { type: turn.role === 'assistant' ? 'output_text' : 'input_text', text: turn.content },
    ]
    // solo el turno ACTUAL (último, role user) lleva la captura adjunta
    if (index === pending.length - 1 && turn.role === 'user' && imageBase64) {
      content.push({ type: 'image_url', image_url: { url: `data:image/png;base64,${imageBase64}` } })
    }
    return { role: turn.role, content }
  })
  const instructions = await buildMemoryInstructions(prompt, modeInstructions(mode), mode)
  const bridge = window.ariaDesktop
  if (!bridge?.chatResponseStream || !bridge?.onChatStreamEvent) {
    // fallback: sin streaming disponible, usar la ruta no-streaming
    return sendWithOpenAiProvider(mode, prompt)
  }

  const requestId = `stream-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  // exponer el requestId para que el botón stop pueda cancelar el fetch en main
  if (chatMessageId !== undefined) {
    ;(window as unknown as Record<string, unknown>).__activeChatStreamId = requestId
    ;(window as unknown as Record<string, unknown>).__activeChatMessageId = chatMessageId
  }
  let fullText = ''
  let done = false
  let streamError: string | null = null
  let lastActivity_len = 0
  const turnPhaseMarks: Array<{ phase: string; ms: number; round: number; tool?: string; at: string }> = []

  const unsubscribe = bridge.onChatStreamEvent((ev) => {
    if (ev.requestId !== requestId) return
    if (ev.type === 'chunk' && ev.chunk) {
      fullText += ev.chunk
      onDelta(ev.chunk)
    } else if (ev.type === 'phase' && ev.phase) {
      // trazas 2b: marcas de fase del turno (vendor_wait/stream/tool/discovery)
      turnPhaseMarks.push(ev.phase)
      console.debug(`[kiva:timing] ${ev.phase.phase} round=${ev.phase.round} ${ev.phase.ms}ms${ev.phase.tool ? ` tool=${ev.phase.tool}` : ''}`)
    } else if (ev.type === 'done') {
      done = true
      if (ev.error) streamError = ev.error
    }
  })

  try {
    // NO await: el IPC bloquea hasta que main termina. Disparar sin await y
    // hacer polling de done + abortSignal simultáneamente.
    bridge.chatResponseStream({ input, instructions, requestId }).catch((e) => {
      if (!done) { streamError = e.message; done = true }
    })

    const startTime = Date.now()
    // timeout total + idle timeout: si no llega nada en 15s, abortar
    let lastActivity = Date.now()
    while (!done && Date.now() - startTime < 120_000) {
      await new Promise((r) => setTimeout(r, 80))
      if (abortSignal?.aborted) {
        bridge.chatStreamAbort?.(requestId)
        break
      }
      if (streamError) throw new Error(streamError)
      // idle timeout: 15s sin nuevos datos
      if (fullText.length > 0 && Date.now() - lastActivity > 15_000) {
        bridge.chatStreamAbort?.(requestId)
        throw new Error('Streaming idle timeout (15s sin datos).')
      }
      if (fullText.length !== lastActivity_len) {
        lastActivity = Date.now()
        lastActivity_len = fullText.length
      }
    }
    if (streamError) throw new Error(streamError)
    if (!done && !abortSignal?.aborted) throw new Error('Streaming timeout (120s).')
    lastTurnTiming = turnPhaseMarks.slice()
  } catch (error) {
    bridge.chatStreamAbort?.(requestId)
    throw error
  } finally {
    unsubscribe()
    ;(window as unknown as Record<string, unknown>).__activeChatStreamId = undefined
  }

  if (!fullText.trim()) throw new Error('Streaming devolvió texto vacío.')
  const stored = trimHistory([...pending, { role: 'assistant', content: fullText }])
  writeHistory(provider, mode, stored)
  void saveTaskState(mode, stored, prompt, fullText)
  void consolidateTurn(prompt, fullText)
  return fullText
}

/** Trazas 2b: marcas de fase del ÚLTIMO turno streaming completado
 *  (vendor_wait / stream_round / tool_exec / discovery). Diagnóstico de
 *  latencia sin abrir devtools: getLastTurnTiming() tras una respuesta. */
export interface TurnPhaseMark {
  phase: string
  ms: number
  round: number
  tool?: string
  at: string
}
let lastTurnTiming: TurnPhaseMark[] = []
export const getLastTurnTiming = (): TurnPhaseMark[] => lastTurnTiming

/** Guarda el estado vivo del modo (L1): ultima intencion + resumen breve. */
const saveTaskState = async (mode: PromptMode, stored: StoredTurn[], prompt: string, reply: string) => {
  try {
    const bridge = window.ariaDesktop
    if (!bridge?.memoryTaskSet || !(await isMemoryEnabled())) return
    const cleanReply = reply.replace(/\s+/g, ' ').trim().slice(0, 500)
    const summary = buildRollingSummary(stored)
    const payload: Record<string, unknown> = {
      scope: mode,
      keyName: 'last_turn',
      valueJson: JSON.stringify({ prompt: prompt.slice(0, 300), reply: cleanReply, at: new Date().toISOString() }),
      ttlSeconds: 604800,
    }
    await bridge.memoryTaskSet(payload)
    if (summary) {
      await bridge.memoryTaskSet({
        scope: mode,
        keyName: 'rolling_summary',
        valueJson: JSON.stringify({ summary, at: new Date().toISOString() }),
        ttlSeconds: 604800,
      }).catch(() => undefined)
    }
    // Solo el usuario fija hechos; no truncar antes de resolver correcciones
    // al final del turno. Los valores extraidos ya estan acotados a 200 chars.
    for (const fact of extractDenseFacts(prompt)) {
      await bridge.memoryTaskSet({
        scope: mode,
        keyName: `fact_${fact.key}`,
        valueJson: JSON.stringify({ value: fact.value, at: new Date().toISOString() }),
        ttlSeconds: 604800,
      }).catch(() => undefined)
    }
  } catch {
    // L1 nunca rompe el chat.
  }
}

export const __chatProviderTestHooks = { saveTaskState }
