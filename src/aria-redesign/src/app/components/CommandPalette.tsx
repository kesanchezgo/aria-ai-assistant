import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Search } from 'lucide-react'
import { motion } from 'motion/react'
import { useTheme } from '../ThemeContext'
import { useModalChrome } from '../../lib/useModalChrome'

export interface KivaCommand {
  id: string
  label: string
  group: string
  keywords?: string
  hint?: string
  active?: boolean
  accent?: string
  run: () => void
}

interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  commands: KivaCommand[]
}

const groupGlyphStyle = { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }

/** Per-group glyphs — a scannable icon system so the palette reads as an
    instrument, not a text list. All hand-drawn, no icon library. */
function GroupGlyph({ group }: { group: string }) {
  switch (group) {
    case 'Navegación': return (<svg {...groupGlyphStyle}><path d="M12 3l7 4v10l-7 4-7-4V7l7-4Z" /><path d="M12 12l7-4M12 12v9M12 12L5 8" /></svg>)
    case 'Enfoque': return (<svg {...groupGlyphStyle}><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" /><path d="M12 1v3M12 20v3M1 12h3M20 12h3" /></svg>)
    case 'Sesión': return (<svg {...groupGlyphStyle}><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></svg>)
    case 'Interlocutor': return (<svg {...groupGlyphStyle}><circle cx="12" cy="8" r="3.2" /><path d="M5 20c0-3.3 3-5.5 7-5.5s7 2.2 7 5.5" /></svg>)
    case 'Sistema': return (<svg {...groupGlyphStyle}><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2" /></svg>)
    case 'Diagnóstico': return (<svg {...groupGlyphStyle}><path d="M3 12h4l2 6 4-14 2 8h6" /></svg>)
    default: return (<svg {...groupGlyphStyle}><circle cx="12" cy="12" r="2" /></svg>)
  }
}

function Key({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex min-w-4 items-center justify-center rounded border border-hairline px-1 py-0.5 text-ink-400">
      {children}
    </kbd>
  )
}

export default function CommandPalette({ open, onClose, commands }: CommandPaletteProps) {
  const { theme } = useTheme()
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)
  // Chrome de modal compartido: Tab/stack/Escape (V2); el foco inicial sigue
  // en el buscador vía inputRef.current?.focus() tras abrir.
  const panelRef = useModalChrome<HTMLDivElement>(open, onClose)
  const listRef = useRef<HTMLDivElement | null>(null)

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    if (!normalized) return commands
    return commands.filter((command) =>
      `${command.label} ${command.group} ${command.keywords ?? ''}`.toLowerCase().includes(normalized),
    )
  }, [commands, query])

  const groups = useMemo(() => {
    const result = new Map<string, KivaCommand[]>()
    for (const command of filtered) {
      const group = result.get(command.group) ?? []
      group.push(command)
      result.set(command.group, group)
    }
    return Array.from(result.entries())
  }, [filtered])

  useEffect(() => {
    if (!open) return
    window.requestAnimationFrame(() => inputRef.current?.focus())
  }, [open])

  const safeActiveIndex = Math.min(activeIndex, Math.max(0, filtered.length - 1))

  useEffect(() => {
    if (!open) return
    listRef.current?.querySelector<HTMLElement>(`[data-command-index="${safeActiveIndex}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [open, safeActiveIndex])

  if (!open) return null

  const runCommand = (index: number) => {
    const command = filtered[index]
    if (!command) return
    onClose()
    command.run()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => (index + 1) % Math.max(filtered.length, 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => (index - 1 + filtered.length) % Math.max(filtered.length, 1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      runCommand(safeActiveIndex)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    }
  }

  let flatIndex = -1

  return (
    <div className="fixed inset-0 z-90 flex items-start justify-center px-4 pt-[16vh]">
      <button
        type="button"
        aria-label="Cerrar paleta de comandos"
        className="absolute inset-0 cursor-default border-0 bg-obsidian/60 p-0 backdrop-blur-sm"
        onClick={onClose}
      />
      <motion.div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Paleta de comandos"
        initial={{ opacity: 0, y: 10, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 10, scale: 0.98 }}
        className="relative flex max-h-[62vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border shadow-e4 backdrop-blur-2xl"
        style={{
          backgroundColor: `color-mix(in srgb, ${theme.bgCard} 90%, transparent)`,
          borderColor: theme.border,
        }}
      >
        <div className="flex items-center gap-3 border-b px-4 py-3" style={{ borderColor: theme.borderDim }}>
          <Search size={15} style={{ color: theme.primary, opacity: 0.7 }} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            role="combobox"
            aria-label="Buscar comando"
            aria-expanded="true"
            className="w-full bg-transparent text-[14px] outline-none placeholder:text-[color:var(--aria-text-muted)]"
            style={{ color: theme.textPrimary, caretColor: theme.primary }}
            placeholder="Escribe un comando o busca…"
          />
          <kbd className="shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] tracking-widest" style={{ borderColor: theme.borderDim, color: theme.textGhost }}>
            {typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}
          </kbd>
        </div>

        <div ref={listRef} role="listbox" className="min-h-0 flex-1 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-2.5 px-3 py-12 text-center">
              <Search size={16} style={{ color: theme.textVGhost }} />
              <span className="font-mono text-[11px]" style={{ color: theme.textMuted }}>Sin comandos para «{query}»</span>
              <span className="font-mono text-[9px] tracking-[0.14em]" style={{ color: theme.textVGhost }}>PRUEBA «MEMORIA», «LENTE» O «TEMA»</span>
            </div>
          ) : null}

          {groups.map(([group, items]) => (
            <section key={group} className="mb-1.5">
              <div className="flex items-center gap-2 px-2.5 pb-1.5 pt-2">
                <span className="font-mono text-[14px]" style={{ color: theme.textVGhost }}>{<GroupGlyph group={group} />}</span>
                <span className="font-mono text-[9px] tracking-[0.2em]" style={{ color: theme.textMuted }}>{group.toUpperCase()}</span>
                <span className="h-px flex-1" style={{ backgroundColor: theme.borderDim }} />
                <span className="font-mono text-[9px] tabular-nums" style={{ color: theme.textVGhost }}>{items.length}</span>
              </div>
              {items.map((command) => {
                flatIndex += 1
                const index = flatIndex
                const selected = index === safeActiveIndex
                const accent = command.accent ?? theme.primary
                return (
                  <button
                    key={command.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-command-index={index}
                    onMouseMove={() => setActiveIndex(index)}
                    onClick={() => runCommand(index)}
                    className="relative flex w-full items-center gap-3 rounded-lg py-2 pr-2.5 pl-3 text-left transition-colors"
                    style={{ backgroundColor: selected ? theme.bgHover : 'transparent' }}
                  >
                    <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full" style={{ backgroundColor: selected ? accent : 'transparent', boxShadow: selected ? `0 0 7px ${accent}` : 'none' }} />
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-md border font-mono text-[13px]" style={{ color: selected || command.active ? accent : theme.textMuted, borderColor: selected ? `color-mix(in srgb, ${accent} 45%, transparent)` : theme.borderDim, backgroundColor: selected ? `color-mix(in srgb, ${accent} 7%, transparent)` : 'transparent' }}>
                      <GroupGlyph group={group} />
                    </span>
                    <span className="flex-1 truncate text-[12.5px] tracking-[0.01em]" style={{ color: selected ? theme.textPrimary : theme.textSec }}>{command.label}</span>
                    {command.active ? (
                      <span className="flex shrink-0 items-center gap-1 rounded-sm px-1.5 py-0.5 font-mono text-[8px] tracking-[0.12em]" style={{ color: accent, backgroundColor: `color-mix(in srgb, ${accent} 15%, transparent)` }}>
                        <span className="size-1 rounded-full" style={{ backgroundColor: accent, boxShadow: `0 0 4px ${accent}` }} />
                        ACTIVO
                      </span>
                    ) : null}
                    {command.hint ? <kbd className="shrink-0 rounded border px-1.5 py-0.5 font-mono text-[9px]" style={{ borderColor: theme.borderDim, color: theme.textGhost }}>{command.hint}</kbd> : null}
                    {selected && !command.hint ? <span className="shrink-0 font-mono text-[11px] transition-opacity" style={{ color: accent }}>⏎</span> : null}
                  </button>
                )
              })}
            </section>
          ))}
        </div>

        <div className="flex items-center gap-4 border-t px-4 py-2 font-mono text-[9.5px] tracking-[0.1em]" style={{ borderColor: theme.borderDim, color: theme.textGhost }}>
          <span className="flex items-center gap-1.5"><Key>↑</Key><Key>↓</Key> navegar</span>
          <span className="flex items-center gap-1.5"><Key>⏎</Key> ejecutar</span>
          <span className="flex items-center gap-1.5"><Key>esc</Key> cerrar</span>
          <span className="ml-auto tabular-nums" style={{ color: theme.textVGhost }}>{filtered.length} comando{filtered.length === 1 ? '' : 's'}</span>
        </div>
      </motion.div>
    </div>
  )
}
