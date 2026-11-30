import { useEffect, useMemo, useState } from 'react'

import { AnimatePresence, motion } from 'motion/react'
import type { AriaApiClient, ConversationItem } from '../../lib/ariaApi'
import { conversationVisibleToOperator } from '../../lib/modeConversations'
import { useTheme } from '../ThemeContext'
import { useModalChrome } from '../../lib/useModalChrome'

interface SessionDrawerProps {
  open: boolean
  onClose: () => void
  client: AriaApiClient | null
  sessionId: string
  operatorLabel: string
  activeConversationId: string
  onOpenConversation: (conversationId: string) => void | Promise<void>
  onNewSession: () => void | Promise<void>
}

function CloseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  )
}

function SearchIcon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="M20 20l-4.7-4.7" />
    </svg>
  )
}

function PlusIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}



function LoaderIcon({ className }: { className?: string }) {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" className={className} aria-hidden="true">
      <path d="M20 12a8 8 0 1 1-2.34-5.66" />
      <path d="M20 4v6h-6" />
    </svg>
  )
}

const formatSessionDay = (value?: string) => {
  if (!value) return 'FECHA DESCONOCIDA'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const now = new Date()
  return date.toDateString() === now.toDateString()
    ? 'HOY'
    : date.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric' })
}

const formatSessionTime = (value?: string) => {
  if (!value) return 'TIME UNAVAILABLE'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

export default function SessionDrawer({
  open,
  onClose,
  client,
  sessionId,
  operatorLabel,
  activeConversationId,
  onOpenConversation,
  onNewSession,
}: SessionDrawerProps) {
  const { theme } = useTheme()
    const drawerPanelRef = useModalChrome<HTMLDivElement>(open, onClose)
const [items, setItems] = useState<ConversationItem[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)

  // Escape/Tab viven en useModalChrome (pila de modales, U5).

  // Ajuste de estado DURANTE el render: la petición entrante se recogniza
  // cuando cambian sus entradas; el efecto solo hace el trabajo asíncrono.
  const nextLoadRequest = open && client && sessionId ? { client, open, sessionId } : null
  const [loadRequest, setLoadRequest] = useState(nextLoadRequest)
  if (loadRequest?.client !== nextLoadRequest?.client
    || loadRequest?.open !== nextLoadRequest?.open
    || loadRequest?.sessionId !== nextLoadRequest?.sessionId) {
    setLoadRequest(nextLoadRequest)
    // Igual que el efecto original: solo se reinicia el estado al abrir o al
    // cambiar de sesión; al cerrar se cancela la petición sin borrar la lista.
    if (nextLoadRequest) {
      setLoading(true)
      setError('')
    }
  }

  useEffect(() => {
    if (!loadRequest) return
    let cancelled = false
    void loadRequest.client.listConversations(loadRequest.sessionId, {
      limit: 100,
      offset: 0,
      includeArchived: false,
      autoRecover: true,
    }).then((response) => {
      if (!cancelled) setItems(response.items ?? [])
    }).catch((reason) => {
      if (!cancelled) {
        setItems([])
        setError(reason instanceof Error ? reason.message : String(reason))
      }
    }).finally(() => {
      if (!cancelled) setLoading(false)
    })

    return () => {
      cancelled = true
    }
  }, [loadRequest])

  const visibleItems = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase()
    return items
      .filter((item) => conversationVisibleToOperator(item.id, operatorLabel))
      .filter((item) => !normalizedQuery || item.title.toLowerCase().includes(normalizedQuery))
      .sort((left, right) => {
        const leftTime = left.update_time ? Date.parse(left.update_time) : 0
        const rightTime = right.update_time ? Date.parse(right.update_time) : 0
        return rightTime - leftTime
      })
  }, [items, operatorLabel, query])

  const groupedItems = useMemo(() => {
    const groups = new Map<string, ConversationItem[]>()
    for (const item of visibleItems) {
      const day = formatSessionDay(item.update_time)
      const group = groups.get(day) ?? []
      group.push(item)
      groups.set(day, group)
    }
    return [...groups.entries()]
  }, [visibleItems])

  const handleNewSession = async () => {
    if (creating) return
    setCreating(true)
    try {
      await onNewSession()
      onClose()
    } finally {
      setCreating(false)
    }
  }

  return (
    <AnimatePresence>
      {open ? (
        <>
          <motion.button
            type="button"
            aria-label="Cerrar sesiones"
            className="fixed inset-0 z-[80] cursor-default bg-obsidian/50 backdrop-blur-[2px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-label="Sesiones de KIVA"
            ref={drawerPanelRef}
            className="fixed inset-y-0 left-0 z-[81] flex w-full max-w-[88vw] flex-col border-r bg-surface/85 sm:w-80"
            style={{ borderColor: theme.borderDim, backdropFilter: 'blur(24px)' }}
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b px-4 py-3" style={{ borderColor: theme.borderDim }}>
              <div className="min-w-0">
                <div className="flex items-center gap-2 mono text-[11px] tracking-[0.2em]" style={{ color: theme.textSec }}>
                  MEMORY <span style={{ color: theme.textGhost }}>//</span> BITÁCORA
                  <span className="rounded px-1.5 py-0.5 text-[9px] tracking-[0.15em]" style={{ color: operatorLabel === 'owner' ? theme.primary : theme.warning, backgroundColor: `color-mix(in srgb, ${operatorLabel === 'owner' ? theme.primary : theme.warning} 10%, transparent)` }}>
                    {operatorLabel.toUpperCase()}
                  </span>
                </div>
                <div className="mt-1 mono text-[9px] tracking-[0.22em]" style={{ color: theme.textGhost }}>
                  PERSISTENT BRAIN <span style={{ color: theme.textMuted }}>·</span> ACTIVE TIMELINES
                </div>
              </div>
              <button type="button" onClick={onClose} className="flex size-6 shrink-0 items-center justify-center rounded-md text-ink-600 transition-all duration-200 hover:bg-white/[0.06] hover:text-ink-100 active:scale-90" aria-label="Cerrar sesiones" title="Cerrar · Esc">
                <CloseIcon />
              </button>
            </div>

            <div className="border-b px-3 py-2.5" style={{ borderColor: theme.borderDim }}>
              <label className="flex items-center gap-2 rounded-lg border border-hairline bg-surface-deep/60 px-2.5 py-1.5 transition-colors focus-within:border-sky-core/35">
                <span className="text-ink-600"><SearchIcon size={12} /></span>
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  className="w-full min-w-0 flex-1 bg-transparent font-mono text-[11px] text-ink-100 placeholder:text-ink-600 focus:outline-none"
                  placeholder="Buscar en la bitácora…"
                  aria-label="Buscar en la bitácora"
                />
              </label>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {loading ? (
                <div className="flex items-center gap-2 px-2 py-4 mono text-[10px]" style={{ color: theme.textGhost }}>
                  <LoaderIcon className="animate-spin" />
                  CARGANDO SESIONES
                </div>
              ) : error ? (
                <div className="px-2 py-4 text-[11px] leading-5" style={{ color: theme.warning }}>
                  No se pudo cargar el timeline: {error}
                </div>
              ) : visibleItems.length === 0 ? (
                <div className="px-2 py-10 text-center">
                  <div className="font-mono text-[11px] leading-relaxed tracking-wide text-ink-600">
                    {query.trim()
                      ? 'Sin capítulos que coincidan.'
                      : `Sin bitácora para ${operatorLabel.toUpperCase()}. No cruza fronteras de tenant.`}
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {(() => {
                    let rowIndex = -1
                    return groupedItems.map(([day, group]) => (
                    <div key={day}>
                      <div className="px-2 py-1.5 mono text-[9px] tracking-[0.24em]" style={{ color: theme.textGhost }}>{day}</div>
                      <div className="space-y-1">
                        {group.map((item) => {
                          rowIndex += 1
                          const active = item.id === activeConversationId
                          const turns = 'turns' in item && typeof (item as ConversationItem & { turns?: number }).turns === 'number'
                            ? `${(item as ConversationItem & { turns: number }).turns} TURNOS`
                            : 'CONVERSACIÓN'
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                void onOpenConversation(item.id)
                                onClose()
                              }}
                              aria-current={active ? 'true' : undefined}
                              className="group relative block w-full overflow-hidden rounded-lg border border-transparent px-3 py-2.5 text-left transition-all duration-200 hover:translate-x-0.5 hover:border-hairline hover:bg-surface-deep/60"
                              style={{
                                borderColor: active ? 'var(--color-hairline)' : undefined,
                                backgroundColor: active ? 'var(--color-surface-deep)' : undefined,
                                animation: open ? 'rise-in 0.4s cubic-bezier(0.22,1,0.36,1) both' : undefined,
                                animationDelay: open ? `${Math.min(rowIndex, 8) * 35}ms` : undefined,
                              }}
                            >
                              <span className="absolute top-2 bottom-2 left-0 w-0.5 rounded-full transition-opacity" style={{ backgroundColor: 'var(--color-sky-core)', boxShadow: '0 0 8px var(--color-sky-core)', opacity: active ? 1 : 0 }} />
                              <div className="flex items-center gap-2">
                                <span className="size-1.5 shrink-0 rounded-full transition-colors" style={{ backgroundColor: active ? 'var(--color-sky-core)' : 'transparent', border: active ? 'none' : '1px solid var(--color-ink-600)', boxShadow: active ? '0 0 6px var(--color-sky-core)' : 'none' }} />
                                <span className="truncate text-[13.5px] text-ink-100">{item.title || 'Sesión sin título'}</span>
                              </div>
                              <div className="mt-1 flex items-center gap-2 pl-3.5 font-mono text-[10px] tracking-[0.12em] text-ink-600">
                                <span>{formatSessionTime(item.update_time)} · {turns}</span>
                                <span className="text-ink-600">·</span>
                                <span
                                  className="rounded px-1 tracking-[0.14em]"
                                  style={{ color: '#adadb6', backgroundColor: '#adadb61a' }}
                                  title="Proyecto · aísla L1"
                                >
                                  [HOCMA]
                                </span>
                              </div>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                    ))
                  })()}
                </div>
              )}
            </div>

            <div className="border-t px-4 py-2 mono text-[9px] leading-relaxed tracking-[0.08em]" style={{ borderColor: theme.borderDim, color: theme.textGhost }}>
              Una sola mente continua · la memoria (L2) abarca toda la bitácora, sin importar el capítulo abierto.
            </div>
            <div className="border-t p-3" style={{ borderColor: theme.borderDim }}>
              <button
                type="button"
                onClick={() => void handleNewSession()}
                // handleNewSession limpia L0/L1 localmente: NO requiere
                // cliente ni sesión backend (ruta OpenAiCompatible incluida).
                disabled={creating}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-hairline py-2 font-mono text-[11px] tracking-[0.2em] text-sky-core transition-all duration-200 hover:border-sky-core/40 hover:bg-sky-core/10 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
              >
                {creating ? <LoaderIcon className="animate-spin" /> : <PlusIcon />}
                NUEVA LÍNEA DE TIEMPO
              </button>
            </div>
          </motion.aside>
        </>
      ) : null}
    </AnimatePresence>
  )
}
