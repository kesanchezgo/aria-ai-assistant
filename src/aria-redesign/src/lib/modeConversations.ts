import type { AriaApiClient } from './ariaApi'
import { modeChatTitle, type PromptMode } from './promptPolicy'

const STORAGE_KEY = 'aria-mode-conversations-v1'
const TENANT_STORAGE_KEY = 'aria-conversation-tenant-v1'

export type ModeConversationMap = Record<string, string>
export type ConversationTenantMap = Record<string, string>

const normalizeOperatorId = (operatorId?: string) => operatorId?.trim() || 'owner'

const scopedModeKey = (sessionId: string, mode: PromptMode, operatorId = 'owner') =>
  `${sessionId.trim()}:${normalizeOperatorId(operatorId)}:${mode}`

// Compatibilidad de lectura con el mapa creado antes del aislamiento por
// operador. Solo owner puede reclamar una entrada legacy sin tenant.
const legacyScopedModeKey = (sessionId: string, mode: PromptMode) =>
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

export const getStoredModeConversation = (
  sessionId: string,
  mode: PromptMode,
  operatorId = 'owner',
): string => {
  const map = readMap()
  return map[scopedModeKey(sessionId, mode, operatorId)]
    ?? (normalizeOperatorId(operatorId) === 'owner' ? map[legacyScopedModeKey(sessionId, mode)] : '')
    ?? ''
}

export const setStoredModeConversation = (
  sessionId: string,
  mode: PromptMode,
  conversationId: string,
  operatorId = 'owner',
) => {
  const next = readMap()
  next[scopedModeKey(sessionId, mode, operatorId)] = conversationId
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

/** Limpia solo los chats locales del tenant activo; no borra conversaciones remotas. */
export const clearStoredModeConversations = (sessionId: string, operatorId = 'owner') => {
  const next = readMap()
  const operator = normalizeOperatorId(operatorId)
  const prefix = `${sessionId.trim()}:${operator}:`
  const legacyPrefix = `${sessionId.trim()}:`

  for (const key of Object.keys(next)) {
    if (key.startsWith(prefix)) {
      delete next[key]
      continue
    }

    if (operator === 'owner' && key.startsWith(legacyPrefix) && !key.slice(legacyPrefix.length).includes(':')) {
      delete next[key]
    }
  }

  writeMap(next)
}

const readTenantMap = (): ConversationTenantMap => {
  if (typeof window === 'undefined') return {}
  try {
    const parsed = JSON.parse(window.localStorage.getItem(TENANT_STORAGE_KEY) || '{}') as Record<string, unknown>
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim().length > 0),
    )
  } catch {
    return {}
  }
}

const writeTenantMap = (map: ConversationTenantMap) => {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(TENANT_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // El aislamiento remoto sigue siendo la autoridad si localStorage no existe.
  }
}

/** Registra el propietario local de un chat remoto; no altera memoria HOCMA. */
export const rememberConversationTenant = (conversationId: string, operatorId = 'owner') => {
  const id = conversationId.trim()
  const operator = operatorId.trim() || 'owner'
  if (!id) return
  const map = readTenantMap()
  map[id] = operator
  writeTenantMap(map)
}

export const getConversationTenant = (conversationId: string): string | null => {
  return readTenantMap()[conversationId.trim()] ?? null
}

export const conversationVisibleToOperator = (conversationId: string, operatorId: string): boolean => {
  const tenant = getConversationTenant(conversationId)
  // Owner puede recuperar chats legacy aún no etiquetados. Un operador
  // secundario nunca puede reclamar un chat sin etiqueta o etiquetado owner.
  return operatorId === 'owner' ? tenant === null || tenant === 'owner' : tenant === operatorId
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

// B2: el pendiente es por (sesion, modo), no global. Migracion suave: la key
// legacy se reclama una vez si ningun slot por-modo la tiene.
const PENDING_PREFIX = 'aria-mode-conversation-pending-v2'
const PENDING_LEGACY_KEY = 'aria-mode-conversation-pending-v1'

const pendingKeyFor = (sessionId: string, mode: PromptMode, operatorId = 'owner') =>
  `${PENDING_PREFIX}:${sessionId.trim()}:${normalizeOperatorId(operatorId)}:${mode}`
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

const readPendingSlot = (key: string): PendingBind | null => {
  if (typeof window === 'undefined') {
    return null
  }

  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) {
      return null
    }

    return JSON.parse(raw) as PendingBind
  } catch {
    return null
  }
}

const setPendingBind = (sessionId: string, mode: PromptMode, operatorId = 'owner') => {
  if (typeof window === 'undefined') {
    return
  }

  try {
    const payload: PendingBind = { mode, sessionId, at: Date.now() }
    window.localStorage.setItem(pendingKeyFor(sessionId, mode, operatorId), JSON.stringify(payload))
  } catch {
    // Ignorar.
  }
}

// Solo consume el pendiente si pertenece EXACTAMENTE al modo pedido.
// No toca otros slots: el dueno de cada pendiente lo reclama en su propio
// turno (sin reescritura de `at`, sin extension de TTL).
const takePendingBind = (
  sessionId: string,
  mode: PromptMode,
  operatorId = 'owner',
): PendingClaim | null => {
  if (typeof window === 'undefined') {
    return null
  }

  try {
    const parsed = readPendingSlot(pendingKeyFor(sessionId, mode, operatorId))
    if (
      !parsed ||
      parsed.mode !== mode ||
      parsed.sessionId !== sessionId ||
      typeof parsed.at !== 'number' ||
      Date.now() - parsed.at > PENDING_MAX_AGE_MS
    ) {
      return null
    }

    try {
      window.localStorage.removeItem(pendingKeyFor(sessionId, mode, operatorId))
    } catch {
      // Ignorar.
    }

    return { mode }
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
  operatorId = 'owner',
): Promise<string> => {
  const stored = getStoredModeConversation(sessionId, mode, operatorId)
  const storedTenant = stored ? getConversationTenant(stored) : null
  if (stored && (!storedTenant || storedTenant === normalizeOperatorId(operatorId))) {
    try {
      await client.switchConversation(sessionId, stored)
      rememberConversationTenant(stored, operatorId)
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
    setStoredModeConversation(sessionId, mode, conversationId, operatorId)
    rememberConversationTenant(conversationId, operatorId)
    void renameModeConversation(client, sessionId, mode, conversationId)
    return conversationId
  }

  // Sin id todavia: el primer turno lo bindeara.
  setPendingBind(sessionId, mode, operatorId)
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
  expectedMode?: PromptMode,
  operatorId = 'owner',
): PromptMode | null => {
  const cleaned = conversationId?.trim() ?? ''
  if (!cleaned) {
    return null
  }

  if (!sessionId) {
    return null
  }

  // B2/B3: solo se reclama el pendiente del modo esperado (el que disparo
  // el turno). Sin expectedMode, el mas reciente — legacy para llamadas
  // viejas. Nunca se reescribe otro slot ni se extiende su TTL.
const owner: PendingClaim | null = expectedMode
    ? takePendingBind(sessionId, expectedMode, operatorId)
    : scanPendingForSession(sessionId, operatorId)

  if (!owner) {
    return null
  }

  const mode: PromptMode = owner.mode
  rememberConversationTenant(cleaned, operatorId)

  // Si otro modo ya tenia ese id, no duplicar: el chat es el mismo.
  const conflict = findModeWithConversationId(sessionId, cleaned, operatorId)
  if (!conflict || conflict === mode) {
    setStoredModeConversation(sessionId, mode, cleaned, operatorId)
  }

  if (client && sessionId) {
    void renameModeConversation(client, sessionId, mode, cleaned)
  }

  return mode
}

interface PendingClaim {
  mode: PromptMode
}

/** Escanea los slots por-modo (y el legacy) buscando el pendiente mas reciente. */
const scanPendingForSession = (sessionId: string, operatorId = 'owner'): PendingClaim | null => {
  if (typeof window === 'undefined') {
    return null
  }

  const MODES: PromptMode[] = ['interview', 'english', 'meeting', 'code', 'debug', 'writing', 'general']
  let bestMode: PromptMode | null = null
  let bestAt = -1
  let bestKey: string | null = null

  const consider = (key: string) => {
    const parsed = readPendingSlot(key)
    if (parsed && parsed.sessionId === sessionId && typeof parsed.at === 'number' && parsed.mode) {
      if (Date.now() - parsed.at <= PENDING_MAX_AGE_MS && parsed.at >= bestAt) {
        bestAt = parsed.at
        bestMode = parsed.mode
        bestKey = key
      }
    }
  }

  for (const mode of MODES) {
    consider(pendingKeyFor(sessionId, mode, operatorId))
  }
  if (normalizeOperatorId(operatorId) === 'owner') {
    consider(PENDING_LEGACY_KEY)
  }

  if (!bestMode || !bestKey) {
    return null
  }

  try {
    window.localStorage.removeItem(bestKey)
  } catch {
    // Ignorar.
  }

  return { mode: bestMode }
}

/** Devuelve el modo (distinto) que ya tiene asociado ese conversation_id. */
const findModeWithConversationId = (
  sessionId: string,
  conversationId: string,
  operatorId = 'owner',
): PromptMode | null => {
  const map = readMap()
  const prefix = `${sessionId.trim()}:${normalizeOperatorId(operatorId)}:`
  const legacyPrefix = `${sessionId.trim()}:`
  for (const [key, id] of Object.entries(map)) {
    if (id !== conversationId) continue
    if (key.startsWith(prefix)) {
      return key.slice(prefix.length) as PromptMode
    }
    if (normalizeOperatorId(operatorId) === 'owner' && key.startsWith(legacyPrefix) && !key.slice(legacyPrefix.length).includes(':')) {
      return key.slice(legacyPrefix.length) as PromptMode
    }
  }

  return null
}

/** Olvida el chat asociado a un modo (sin borrarlo remoto). */
export const forgetModeConversation = (
  sessionId: string,
  mode: PromptMode,
  operatorId = 'owner',
) => {
  const next = readMap()
  delete next[scopedModeKey(sessionId, mode, operatorId)]
  if (normalizeOperatorId(operatorId) === 'owner') {
    delete next[legacyScopedModeKey(sessionId, mode)]
  }
  writeMap(next)
}
