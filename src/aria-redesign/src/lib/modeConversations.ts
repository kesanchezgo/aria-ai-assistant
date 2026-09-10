import type { AriaApiClient } from './ariaApi'
import { modeChatTitle, type PromptMode } from './promptPolicy'

const STORAGE_KEY = 'aria-mode-conversations-v1'

export type ModeConversationMap = Record<string, string>

const scopedModeKey = (sessionId: string, mode: PromptMode) =>
  `${sessionId.trim()}:${mode}`

/**
 * Mantiene un chat remoto por modo.
 *
 * Por que: mezclar dominios en un solo chat contamina el contexto del modelo
 * (una pregunta de Java al lado de una de ingles) y ensucia la cuenta real.
 * Con un chat por modo el contexto queda limpio y escala a N modos.
 *
 * En modo API key los ids remotos no aplican: se guarda igual el mapeo para
 * que el cambio entre modos sea transparente, pero la persistencia real la
 * controla quien envia el historial.
 */
const readMap = (): ModeConversationMap => {
  if (typeof window === 'undefined') {
    return {}
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return {}
    }

    const parsed = JSON.parse(raw) as Record<string, unknown>
    const next: ModeConversationMap = {}

    for (const [mode, id] of Object.entries(parsed)) {
      if (typeof id === 'string' && id.trim()) {
        next[mode as PromptMode] = id.trim()
      }
    }

    return next
  } catch {
    return {}
  }
}

const writeMap = (map: ModeConversationMap) => {
  if (typeof window === 'undefined') {
    return
  }

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
  } catch {
    // Ignorar errores de escritura en runtimes restringidos.
  }
}

export const getStoredModeConversation = (sessionId: string, mode: PromptMode): string => {
  return readMap()[scopedModeKey(sessionId, mode)] ?? ''
}

export const setStoredModeConversation = (
  sessionId: string,
  mode: PromptMode,
  conversationId: string,
) => {
  const next = readMap()
  next[scopedModeKey(sessionId, mode)] = conversationId
  writeMap(next)
}

export const clearModeConversations = () => {
  if (typeof window === 'undefined') {
    return
  }

  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Ignorar.
  }
}

const resolveDynamicIdentifier = (
  payload: unknown,
  keys: string[],
): string => {
  if (!payload || typeof payload !== 'object') {
    return ''
  }

  const record = payload as Record<string, unknown>
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }

  return ''
}

const PENDING_KEY = 'aria-mode-conversation-pending-v1'
const PENDING_MAX_AGE_MS = 10 * 60 * 1000

/**
 * conversation/init no devuelve conversation_id: el backend lo asigna
 * recien en el primer /message. Por eso guardamos el modo como
 * "pendiente de bindear" y lo resolvemos cuando llega la respuesta.
 */
interface PendingBind {
  mode: PromptMode
  sessionId: string
  at: number
}

const setPendingBind = (sessionId: string, mode: PromptMode) => {
  if (typeof window === 'undefined') {
    return
  }

  try {
    const payload: PendingBind = { mode, sessionId, at: Date.now() }
    window.localStorage.setItem(PENDING_KEY, JSON.stringify(payload))
  } catch {
    // Ignorar.
  }
}

const takePendingBind = (sessionId: string): PromptMode | null => {
  if (typeof window === 'undefined') {
    return null
  }

  try {
    const raw = window.localStorage.getItem(PENDING_KEY)
    if (!raw) {
      return null
    }

    const parsed = JSON.parse(raw) as PendingBind
    window.localStorage.removeItem(PENDING_KEY)

    if (!parsed?.mode || parsed.sessionId !== sessionId || typeof parsed.at !== 'number') {
      return null
    }

    // Un pendiente viejo significa que el bindeo nunca ocurrio: no confiar.
    if (Date.now() - parsed.at > PENDING_MAX_AGE_MS) {
      return null
    }

    return parsed.mode
  } catch {
    return null
  }
}

/**
 * Prepara el chat del modo antes de enviar.
 * Si ya tenemos id, hace switch. Si no, inicia uno nuevo y deja el modo
 * pendiente para bindear el id que devuelva el primer /message.
 */
export const ensureModeConversation = async (
  client: AriaApiClient,
  sessionId: string,
  mode: PromptMode,
): Promise<string> => {
  const stored = getStoredModeConversation(sessionId, mode)
  if (stored) {
    try {
      await client.switchConversation(sessionId, stored)
      return stored
    } catch {
      // El chat pudo borrarse remoto: cae a crear uno nuevo.
    }
  }

  const created = await client.startNewConversation(sessionId, true)
  const conversationId = resolveDynamicIdentifier(created, [
    'conversation_id',
    'conversationId',
    'id',
  ])

  if (conversationId) {
    setStoredModeConversation(sessionId, mode, conversationId)
    void renameModeConversation(client, sessionId, mode, conversationId)
    return conversationId
  }

  // Sin id todavia: el primer turno lo bindeara.
  setPendingBind(sessionId, mode)
  return ''
}

const renameModeConversation = async (
  client: AriaApiClient,
  sessionId: string,
  mode: PromptMode,
  conversationId: string,
) => {
  try {
    await client.renameConversation(sessionId, conversationId, modeChatTitle(mode))
  } catch {
    // Renombrar es best-effort: no debe romper el flujo.
  }
}

/**
 * Binde el conversation_id que devuelve /message al modo pendiente.
 * Llamar despues de cada respuesta del backend.
 */
export const bindConversationIdToMode = (
  conversationId: string,
  client?: AriaApiClient,
  sessionId?: string,
): PromptMode | null => {
  const cleaned = conversationId?.trim() ?? ''
  if (!cleaned) {
    return null
  }

  if (!sessionId) {
    return null
  }

  const mode = takePendingBind(sessionId)
  if (!mode) {
    return null
  }

  // Si otro modo ya tenia ese id, no duplicar: el chat es el mismo.
  setStoredModeConversation(sessionId, mode, cleaned)

  if (client && sessionId) {
    void renameModeConversation(client, sessionId, mode, cleaned)
  }

  return mode
}

/** Olvida el chat asociado a un modo (sin borrarlo remoto). */
export const forgetModeConversation = (sessionId: string, mode: PromptMode) => {
  const next = readMap()
  delete next[scopedModeKey(sessionId, mode)]
  writeMap(next)
}
