import { useMemo, useState } from 'react'
import { useModalChrome } from '../lib/useModalChrome'
import { MODES, SESSIONS, type Operator, type Session } from '../lib/kiva'

type Props = {
  open: boolean
  onClose: () => void
  onNew: () => void
  operator: Operator
  /** id of the chapter currently open in the console (drives the active marker) */
  activeSessionId: string | null
  /** open a chapter — clears the screen and aligns the lens */
  onOpenSession: (s: Session) => void
}

function CloseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  )
}
function SearchIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="M20 20l-4.7-4.7" />
    </svg>
  )
}
function PlusIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

/**
 * Chronological logbook (bitácora) — NOT parallel chats. Chapters of a single
 * continuous mind, grouped by day and tagged by project. Opening a chapter just
 * clears the screen for focus; KIVA's memory still spans every chapter.
 */
export function HistoryDrawer({ open, onClose, onNew, operator, activeSessionId, onOpenSession }: Props) {
  const [query, setQuery] = useState('')
  const panelRef = useModalChrome<HTMLElement>(open, onClose)

  // Dual-tenant isolation: a chapter belongs to exactly one tenant and never
  // crosses. A secondary operator (family / stranger) can never see the owner's
  // logbook — scoped to the active operator before any search.
  const tenantScoped = useMemo(
    () => SESSIONS.filter((s) => s.operator === operator.id),
    [operator.id],
  )

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return tenantScoped
    return tenantScoped.filter(
      (s) => s.title.toLowerCase().includes(q) || s.project.toLowerCase().includes(q),
    )
  }, [query, tenantScoped])

  // Group chapters into day buckets, preserving order of appearance.
  const groups = useMemo(() => {
    const map = new Map<string, Session[]>()
    for (const s of shown) {
      const list = map.get(s.day) ?? []
      list.push(s)
      map.set(s.day, list)
    }
    return [...map.entries()]
  }, [shown])

  let idx = 0

  return (
    <>
      {/* scrim */}
      <div
        onClick={onClose}
        className="fixed inset-0 z-40 bg-obsidian/50 backdrop-blur-[2px] transition-opacity duration-300"
        style={{ opacity: open ? 1 : 0, pointerEvents: open ? 'auto' : 'none' }}
      />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Bitácora de sesiones"
        aria-hidden={!open}
        inert={!open}
        tabIndex={-1}
        className="fixed top-0 bottom-0 left-0 z-50 flex w-80 flex-col border-r border-hairline bg-surface/85 backdrop-blur-2xl transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] outline-none"
        style={{ transform: open ? 'translateX(0)' : 'translateX(-100%)' }}
      >
        <div className="flex items-start justify-between border-b border-hairline px-4 py-3">
          <div className="min-w-0">
            <span className="flex items-center gap-2 font-mono text-[11px] tracking-[0.2em] text-ink-400">
              MEMORY <span className="text-ink-600">//</span> BITÁCORA
              <span
                className="rounded px-1.5 py-0.5 text-[9px] tracking-[0.15em]"
                style={{ color: operator.accent, backgroundColor: `${operator.accent}1a` }}
                title="Alcance dual-tenant — solo la bitácora de este operador"
              >
                {operator.tag.toUpperCase()}
              </span>
            </span>
            <span className="mt-1 block font-mono text-[9px] tracking-[0.22em] text-ink-600">
              PERSISTENT BRAIN <span className="text-ink-400">·</span> ACTIVE TIMELINES
            </span>
          </div>
          <button
            onClick={onClose}
            className="flex size-6 shrink-0 items-center justify-center rounded-md text-ink-600 transition-all duration-200 hover:bg-white/[0.06] hover:text-ink-100 active:scale-90"
            aria-label="Close history"
            title="Cerrar · Esc"
          >
            <CloseIcon />
          </button>
        </div>

        {/* search */}
        <div className="border-b border-hairline px-3 py-2.5">
          <div className="flex items-center gap-2 rounded-lg border border-hairline bg-surface-deep/60 px-2.5 py-1.5 transition-colors focus-within:border-sky-core/35">
            <span className="text-ink-600"><SearchIcon /></span>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar en la bitácora…"
              aria-label="Buscar en la bitácora"
              className="w-full bg-transparent font-mono text-[11px] text-ink-100 placeholder:text-ink-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {shown.length === 0 ? (
            <p className="px-3 py-10 text-center font-mono text-[11px] leading-relaxed tracking-wide text-ink-600">
              {query.trim()
                ? 'Sin capítulos que coincidan.'
                : `Sin bitácora para ${operator.label}. No cruza fronteras de tenant.`}
            </p>
          ) : (
            groups.map(([day, list]) => (
              <div key={day} className="mb-2">
                <div className="px-2 py-1.5 font-mono text-[9px] tracking-[0.24em] text-ink-600">{day}</div>
                <div className="space-y-1">
                  {list.map((s) => {
                    const m = MODES.find((mm) => mm.id === s.domain)
                    const i = idx++
                    const isActive = s.id === activeSessionId
                    return (
                      <button
                        key={s.id}
                        onClick={() => {
                          onOpenSession(s)
                          onClose()
                        }}
                        aria-current={isActive ? 'true' : undefined}
                        className="group relative block w-full overflow-hidden rounded-lg border border-transparent px-3 py-2.5 text-left transition-all duration-200 hover:translate-x-0.5 hover:border-hairline hover:bg-surface-deep/60"
                        style={{
                          borderColor: isActive ? 'var(--color-hairline)' : undefined,
                          backgroundColor: isActive ? 'var(--color-surface-deep)' : undefined,
                          animation: open ? `rise-in 0.4s cubic-bezier(0.22,1,0.36,1) both` : undefined,
                          animationDelay: open ? `${Math.min(i, 8) * 35}ms` : undefined,
                        }}
                      >
                        {/* active accent bar */}
                        <span
                          className="absolute top-2 bottom-2 left-0 w-0.5 rounded-full transition-opacity"
                          style={{ backgroundColor: 'var(--color-sky-core)', boxShadow: '0 0 8px var(--color-sky-core)', opacity: isActive ? 1 : 0 }}
                        />
                        <div className="flex items-center gap-2">
                          <span
                            className="size-1.5 shrink-0 rounded-full transition-colors"
                            style={{
                              backgroundColor: isActive ? 'var(--color-sky-core)' : 'transparent',
                              border: isActive ? 'none' : '1px solid var(--color-ink-600)',
                              boxShadow: isActive ? '0 0 6px var(--color-sky-core)' : 'none',
                            }}
                          />
                          <span className="truncate text-[13.5px] text-ink-100">{s.title}</span>
                        </div>
                        <div className="mt-1 flex items-center gap-2 pl-3.5 font-mono text-[10px] tracking-[0.12em] text-ink-600">
                          <span>{s.time} · {s.turns} TURNS</span>
                          <span className="text-ink-600">·</span>
                          <span
                            className="rounded px-1 tracking-[0.14em]"
                            style={{ color: m?.accent ?? 'var(--color-ink-400)', backgroundColor: `${m?.accent ?? '#adadb6'}1a` }}
                            title="Proyecto · aísla L1"
                          >
                            [{s.project}]
                          </span>
                          {m && (
                            <span className="flex items-center gap-1" title={`Registro dominante · ${m.name}`}>
                              <span className="size-1.5 rounded-full" style={{ backgroundColor: m.accent, boxShadow: `0 0 5px ${m.accent}` }} />
                            </span>
                          )}
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        {/* continuous-memory reassurance — the mind is one, sessions are chapters */}
        <div className="border-t border-hairline px-4 py-2 font-mono text-[9px] leading-relaxed tracking-[0.08em] text-ink-600">
          Una sola mente continua · la memoria (L2) abarca toda la bitácora, sin importar el capítulo abierto.
        </div>

        <div className="border-t border-hairline p-3">
          <button
            onClick={() => {
              onNew()
              onClose()
            }}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-hairline py-2 font-mono text-[11px] tracking-[0.2em] text-sky-core transition-all duration-200 hover:border-sky-core/40 hover:bg-sky-core/10 active:scale-[0.98]"
          >
            <PlusIcon />
            NUEVA LÍNEA DE TIEMPO
          </button>
        </div>
      </aside>
    </>
  )
}
