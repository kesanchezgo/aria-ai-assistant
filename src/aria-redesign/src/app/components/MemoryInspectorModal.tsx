import { useCallback, useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'

import { HUD_EASE } from '../motionTokens'
import { useTheme } from '../ThemeContext'
import { InstrumentFrame } from './InstrumentFrame'
import { MemoryWorkbench, type WorkbenchKind } from './MemoryWorkbench'

const ICON = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

function BrainMark({ size = 17 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...ICON} aria-hidden="true">
      <path d="M12 5.5a3 3 0 0 0-5.2 2 2.6 2.6 0 0 0-1.3 4.2A2.7 2.7 0 0 0 7 16.4 2.6 2.6 0 0 0 12 17Z" />
      <path d="M12 5.5a3 3 0 0 1 5.2 2 2.6 2.6 0 0 1 1.3 4.2A2.7 2.7 0 0 1 17 16.4 2.6 2.6 0 0 1 12 17Z" />
      <path d="M12 5.5V17" strokeOpacity="0.5" />
      <circle cx="12" cy="11.2" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  )
}

function RefreshIcon({ spinning = false }: { spinning?: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" {...ICON} style={spinning ? { animation: 'orbit-cw 0.7s linear infinite', transformOrigin: 'center' } : undefined} aria-hidden="true">
      <path d="M20 8a8 8 0 1 0 1.5 6" />
      <path d="M20 3v5h-5" />
    </svg>
  )
}

function SearchIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" {...ICON} aria-hidden="true">
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="M20 20l-4.7-4.7" />
    </svg>
  )
}

function CloseIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...ICON} aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  )
}

function TrashIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" {...ICON} aria-hidden="true">
      <path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12" />
    </svg>
  )
}

function PlusIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" {...ICON} aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function SealIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" {...ICON} aria-hidden="true">
      <path d="M12 3l7 3v5c0 4.4-3 7.6-7 9-4-1.4-7-4.6-7-9V6z" />
      <path d="M9.2 12l2 2 3.6-4" />
    </svg>
  )
}

function LockIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V7.5a4 4 0 0 1 8 0V11" />
    </svg>
  )
}

function Chip({ children, color = 'var(--color-sky-core)' }: { children: React.ReactNode; color?: string }) {
  return (
    <span
      className="rounded border px-1.5 py-0.5 font-mono text-[9.5px] tracking-[0.14em] uppercase"
      style={{ borderColor: `${color}55`, color }}
    >
      {children}
    </span>
  )
}

function Empty({ text }: { text: string }) {
  return (
    <div className="flex flex-col items-center gap-3 py-16 text-center">
      {/* a resting instrument, not a dead end: the glyph sits inside a faint
          containment ring that breathes, so an empty store still feels alive */}
      <span className="relative flex size-14 items-center justify-center">
        <span
          className="absolute inset-0 rounded-full border border-hairline"
          style={{ animation: 'reticle-breathe 6s ease-in-out infinite' }}
        />
        <span className="text-ink-600/60"><BrainMark size={26} /></span>
      </span>
      <p className="max-w-xs font-mono text-[11px] leading-relaxed tracking-wide text-ink-600">{text}</p>
    </div>
  )
}

/** Skeleton rows while the store is queried — reads as retrieval, not a freeze. */
function LoadingRows() {
  return (
    <div className="space-y-3" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="relative overflow-hidden rounded-lg border border-hairline bg-surface-deep/40 p-3.5"
          style={{ opacity: 1 - i * 0.18 }}
        >
          <div className="flex items-center gap-2">
            <div className="h-4 w-16 rounded bg-white/[0.05]" />
            <div className="h-4 w-24 rounded bg-white/[0.04]" />
            <div className="ml-auto h-3 w-12 rounded bg-white/[0.04]" />
          </div>
          <div className="mt-3 h-3 w-full rounded bg-white/[0.04]" />
          <div className="mt-2 h-3 w-2/3 rounded bg-white/[0.03]" />
          {/* sweeping scan glint — the row is being read right now */}
          <div
            className="pointer-events-none absolute inset-y-0 left-0 w-1/4"
            style={{
              background: 'linear-gradient(90deg, transparent, rgba(56,189,248,0.08), transparent)',
              animation: `omni-scan 1.8s ease-in-out ${i * 0.15}s infinite`,
            }}
          />
        </div>
      ))}
    </div>
  )
}

type InspectorTab =
  | 'memorias'
  | 'hechos'
  | 'tarea'
  | 'decisiones'
  | 'context'
  | 'identity'
  | 'people'
  | 'aspirations'
  | 'forensic'

/** Pestañas delegadas al MemoryWorkbench (vistas avanzadas conectadas a IPC). */
const WORKBENCH_TABS: Record<string, WorkbenchKind> = {
  hechos: 'preferences',
  tarea: 'tasks',
  context: 'context',
  identity: 'identity',
  people: 'people',
  aspirations: 'aspirations',
  forensic: 'forensic',
}

interface EpisodicRow {
  id: string
  timestamp: string
  scope: string
  projectId: string | null
  category: string
  summary: string
  rationale: string | null
  status: string
  privacy_tier?: string
  is_immutable?: number | boolean
  operator_id?: string
  subject_type?: string
}

interface ProfileRow {
  id: string
  keyName: string
  category: string
  factValue: string
  confidence: number
  updatedAt: string
}

interface EngineStatus {
  dbPath: string
  modelId: string
  dimensions: number
  onnx: boolean
  episodicActive: number
  profileFacts: number
  forensicArtifacts: number
  taskEntries?: number
  taskByMode?: Record<string, number>
}

interface TaskRow {
  scope: string
  projectId: string | null
  keyName: string
  valueJson: string
  updatedAt: string
}

/* Colores de estado = los del mock (emerald-ok / amber-tac / rose-warn). */
const STATUS_COLORS: Record<string, string> = {
  active: '#10b981',
  superseded: '#f59e0b',
  deprecated: '#f87171',
}

/** Postura de operador — misma meta que el status bar (acentos + niveles). */
const OPERATOR_META: Record<string, { accent: string; tag: string; tierCount: number }> = {
  owner: { accent: '#38bdf8', tag: 'OWNER', tierCount: 3 },
  mateo: { accent: '#10b981', tag: 'FAMILY · MATEO', tierCount: 2 },
  stranger: { accent: '#f59e0b', tag: 'STRANGER', tierCount: 1 },
}

export const MemoryInspectorModal = ({ open, onClose, operatorLabel = 'owner' }: { open: boolean; onClose: () => void; operatorLabel?: string }) => {
  const { theme } = useTheme()
  const [tab, setTab] = useState<InspectorTab>('memorias')
  const [query, setQuery] = useState('')
  const [episodic, setEpisodic] = useState<EpisodicRow[]>([])
  const [profile, setProfile] = useState<ProfileRow[]>([])
  const [taskRows, setTaskRows] = useState<TaskRow[]>([])
  const [status, setStatus] = useState<EngineStatus | null>(null)
  const [loading, setLoading] = useState(false)
  const [ledgerOrder, setLedgerOrder] = useState('')
  const [ledgerOpinion, setLedgerOpinion] = useState('')
  const [ledgerJustification, setLedgerJustification] = useState('')
  const [ledgerSaving, setLedgerSaving] = useState(false)
  const [ledgerMsg, setLedgerMsg] = useState<{ ok: boolean; text: string } | null>(null)
  // Borrado permanente (memorias): alertdialog inline, jamás window.confirm.
  const [eraseConfirm, setEraseConfirm] = useState<{ id: string; summary: string } | null>(null)
  const [eraseBusy, setEraseBusy] = useState(false)
  const erasePermanently = async (id: string) => {
    setEraseBusy(true)
    try {
      await window.ariaDesktop?.memoryErase?.({ id, reason: 'explicit-user' })
    } finally {
      setEraseBusy(false)
      setEraseConfirm(null)
      void refresh()
    }
  }

  const operatorMeta = OPERATOR_META[operatorLabel] ?? OPERATOR_META.owner
  const canWrite = operatorLabel === 'owner'

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const bridge = window.ariaDesktop
      const [statusResult, episodicResult, profileResult, taskResult] = await Promise.all([
        bridge?.memoryStatus?.(),
        bridge?.memoryList?.({ kind: 'episodic', query: query.trim() || undefined, limit: 50 }),
        bridge?.memoryList?.({ kind: 'profile', limit: 100 }),
        bridge?.memoryTaskGet?.({}),
      ])
      if (statusResult?.ok && statusResult.data) setStatus(statusResult.data as unknown as EngineStatus)
      if (episodicResult?.ok && Array.isArray(episodicResult.data)) {
        setEpisodic(episodicResult.data as unknown as EpisodicRow[])
      }
      if (profileResult?.ok && Array.isArray(profileResult.data)) {
        setProfile(profileResult.data as unknown as ProfileRow[])
      }
      if (taskResult?.ok && Array.isArray(taskResult.data)) {
        setTaskRows(taskResult.data as unknown as TaskRow[])
      }
    } catch {
      // el inspector degrada a vacio, nunca rompe la app
    } finally {
      setLoading(false)
    }
  }, [query])

  useEffect(() => {
    if (!open) return
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [onClose, open])

  useEffect(() => {
    if (open) void refresh()
  }, [open, refresh])

  const invalidate = async (id: string) => {
    await window.ariaDesktop?.memoryInvalidate?.({ id })
    void refresh()
  }

  const removePreference = async (keyName: string) => {
    await window.ariaDesktop?.memoryDeletePreference?.({ keyName })
    void refresh()
  }

  const registerDecision = async () => {
    const order = ledgerOrder.trim()
    const opinion = ledgerOpinion.trim()
    const justification = ledgerJustification.trim()
    if (!order || !opinion) {
      setLedgerMsg({ ok: false, text: 'Falta la orden o tu opinión. La justificación es tu armadura: complétala también.' })
      return
    }
    setLedgerSaving(true)
    try {
      const stamp = new Date().toISOString()
      const log = await window.ariaDesktop?.memoryLog?.({
        scope: 'personal',
        author: 'user',
        category: 'decision',
        summary: `Orden ajena ejecutada: ${order}`,
        rationale: `Mi opinión: ${opinion}. Justificación: ${justification || 'pendiente de armar'}.`,
      })
      const seal = await window.ariaDesktop?.memoryForensicLog?.({
        eventType: 'raw_log',
        scope: 'personal',
        sessionId: 'decision-ledger',
        payload: `[decision-ledger ${stamp}]\nORDEN: ${order}\nMI OPINION: ${opinion}\nJUSTIFICACION: ${justification || 'pendiente'}\nEJECUTADA: si`,
        metadata: { order, opinion, justification, stamp },
      })
      if (log?.ok) {
        // Aviso explícito si el sello forense falla: la memoria existe pero
        // el respaldo verificable (hash) no (revisión FASE 2.5).
        if (seal?.ok === false) {
          setLedgerMsg({ ok: false, text: `Memoria registrada PERO el sello forense falló: ${seal.error ?? 'sin detalle'}` })
        } else {
          setLedgerMsg({ ok: true, text: 'Registrada con sello de tiempo y hash verificable.' })
        }
        setLedgerOrder('')
        setLedgerOpinion('')
        setLedgerJustification('')
        void refresh()
      } else {
        setLedgerMsg({ ok: false, text: `No se pudo registrar: ${log?.error ?? 'sin respuesta'}` })
      }
    } finally {
      setLedgerSaving(false)
    }
  }

  const statusLine = status
    ? `${String(status.episodicActive)} activas · ${String(status.profileFacts)} hechos · ${String(status.taskEntries ?? 0)} en tarea · ${status.onnx ? 'ONNX local' : 'fallback'} ${String(status.dimensions)}d`
    : 'Consultando motor…'
  const decisions = episodic.filter((item) => item.category === 'decision')

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: HUD_EASE }}
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 sm:p-8"
          style={{ background: 'rgba(8,9,10,0.7)', backdropFilter: 'blur(6px)' }}
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Inspector de memoria"
            initial={{ opacity: 0, y: 18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.22, ease: HUD_EASE }}
            onClick={(event) => event.stopPropagation()}
            className="relative flex max-h-[82vh] w-full max-w-[860px] flex-col overflow-hidden rounded-2xl border border-sky-core/25 bg-surface/90 shadow-e4 ring-1 ring-sky-core/10 backdrop-blur-2xl"
          >
            <InstrumentFrame />
            {/* header */}
            <div className="flex items-center gap-3 border-b border-hairline px-6 py-4">
              <span className="text-sky-core" style={{ filter: 'drop-shadow(0 0 5px rgba(56,189,248,0.5))' }}>
                <BrainMark size={18} />
              </span>
              <span className="font-mono text-[12px] tracking-[0.22em] text-ink-100">
                MEMORIA <span className="text-ink-600">/</span> KIVA
              </span>
              <span className="hidden truncate font-mono text-[10.5px] tracking-[0.08em] text-ink-400 sm:inline">
                {statusLine}
              </span>
              <span
                className="ml-auto flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[9.5px] tracking-[0.12em]"
                style={{ borderColor: `${operatorMeta.accent}55`, color: operatorMeta.accent }}
                title="El inspector lee solo lo que este interlocutor puede alcanzar"
              >
                <span className="size-1.5 rounded-full" style={{ backgroundColor: operatorMeta.accent, boxShadow: `0 0 6px ${operatorMeta.accent}` }} />
                {operatorMeta.tag} · {operatorMeta.tierCount} NIVEL{operatorMeta.tierCount > 1 ? 'ES' : ''}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void refresh()}
                  title="Refrescar"
                  aria-label="Refrescar memoria"
                  className="flex size-7 items-center justify-center rounded-md text-ink-400 transition-colors hover:bg-white/[0.05] hover:text-sky-core"
                >
                  <RefreshIcon spinning={loading} />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  title="Cerrar"
                  aria-label="Cerrar inspector de memoria"
                  className="flex size-7 items-center justify-center rounded-md text-ink-400 transition-colors hover:bg-white/[0.05] hover:text-ink-100"
                >
                  <CloseIcon />
                </button>
              </div>
            </div>

            {/* status line on mobile */}
            <div className="border-b border-hairline px-6 py-2 font-mono text-[10px] tracking-[0.08em] text-ink-400 sm:hidden">
              {statusLine}
            </div>

            {/* tabs + search */}
            <div role="tablist" aria-label="Vistas de memoria" className="flex items-center gap-2 overflow-x-auto border-b border-hairline px-6 py-3">
              {(['memorias', 'hechos', 'tarea', 'decisiones', 'context', 'identity', 'people', 'aspirations', 'forensic'] as InspectorTab[]).map((candidate) => {
                const on = candidate === tab
                const LABELS: Record<string, string> = {
                  memorias: 'MEMORIAS',
                  hechos: 'HECHOS',
                  tarea: 'TAREA',
                  decisiones: 'DECISIONES',
                  context: 'CONTEXTO',
                  identity: 'IDENTIDAD',
                  people: 'INTERLOCUTORES',
                  aspirations: 'ASPIRACIONES',
                  forensic: 'FORENSE',
                }
                return (
                  <button
                    key={candidate}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    ref={(el) => {
                      if (on && el) el.scrollIntoView({ block: 'nearest', inline: 'center' })
                    }}
                    onClick={() => setTab(candidate)}
                    className="shrink-0 rounded-md border px-3 py-1.5 font-mono text-[10px] tracking-[0.16em] transition-all duration-200 active:scale-[0.97]"
                    style={{
                      borderColor: on ? 'var(--color-sky-core)' : 'var(--color-hairline)',
                      color: on ? 'var(--color-sky-core)' : 'var(--color-ink-400)',
                      backgroundColor: on ? 'rgba(56,189,248,0.08)' : 'transparent',
                    }}
                  >
                    {LABELS[candidate] ?? candidate.toUpperCase()}
                  </button>
                )
              })}
              {tab === 'memorias' && (
                <div className="ml-auto flex shrink-0 items-center gap-2 rounded-md border border-hairline bg-surface-deep/60 px-2.5 py-1.5">
                  <span className="text-ink-600"><SearchIcon /></span>
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Buscar en la memoria…"
                    className="w-40 bg-transparent font-mono text-[11px] text-ink-100 placeholder:text-ink-600 focus:outline-none"
                  />
                </div>
              )}
            </div>

            {/* body */}
            <div key={tab} className={`min-h-0 flex-1 overflow-y-auto px-6 py-5 ${loading ? '' : 'animate-rise'}`} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {loading ? (
                <div className="space-y-3">
                  <div className="mb-4 flex items-center gap-2 font-mono text-[10.5px] tracking-[0.14em] text-sky-core/70">
                    <span className="size-1.5 rounded-full bg-sky-core" style={{ boxShadow: '0 0 6px var(--color-sky-core)', animation: 'halo-pulse 1.2s ease-in-out infinite' }} />
                    CONSULTANDO HOCMA·v6…
                  </div>
                  <LoadingRows />
                </div>
              ) : tab === 'memorias' ? (
                episodic.length === 0 ? (
                  <Empty text={query ? 'Sin memorias que coincidan con la búsqueda.' : 'Sin memorias todavía.'} />
                ) : (
                  <div className="space-y-3">
                    {episodic.map((item) => (
                      <article key={item.id} className="rounded-lg border border-hairline bg-surface-deep/40 p-3.5 transition-colors hover:border-hairline-strong">
                        <div className="flex flex-wrap items-center gap-2">
                          <Chip>{item.category}</Chip>
                          {item.privacy_tier ? (
                            <Chip color={item.privacy_tier === 'CONFIDENTIAL_VAULT' ? 'var(--color-rose-warn)' : item.privacy_tier === 'FAMILY_ONLY' ? 'var(--color-emerald-ok)' : 'var(--color-ink-400)'}>
                              {item.privacy_tier}
                            </Chip>
                          ) : null}
                          {item.is_immutable === 1 || item.is_immutable === true ? (
                            <span className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[9px] tracking-[0.14em]" style={{ borderColor: 'var(--color-amber-tac)', color: 'var(--color-amber-tac)' }}>
                              SELLADA
                            </span>
                          ) : null}
                          <span className="font-mono text-[10px] tracking-wide text-ink-600">
                            {item.timestamp.slice(0, 10)} · {item.scope}{item.projectId ? `/${item.projectId}` : ''}
                          </span>
                          <span
                            className="ml-auto font-mono text-[10px] tracking-[0.12em] uppercase"
                            style={{ color: STATUS_COLORS[item.status] ?? theme.textMuted }}
                          >
                            {item.status}
                          </span>
                          {canWrite && item.status === 'active' && (
                            <>
                              <button
                                type="button"
                                onClick={() => void invalidate(item.id)}
                                title="Invalidar (queda en el ledger para auditoría)"
                                className="flex size-6 items-center justify-center rounded text-ink-600 transition-colors hover:bg-white/[0.05] hover:text-rose-warn"
                              >
                                <CloseIcon size={12} />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setEraseConfirm({
                                    id: item.id,
                                    summary: item.summary,
                                  })
                                }
                                title="Borrar permanentemente (irrecuperable)"
                                className="flex size-6 items-center justify-center rounded text-ink-600 transition-colors hover:bg-white/[0.05] hover:text-rose-warn"
                              >
                                <TrashIcon />
                              </button>
                            </>
                          )}
                        </div>
                        <p className="mt-2 text-[14px] leading-[1.65] tracking-[-0.004em] text-pretty text-ink-100">{item.summary}</p>
                        {item.rationale && <p className="mt-1 text-[13px] leading-[1.6] text-pretty text-ink-400">{item.rationale}</p>}
                      </article>
                    ))}
                  </div>
                )
              ) : tab === 'hechos' ? (
                profile.length === 0 ? (
                  <Empty text="Sin hechos permanentes todavía." />
                ) : (
                  <div className="space-y-3">
                    {profile.map((fact) => (
                      <article key={fact.id} className="flex items-start gap-3 rounded-lg border border-hairline bg-surface-deep/40 p-3.5 transition-colors hover:border-hairline-strong">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Chip color="var(--color-emerald-ok)">{fact.category}</Chip>
                            <span className="font-mono text-[11px] tracking-[0.08em] text-sky-core">{fact.keyName}</span>
                          </div>
                          <p className="mt-1.5 text-[14px] leading-[1.65] tracking-[-0.004em] text-pretty text-ink-100">{fact.factValue}</p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-2">
                          <span className="font-mono text-[10px] tracking-wide text-ink-400 tabular-nums">
                            conf {fact.confidence.toFixed(2)}
                          </span>
                          <button
                            type="button"
                            onClick={() => void removePreference(fact.keyName)}
                            title="Eliminar hecho"
                            className="flex size-6 items-center justify-center rounded text-ink-600 transition-colors hover:bg-white/[0.05] hover:text-rose-warn"
                          >
                            <TrashIcon />
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )
              ) : WORKBENCH_TABS[tab] ? (
                <MemoryWorkbench kind={WORKBENCH_TABS[tab]} operatorLabel={operatorLabel} />
              ) : tab === 'tarea' ? (
                taskRows.length === 0 ? (
                  <Empty text="Sin estado de tarea por proyecto todavía. Se llena solo al conversar." />
                ) : (
                  <div className="space-y-3">
                    {taskRows.map((item, index) => (
                      <article key={`${item.scope}-${item.keyName}-${String(index)}`} className="rounded-lg border border-hairline bg-surface-deep/40 p-3.5">
                        <div className="flex items-center gap-2">
                          <Chip>{item.scope}{item.projectId ? `/${item.projectId}` : ''}</Chip>
                          <span className="font-mono text-[11px] tracking-[0.08em] text-emerald-ok">{item.keyName}</span>
                          <span className="ml-auto font-mono text-[10px] tracking-wide text-ink-600">{item.updatedAt.slice(0, 10)}</span>
                        </div>
                        <pre className="mt-2 overflow-x-auto rounded-md border border-hairline bg-obsidian/50 p-3 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-ink-400">
                          {item.valueJson.slice(0, 600)}
                        </pre>
                      </article>
                    ))}
                  </div>
                )
              ) : (
                <div className="space-y-4">
                  {!canWrite ? (
                    <div className="flex flex-col items-center gap-3 rounded-lg border border-amber-tac/25 bg-amber-tac/[0.04] px-6 py-10 text-center">
                      <span className="text-amber-tac"><LockIcon /></span>
                      <p className="max-w-sm font-mono text-[11px] leading-relaxed tracking-wide text-ink-400">
                        El ledger de decisiones es la bóveda confidencial del owner. El operador{' '}
                        <span style={{ color: operatorMeta.accent }}>{operatorMeta.tag}</span> no puede registrar ni leer esta armadura.
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-sky-core/20 bg-sky-core/[0.04] p-4">
                      <div className="flex items-start gap-2.5">
                        <span className="mt-0.5 text-sky-core"><SealIcon /></span>
                        <p className="text-[13px] leading-[1.6] text-pretty text-ink-400">
                          Alguien decidió sin pedirte opinión. Registra aquí: <span className="text-ink-100">orden</span>, tu
                          postura y tu justificación. KIVA sella esto con fecha y hash: <span className="text-sky-core">acatar sin perder autoría</span>.
                        </p>
                      </div>
                      <div className="mt-3.5 space-y-2">
                        {[
                          { v: ledgerOrder, set: setLedgerOrder, ph: 'La orden: qué decidieron, quién' },
                          { v: ledgerOpinion, set: setLedgerOpinion, ph: 'Mi opinión: qué habría hecho yo' },
                          { v: ledgerJustification, set: setLedgerJustification, ph: 'Mi justificación: por qué mi opción es mejor (tu armadura)' },
                        ].map((field, i) => (
                          <input
                            key={i}
                            value={field.v}
                            onChange={(event) => field.set(event.target.value)}
                            placeholder={field.ph}
                            className="w-full rounded-md border border-hairline bg-surface-deep/60 px-3 py-2.5 text-[13px] text-ink-100 placeholder:text-ink-600 transition-colors focus:border-sky-core/40 focus:outline-none"
                          />
                        ))}
                      </div>
                      <div className="mt-3 flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => void registerDecision()}
                          disabled={ledgerSaving}
                          className="inline-flex items-center gap-2 rounded-md border border-sky-core/40 px-3.5 py-2 font-mono text-[10px] tracking-[0.16em] text-sky-core transition-all duration-200 hover:bg-sky-core/10 active:scale-[0.98] disabled:opacity-50"
                        >
                          <PlusIcon />
                          {ledgerSaving ? 'SELLANDO…' : 'REGISTRAR'}
                        </button>
                        {ledgerMsg && (
                          <span
                            className="font-mono text-[10.5px] leading-snug tracking-wide"
                            style={{ color: ledgerMsg.ok ? 'var(--color-emerald-ok)' : 'var(--color-amber-tac)' }}
                          >
                            {ledgerMsg.text}
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {canWrite && decisions.length > 0 && (
                    <div className="space-y-3">
                      <div className="font-mono text-[10px] tracking-[0.18em] text-ink-600">LEDGER · {decisions.length}</div>
                      {decisions.map((item) => (
                        <article key={item.id} className="rounded-lg border border-hairline bg-surface-deep/40 p-3.5">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10px] tracking-wide text-ink-600">{item.timestamp.slice(0, 10)} · decision</span>
                            <span className="ml-auto inline-flex items-center gap-1 font-mono text-[9.5px] tracking-wide text-emerald-ok">
                              <SealIcon /> {item.id.replace('ep-', '')}
                            </span>
                          </div>
                          <p className="mt-2 text-[14px] leading-[1.65] tracking-[-0.004em] text-pretty text-ink-100">{item.summary}</p>
                          {item.rationale && <p className="mt-1 text-[13px] leading-[1.6] text-pretty text-ink-400">{item.rationale}</p>}
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
      {eraseConfirm ? (
        <div role="alertdialog" aria-modal="true" aria-label="Borrado permanente" className="fixed inset-0 z-[90] flex items-center justify-center bg-obsidian/70 p-4 backdrop-blur-sm" onClick={(e) => e.stopPropagation()}>
          <div className="w-full max-w-sm rounded-2xl border border-hairline bg-surface/95 p-5 shadow-e3" onClick={(e) => e.stopPropagation()}>
            <p className="font-mono text-[10px] tracking-[0.18em]" style={{ color: 'var(--color-rose-warn)' }}>
              CONFIRMACIÓN
            </p>
            <h3 className="mt-1.5 text-sm font-semibold text-ink-100">Borrar esta memoria permanentemente</h3>
            <p className="mt-2 text-[12.5px] leading-relaxed text-ink-400">
              Invalidar conserva trazabilidad en el ledger; BORRAR es irrecuperable. La memoria «{eraseConfirm.summary.slice(0, 120)}» desaparecerá sin copia.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={eraseBusy}
                onClick={() => setEraseConfirm(null)}
                className="rounded-md border border-hairline px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] text-ink-400 transition-colors hover:text-ink-100 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={eraseBusy}
                onClick={() => void erasePermanently(eraseConfirm.id)}
                className="rounded-md border px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] transition-all duration-200 active:scale-[0.98] disabled:opacity-40"
                style={{ borderColor: 'var(--color-rose-warn)', color: 'var(--color-rose-warn)' }}
              >
                {eraseBusy ? 'BORRANDO…' : 'BORRAR PARA SIEMPRE'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </AnimatePresence>
  )
}
