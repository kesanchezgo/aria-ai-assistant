import { useEffect, useMemo, useState } from 'react'
import { InstrumentFrame } from './InstrumentFrame'
import { useModalChrome } from '../lib/useModalChrome'
import { toast } from '../lib/toast'
import {
  MEMORY_STATUS_COLOR,
  SEED_EPISODIC,
  SEED_FACTS,
  SEED_TASKS,
  TIER_META,
  type EpisodicRow,
  type Operator,
  type ProfileRow,
  type TaskRow,
} from '../lib/kiva'

type Tab = 'memorias' | 'hechos' | 'tarea' | 'decisiones'

const TABS: { id: Tab; label: string }[] = [
  { id: 'memorias', label: 'MEMORIAS' },
  { id: 'hechos', label: 'HECHOS' },
  { id: 'tarea', label: 'TAREA' },
  { id: 'decisiones', label: 'DECISIONES' },
]

/* ── Bespoke vector icons (no icon library) ─────────────────────────── */
const ico = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

function BrainMark({ size = 16 }: { size?: number }) {
  // A cognitive core glyph: two mirrored lobes over a synaptic node
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...ico}>
      <path d="M12 5.5a3 3 0 0 0-5.2 2 2.6 2.6 0 0 0-1.3 4.2A2.7 2.7 0 0 0 7 16.4 2.6 2.6 0 0 0 12 17Z" />
      <path d="M12 5.5a3 3 0 0 1 5.2 2 2.6 2.6 0 0 1 1.3 4.2A2.7 2.7 0 0 1 17 16.4 2.6 2.6 0 0 1 12 17Z" />
      <path d="M12 5.5V17" strokeOpacity="0.5" />
      <circle cx="12" cy="11.2" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  )
}
function RefreshIcon({ spinning }: { spinning?: boolean }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      {...ico}
      style={spinning ? { animation: 'orbit-cw 0.7s linear infinite', transformOrigin: 'center' } : undefined}
    >
      <path d="M20 8a8 8 0 1 0 1.5 6" />
      <path d="M20 3v5h-5" />
    </svg>
  )
}
function SearchIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" {...ico}>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="M20 20l-4.7-4.7" />
    </svg>
  )
}
function CloseIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...ico}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  )
}
function TrashIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" {...ico}>
      <path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12" />
    </svg>
  )
}
function PlusIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" {...ico}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}
function SealIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" {...ico}>
      <path d="M12 3l7 3v5c0 4.4-3 7.6-7 9-4-1.4-7-4.6-7-9V6z" />
      <path d="M9.2 12l2 2 3.6-4" />
    </svg>
  )
}

/** Deterministic pseudo-SHA256 (12 hex chars) — mock provenance seal. */
function seal(input: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  const hex = (h >>> 0).toString(16).padStart(8, '0')
  return `${hex}${((h * 2654435761) >>> 0).toString(16).padStart(8, '0')}`.slice(0, 12)
}

const day = (iso: string) => iso.slice(0, 10)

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

function LockIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V7.5a4 4 0 0 1 8 0V11" />
    </svg>
  )
}

type Props = { open: boolean; onClose: () => void; operator: Operator }

export function MemoryInspector({ open, onClose, operator }: Props) {
  const [tab, setTab] = useState<Tab>('memorias')
  const [episodic, setEpisodic] = useState<EpisodicRow[]>(SEED_EPISODIC)
  const [facts, setFacts] = useState<ProfileRow[]>(SEED_FACTS)
  const [tasks] = useState<TaskRow[]>(SEED_TASKS)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)

  // decision-ledger form
  const [order, setOrder] = useState('')
  const [opinion, setOpinion] = useState('')
  const [justification, setJustification] = useState('')
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const panelRef = useModalChrome<HTMLDivElement>(open, onClose)

  // Surface a brief load pulse when the inspector opens, so it reads as if it's
  // querying the memory store rather than snapping to a static list.
  useEffect(() => {
    if (!open) return
    setLoading(true)
    const t = setTimeout(() => setLoading(false), 480)
    return () => clearTimeout(t)
  }, [open])

  const active = episodic.filter((e) => e.status === 'active').length
  const decisions = useMemo(() => episodic.filter((e) => e.category === 'decision'), [episodic])
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return episodic
    return episodic.filter(
      (e) => e.summary.toLowerCase().includes(q) || e.category.toLowerCase().includes(q) || (e.rationale ?? '').toLowerCase().includes(q),
    )
  }, [episodic, query])

  if (!open) return null

  const refresh = () => {
    setLoading(true)
    setTimeout(() => setLoading(false), 480)
  }

  const invalidate = (id: string) => {
    setEpisodic((rows) => rows.map((r) => (r.id === id ? { ...r, status: 'deprecated' } : r)))
    toast('Memoria invalidada · queda en el ledger', { tone: 'warn' })
  }

  const register = () => {
    if (!order.trim() || !opinion.trim()) {
      setMsg({ ok: false, text: 'Falta la orden o tu opinión. La justificación es tu armadura: complétala también.' })
      return
    }
    setSaving(true)
    const stamp = new Date().toISOString()
    setTimeout(() => {
      const row: EpisodicRow = {
        id: `ep-${seal(order + stamp)}`,
        timestamp: stamp,
        scope: 'personal',
        projectId: null,
        category: 'decision',
        summary: `Orden ajena ejecutada: ${order.trim()}`,
        rationale: `Mi opinión: ${opinion.trim()}. Justificación: ${justification.trim() || 'pendiente de armar'}.`,
        status: 'active',
        tier: 'CONFIDENTIAL_VAULT',
        immutable: true,
      }
      setEpisodic((rows) => [row, ...rows])
      setOrder('')
      setOpinion('')
      setJustification('')
      setSaving(false)
      toast(`Decisión sellada · ${seal(order + stamp)}`, { tone: 'ok' })
      setMsg({ ok: true, text: `Registrada con sello de tiempo y hash ${seal(order + stamp)} verificable.` })
      setTimeout(() => setMsg(null), 4000)
    }, 700)
  }

  const onnx = true
  const canRead = (t: EpisodicRow['tier'] | undefined) => operator.tiers.includes(t ?? 'PUBLIC_LEGACY')
  const canWrite = operator.canWriteMemory
  const statusLine = `${active} activas · ${facts.length} hechos · ${tasks.length} en tarea · ${onnx ? 'ONNX local' : 'fallback'} 384d`

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 sm:p-8">
      <div onClick={onClose} className="animate-scrim absolute inset-0 bg-obsidian/70 backdrop-blur-sm" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Inspector de memoria"
        tabIndex={-1}
        className="animate-settle relative flex max-h-[82vh] w-full max-w-[860px] flex-col overflow-hidden rounded-2xl border border-sky-core/25 bg-surface/90 shadow-e4 ring-1 ring-sky-core/10 backdrop-blur-2xl outline-none"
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
            className="ml-auto flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[9.5px] tracking-[0.12em]"
            style={{ borderColor: `${operator.accent}55`, color: operator.accent }}
            title={operator.toneHint}
          >
            <span className="size-1.5 rounded-full" style={{ backgroundColor: operator.accent, boxShadow: `0 0 6px ${operator.accent}` }} />
            {operator.tag.toUpperCase()} · {operator.tiers.length} NIVEL{operator.tiers.length > 1 ? 'ES' : ''}
          </span>
          <div className="flex items-center gap-1">
            <button
              onClick={refresh}
              title="Refrescar"
              aria-label="Refrescar memoria"
              className="flex size-7 items-center justify-center rounded-md text-ink-400 transition-colors hover:bg-white/[0.05] hover:text-sky-core"
            >
              <RefreshIcon spinning={loading} />
            </button>
            <button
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
        <div role="tablist" aria-label="Vistas de memoria" className="flex flex-wrap items-center gap-2 border-b border-hairline px-6 py-3">
          {TABS.map((t) => {
            const on = t.id === tab
            return (
              <button
                key={t.id}
                role="tab"
                aria-selected={on}
                onClick={() => setTab(t.id)}
                className="rounded-md border px-3 py-1.5 font-mono text-[10px] tracking-[0.16em] transition-all duration-200 active:scale-[0.97]"
                style={{
                  borderColor: on ? 'var(--color-sky-core)' : 'var(--color-hairline)',
                  color: on ? 'var(--color-sky-core)' : 'var(--color-ink-400)',
                  backgroundColor: on ? 'rgba(56,189,248,0.08)' : 'transparent',
                }}
              >
                {t.label}
              </button>
            )
          })}
          {tab === 'memorias' && (
            <div className="ml-auto flex items-center gap-2 rounded-md border border-hairline bg-surface-deep/60 px-2.5 py-1.5">
              <span className="text-ink-600"><SearchIcon /></span>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar en la memoria…"
                className="w-40 bg-transparent font-mono text-[11px] text-ink-100 placeholder:text-ink-600 focus:outline-none"
              />
            </div>
          )}
        </div>

        {/* body */}
        <div key={tab} className="animate-rise flex-1 overflow-y-auto px-6 py-5">
          {loading ? (
            <div className="space-y-3">
              <div className="mb-4 flex items-center gap-2 font-mono text-[10.5px] tracking-[0.14em] text-sky-core/70">
                <span className="size-1.5 rounded-full bg-sky-core" style={{ boxShadow: '0 0 6px var(--color-sky-core)', animation: 'halo-pulse 1.2s ease-in-out infinite' }} />
                CONSULTANDO HOCMA·v6…
              </div>
              <LoadingRows />
            </div>
          ) : tab === 'memorias' ? (
            shown.length === 0 ? (
              <Empty text={query ? 'Sin memorias que coincidan con la búsqueda.' : 'Sin memorias todavía.'} />
            ) : (
              <div className="space-y-3">
                {shown.map((e) => {
                  const tier = e.tier ?? 'PUBLIC_LEGACY'
                  const readable = canRead(tier)
                  const meta = TIER_META[tier]
                  return (
                    <article key={e.id} className="rounded-lg border border-hairline bg-surface-deep/40 p-3.5 transition-colors hover:border-hairline-strong">
                      <div className="flex flex-wrap items-center gap-2">
                        <Chip>{e.category}</Chip>
                        <span
                          className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[9px] tracking-[0.12em]"
                          style={{ borderColor: `${meta.color}55`, color: meta.color }}
                        >
                          {!readable && <LockIcon />}
                          {meta.label}
                        </span>
                        {e.immutable && (
                          <span className="inline-flex items-center gap-1 font-mono text-[9px] tracking-[0.12em] text-ink-600" title="Memoria sellada · sólo el owner puede superseder">
                            <LockIcon /> SELLADA
                          </span>
                        )}
                        <span className="font-mono text-[10px] tracking-wide text-ink-600">
                          {day(e.timestamp)} · {e.scope}{e.projectId ? `/${e.projectId}` : ''}
                        </span>
                        <span
                          className="ml-auto font-mono text-[10px] tracking-[0.12em] uppercase"
                          style={{ color: MEMORY_STATUS_COLOR[e.status] }}
                        >
                          {e.status}
                        </span>
                        {readable && canWrite && e.status === 'active' && (
                          <button
                            onClick={() => invalidate(e.id)}
                            title="Invalidar (queda en el ledger para auditoría)"
                            className="flex size-6 items-center justify-center rounded text-ink-600 transition-colors hover:bg-white/[0.05] hover:text-rose-warn"
                          >
                            <CloseIcon size={12} />
                          </button>
                        )}
                      </div>
                      {readable ? (
                        <>
                          <p className="mt-2 text-[14px] leading-[1.65] tracking-[-0.004em] text-pretty text-ink-100">{e.summary}</p>
                          {e.rationale && <p className="mt-1 text-[13px] leading-[1.6] text-pretty text-ink-400">{e.rationale}</p>}
                        </>
                      ) : (
                        <div className="mt-2 flex items-center gap-2 rounded-md border border-hairline bg-obsidian/40 px-3 py-2.5 font-mono text-[11px] tracking-wide text-ink-600">
                          <LockIcon />
                          Contenido restringido · fuera del alcance de {operator.tag}
                        </div>
                      )}
                    </article>
                  )
                })}
              </div>
            )
          ) : tab === 'hechos' ? (
            facts.length === 0 ? (
              <Empty text="Sin hechos permanentes todavía." />
            ) : (
              <div className="space-y-3">
                {facts.map((f) => (
                  <article key={f.id} className="flex items-start gap-3 rounded-lg border border-hairline bg-surface-deep/40 p-3.5 transition-colors hover:border-hairline-strong">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Chip color="var(--color-emerald-ok)">{f.category}</Chip>
                        <span className="font-mono text-[11px] tracking-[0.08em] text-sky-core">{f.keyName}</span>
                      </div>
                      <p className="mt-1.5 text-[14px] leading-[1.65] tracking-[-0.004em] text-pretty text-ink-100">{f.factValue}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-2">
                      <span className="font-mono text-[10px] tracking-wide text-ink-400 tabular-nums">
                        conf {f.confidence.toFixed(2)}
                      </span>
                      {canWrite && (
                        <button
                          onClick={() => {
                            setFacts((rows) => rows.filter((r) => r.keyName !== f.keyName))
                            toast(`Hecho eliminado · ${f.keyName}`, { tone: 'warn' })
                          }}
                          title="Eliminar hecho"
                          className="flex size-6 items-center justify-center rounded text-ink-600 transition-colors hover:bg-white/[0.05] hover:text-rose-warn"
                        >
                          <TrashIcon />
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )
          ) : tab === 'tarea' ? (
            tasks.length === 0 ? (
              <Empty text="Sin estado de tarea por proyecto todavía. Se llena solo al conversar." />
            ) : (
              <div className="space-y-3">
                {tasks.map((t) => (
                  <article key={`${t.scope}-${t.keyName}`} className="rounded-lg border border-hairline bg-surface-deep/40 p-3.5">
                    <div className="flex items-center gap-2">
                      <Chip>{t.scope}{t.projectId ? `/${t.projectId}` : ''}</Chip>
                      <span className="font-mono text-[11px] tracking-[0.08em] text-emerald-ok">{t.keyName}</span>
                      <span className="ml-auto font-mono text-[10px] tracking-wide text-ink-600">{day(t.updatedAt)}</span>
                    </div>
                    <pre className="mt-2 overflow-x-auto rounded-md border border-hairline bg-obsidian/50 p-3 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-ink-400">
                      {t.valueJson}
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
                    <span style={{ color: operator.accent }}>{operator.tag}</span> no puede registrar ni leer esta armadura.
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
                    { v: order, set: setOrder, ph: 'La orden: qué decidieron, quién' },
                    { v: opinion, set: setOpinion, ph: 'Mi opinión: qué habría hecho yo' },
                    { v: justification, set: setJustification, ph: 'Mi justificación: por qué mi opción es mejor (tu armadura)' },
                  ].map((f, i) => (
                    <input
                      key={i}
                      value={f.v}
                      onChange={(e) => f.set(e.target.value)}
                      placeholder={f.ph}
                      className="w-full rounded-md border border-hairline bg-surface-deep/60 px-3 py-2.5 text-[13px] text-ink-100 placeholder:text-ink-600 transition-colors focus:border-sky-core/40 focus:outline-none"
                    />
                  ))}
                </div>
                <div className="mt-3 flex items-center gap-3">
                  <button
                    onClick={register}
                    disabled={saving}
                    className="inline-flex items-center gap-2 rounded-md border border-sky-core/40 px-3.5 py-2 font-mono text-[10px] tracking-[0.16em] text-sky-core transition-all duration-200 hover:bg-sky-core/10 active:scale-[0.98] disabled:opacity-50"
                  >
                    <PlusIcon />
                    {saving ? 'SELLANDO…' : 'REGISTRAR'}
                  </button>
                  {msg && (
                    <span
                      className="font-mono text-[10.5px] leading-snug tracking-wide"
                      style={{ color: msg.ok ? 'var(--color-emerald-ok)' : 'var(--color-amber-tac)' }}
                    >
                      {msg.text}
                    </span>
                  )}
                </div>
              </div>
              )}

              {canWrite && decisions.length > 0 && (
                <div className="space-y-3">
                  <div className="font-mono text-[10px] tracking-[0.18em] text-ink-600">LEDGER · {decisions.length}</div>
                  {decisions.map((e) => (
                    <article key={e.id} className="rounded-lg border border-hairline bg-surface-deep/40 p-3.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[10px] tracking-wide text-ink-600">{day(e.timestamp)} · decision</span>
                        <span className="ml-auto inline-flex items-center gap-1 font-mono text-[9.5px] tracking-wide text-emerald-ok">
                          <SealIcon /> {e.id.replace('ep-', '')}
                        </span>
                      </div>
                      <p className="mt-2 text-[14px] leading-[1.65] tracking-[-0.004em] text-pretty text-ink-100">{e.summary}</p>
                      {e.rationale && <p className="mt-1 text-[13px] leading-[1.6] text-pretty text-ink-400">{e.rationale}</p>}
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
