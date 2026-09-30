import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export type Command = {
  id: string
  label: string
  /** short right-aligned context (e.g. current value, shortcut) */
  hint?: string
  group: string
  /** extra search terms beyond the label */
  keywords?: string
  /** marks the currently-active choice (e.g. the live focus lens) */
  active?: boolean
  accent?: string
  run: () => void
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

const g = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }

function SearchGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" {...g} strokeWidth={1.6}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.2-3.2" />
    </svg>
  )
}

// Per-group glyphs — a scannable icon system so the palette reads as an
// instrument, not a text list. All hand-drawn, no icon library.
function GroupGlyph({ group }: { group: string }) {
  const p = { width: 14, height: 14, viewBox: '0 0 24 24', ...g }
  switch (group) {
    case 'Navegación': return (<svg {...p}><path d="M12 3l7 4v10l-7 4-7-4V7l7-4Z" /><path d="M12 12l7-4M12 12v9M12 12L5 8" /></svg>)
    case 'Enfoque': return (<svg {...p}><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" /><path d="M12 1v3M12 20v3M1 12h3M20 12h3" /></svg>)
    case 'Sesión': return (<svg {...p}><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></svg>)
    case 'Interlocutor': return (<svg {...p}><circle cx="12" cy="8" r="3.2" /><path d="M5 20c0-3.3 3-5.5 7-5.5s7 2.2 7 5.5" /></svg>)
    case 'Sistema': return (<svg {...p}><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2" /></svg>)
    case 'Diagnóstico': return (<svg {...p}><path d="M3 12h4l2 6 4-14 2 8h6" /></svg>)
    default: return (<svg {...p}><circle cx="12" cy="12" r="2" /></svg>)
  }
}

/**
 * Command palette — the keyboard spine of the console. ⌘K anywhere summons it;
 * type to filter, ↑↓ to move, ⏎ to run, esc to dismiss. A JARVIS-grade console
 * is driven by intent, not by hunting for buttons.
 */
export function CommandPalette({
  open,
  onClose,
  commands,
}: {
  open: boolean
  onClose: () => void
  commands: Command[]
}) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (open) {
      setQuery('')
      setActive(0)
      // focus after the panel mounts
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [open])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return commands
    return commands.filter((c) => `${c.label} ${c.keywords ?? ''} ${c.group}`.toLowerCase().includes(q))
  }, [commands, query])

  // Group preserving first-seen order
  const groups = useMemo(() => {
    const map = new Map<string, Command[]>()
    for (const c of filtered) {
      const list = map.get(c.group) ?? []
      list.push(c)
      map.set(c.group, list)
    }
    return [...map.entries()]
  }, [filtered])

  // Keep the active index in range as the filter narrows
  useEffect(() => {
    setActive((a) => Math.min(a, Math.max(0, filtered.length - 1)))
  }, [filtered.length])

  // Scroll the active row into view
  useEffect(() => {
    if (!open) return
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  if (!open) return null

  const runAt = (i: number) => {
    const cmd = filtered[i]
    if (!cmd) return
    onClose()
    cmd.run()
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => (a + 1) % Math.max(1, filtered.length))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => (a - 1 + filtered.length) % Math.max(1, filtered.length))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      runAt(active)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    }
  }

  // flat index counter across groups
  let flat = -1

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-start justify-center px-4 pt-[16vh]">
      <div onClick={onClose} className="animate-scrim absolute inset-0 bg-obsidian/60 backdrop-blur-sm" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Paleta de comandos"
        className="animate-settle relative flex max-h-[62vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-hairline-strong bg-surface/90 shadow-e4 backdrop-blur-2xl"
      >
        {/* search */}
        <div className="flex items-center gap-3 border-b border-hairline px-4 py-3">
          <span className="text-sky-core/70">
            <SearchGlyph />
          </span>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKey}
            placeholder="Escribe un comando o busca…"
            aria-label="Buscar comando"
            role="combobox"
            aria-expanded="true"
            aria-controls="cmdk-list"
            className="w-full bg-transparent text-[14px] text-ink-100 placeholder:text-ink-600 focus:outline-none"
          />
          <kbd className="shrink-0 rounded border border-hairline px-1.5 py-0.5 font-mono text-[10px] tracking-widest text-ink-600">
            {isMac ? '⌘K' : 'Ctrl K'}
          </kbd>
        </div>

        {/* results */}
        <div ref={listRef} id="cmdk-list" role="listbox" className="flex-1 overflow-y-auto p-2">
          {filtered.length === 0 && (
            <div className="flex flex-col items-center gap-2.5 px-3 py-12 text-center">
              <span className="text-ink-700"><SearchGlyph /></span>
              <span className="font-mono text-[11px] tracking-wide text-ink-500">Sin comandos para «{query}»</span>
              <span className="font-mono text-[9px] tracking-[0.14em] text-ink-700 uppercase">prueba «memoria», «lente» o «tema»</span>
            </div>
          )}
          {groups.map(([group, items]) => (
            <div key={group} className="mb-1.5">
              <div className="flex items-center gap-2 px-2.5 pt-2 pb-1.5">
                <span className="text-ink-700"><GroupGlyph group={group} /></span>
                <span className="font-mono text-[9px] tracking-[0.2em] text-ink-600 uppercase">{group}</span>
                <span className="h-px flex-1 bg-hairline/70" />
                <span className="font-mono text-[9px] tabular-nums text-ink-700">{items.length}</span>
              </div>
              {items.map((c) => {
                flat += 1
                const idx = flat
                const on = idx === active
                const accent = c.accent ?? 'var(--color-sky-core)'
                return (
                  <button
                    key={c.id}
                    data-idx={idx}
                    role="option"
                    aria-selected={on}
                    onMouseMove={() => setActive(idx)}
                    onClick={() => runAt(idx)}
                    className="group/cmd relative flex w-full items-center gap-3 rounded-lg py-2 pr-2.5 pl-3 text-left transition-colors duration-100"
                    style={{ backgroundColor: on ? 'var(--color-surface-deep)' : 'transparent' }}
                  >
                    {/* active rail — accent-tinted, glows on the selected row */}
                    <span
                      className="absolute inset-y-1.5 left-0 w-[2px] rounded-full transition-all duration-150"
                      style={{
                        backgroundColor: on ? accent : 'transparent',
                        boxShadow: on ? `0 0 7px ${accent}` : 'none',
                      }}
                    />
                    <span
                      className="flex size-6 shrink-0 items-center justify-center rounded-md border transition-colors duration-150"
                      style={{
                        color: on || c.active ? accent : 'var(--color-ink-500)',
                        borderColor: on ? `color-mix(in srgb, ${accent} 45%, transparent)` : 'var(--color-hairline)',
                        backgroundColor: on ? `color-mix(in srgb, ${accent} 12%, transparent)` : 'transparent',
                      }}
                    >
                      <GroupGlyph group={c.group} />
                    </span>
                    <span
                      className="flex-1 truncate text-[12.5px] tracking-[0.01em]"
                      style={{ color: on ? 'var(--color-ink-100)' : 'var(--color-ink-300)' }}
                    >
                      {c.label}
                    </span>
                    {c.active && (
                      <span
                        className="flex shrink-0 items-center gap-1 rounded-sm px-1.5 py-0.5 font-mono text-[8px] tracking-[0.12em]"
                        style={{ color: accent, backgroundColor: `color-mix(in srgb, ${accent} 15%, transparent)` }}
                      >
                        <span className="size-1 rounded-full" style={{ backgroundColor: accent, boxShadow: `0 0 4px ${accent}` }} />
                        ACTIVO
                      </span>
                    )}
                    {c.hint && (
                      <kbd className="shrink-0 rounded border border-hairline px-1.5 py-0.5 font-mono text-[9px] tracking-wide text-ink-600">{c.hint}</kbd>
                    )}
                    {/* enter affordance on the active row */}
                    {on && !c.hint && (
                      <span className="shrink-0 font-mono text-[11px] text-ink-600 transition-opacity" style={{ color: accent }}>⏎</span>
                    )}
                  </button>
                )
              })}
            </div>
          ))}
        </div>

        {/* footer hints */}
        <div className="flex items-center gap-4 border-t border-hairline px-4 py-2 font-mono text-[9.5px] tracking-[0.1em] text-ink-600">
          <span className="flex items-center gap-1.5"><Key>↑</Key><Key>↓</Key> navegar</span>
          <span className="flex items-center gap-1.5"><Key>⏎</Key> ejecutar</span>
          <span className="flex items-center gap-1.5"><Key>esc</Key> cerrar</span>
          <span className="ml-auto tabular-nums text-ink-700">{filtered.length} comando{filtered.length === 1 ? '' : 's'}</span>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function Key({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex min-w-4 items-center justify-center rounded border border-hairline px-1 py-0.5 text-ink-400">
      {children}
    </kbd>
  )
}
