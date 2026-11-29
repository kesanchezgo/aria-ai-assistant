/**
 * useWorkspaceSessions — hilos de trabajo del operador: sincronización de
 * sesión/conversación, apertura de conversaciones previas y creación de nueva
 * sesión (L0/L1 limpiados, memoria global L2 intacta). Desacoplado de
 * MainWindow (paquete 2).
 */
import { useCallback, useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { clearTaskContext } from '../../lib/runtimeBridge'
import { toast } from '../../lib/toast'
import { clearChatHistory } from '../../lib/chatProvider'
import { clearStoredModeConversations, rememberConversationTenant, setStoredModeConversation } from '../../lib/modeConversations'
import type { PromptMode } from '../../lib/promptPolicy'
import { formatBackendStatus } from '../../lib/backendSession'

export interface UseWorkspaceSessionsParams {
  apiClientRef: RefObject<{
    switchConversation: (sessionId: string, conversationId: string, flag: boolean) => Promise<unknown>
    startNewConversation: (sessionId: string, flag: boolean) => Promise<unknown>
  } | null>
  sessionIdRef: RefObject<string>
  conversationIdRef: RefObject<string>
  setConversationId: (value: string) => void
  setBackendSessionId: (value: string) => void
  setMessages: (value: never[]) => void
  setApiConnection: (value: 'online' | 'connecting' | 'offline') => void
  setApiStatusText: (text: string) => void
  operatorLabel: string
  activeMode: PromptMode
  /** Convierte el valor crudo del backend en un identificador dinámico. */
  resolveDynamicIdentifier: (value: unknown, candidateKeys: readonly string[]) => string | undefined
}

export function useWorkspaceSessions(params: UseWorkspaceSessionsParams) {
  const paramsRef = useRef(params)
  // el ref se sincroniza en effect: los callbacks siempre leen el último
  // render sin invalidar su identidad (deps estables)
  useEffect(() => {
    paramsRef.current = params
  })

  const syncSessionState = useCallback((sessionId: string, currentConversationId: string) => {
    paramsRef.current.sessionIdRef.current = sessionId
    paramsRef.current.conversationIdRef.current = currentConversationId
    paramsRef.current.setBackendSessionId(sessionId)
    paramsRef.current.setConversationId(currentConversationId)
  }, [])

  const handleOpenConversation = useCallback(async (nextConversationId: string) => {
    const current = paramsRef.current
    const client = current.apiClientRef.current
    const sessionId = current.sessionIdRef.current
    if (!client || !sessionId || !nextConversationId.trim()) {
      return
    }

    try {
      await client.switchConversation(sessionId, nextConversationId, true)
      rememberConversationTenant(nextConversationId, current.operatorLabel)
      setStoredModeConversation(
        sessionId,
        current.activeMode,
        nextConversationId,
        current.operatorLabel,
      )
      current.conversationIdRef.current = nextConversationId
      current.setConversationId(nextConversationId)
      current.setMessages([])
      current.setApiConnection('online')
      current.setApiStatusText(formatBackendStatus(sessionId, nextConversationId))
    } catch (error) {
      current.setApiStatusText(`No se pudo abrir la sesión: ${error instanceof Error ? error.message : String(error)}`)
    }
  }, [])

  const handleNewSession = useCallback(async () => {
    const current = paramsRef.current
    toast('Nueva línea de tiempo', { tone: 'ok' })
    // El L0 que el proveedor ve también se vacía (revisión A4): sin esto,
    // los últimos 24 turnos crudos del operador viajaban como contexto del
    // nuevo turno aunque la UI mostrara una línea de tiempo limpia.
    clearChatHistory({ operator: current.operatorLabel })
    const client = current.apiClientRef.current
    const sessionId = current.sessionIdRef.current
    if (!client || !sessionId) {
      // sin backend: L0/L1 locales también se limpian — el contrato de
      // 'Nueva línea de tiempo' no queda a medias
      current.setMessages([])
      void clearTaskContext({ operatorId: current.operatorLabel })
      current.setApiStatusText('Nueva sesión local lista · L1 limpiado')
      return
    }

    try {
      const created = await client.startNewConversation(sessionId, true)
      const nextConversationId = current.resolveDynamicIdentifier(created, [
        'conversation_id',
        'conversationId',
        'id',
      ])

      clearStoredModeConversations(sessionId, current.operatorLabel)
      if (nextConversationId) {
        rememberConversationTenant(nextConversationId, current.operatorLabel)
        setStoredModeConversation(
          sessionId,
          current.activeMode,
          nextConversationId,
          current.operatorLabel,
        )
        current.conversationIdRef.current = nextConversationId
        current.setConversationId(nextConversationId)
      } else {
        current.conversationIdRef.current = ''
        current.setConversationId('')
      }

      current.setMessages([])
      await clearTaskContext({ operatorId: current.operatorLabel })
      current.setApiStatusText(nextConversationId
        ? formatBackendStatus(sessionId, nextConversationId)
        : 'Nueva sesión local lista · L1 limpiado')
    } catch (error) {
      current.setApiStatusText(`No se pudo crear la sesión: ${error instanceof Error ? error.message : String(error)}`)
    }
  }, [])

  return { syncSessionState, handleOpenConversation, handleNewSession }
}
