import { useEffect } from 'react'
import type { RefObject } from 'react'
import type { CoreState, Mode, Operator } from '../lib/kiva'
import { ListenControl } from './ListenControl'

const STATE_COLOR: Record<CoreState, string> = {
  idle: 'var(--color-sky-core)',
  listening: 'var(--color-emerald-ok)',
  thinking: 'var(--color-amber-tac)',
  speaking: 'var(--color-sky-core)',
}

type Props = {
  value: string
  onChange: (v: string) => void
  onSubmit: () => void
  operator: Operator
  coreState: CoreState
  listening: boolean
  onToggleMic: () => void
  sys: boolean
  mic: boolean
  onSetSource: (sys: boolean, mic: boolean) => void
  elapsed: number
  /** shared ref so the command palette can focus the composer */
  inputRef: RefObject<HTMLTextAreaElement | null>
  /** open the command palette (⌘K) */
  onOpenPalette: () => void
  /** contextual prompt keyed to the active lens */
  placeholder?: string
  /** the effective register the composer is speaking in */
  activeMode: Mode
  /** whether KIVA is self-selecting the register */
  isAuto: boolean
}

function fmt(s: number) {
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

export function Omnibar({
  value,
  onChange,
  onSubmit,
  operator,
  coreState,
  listening,
  onToggleMic,
  sys,
  mic,
  onSetSource,
  elapsed,
  inputRef,
  onOpenPalette,
  placeholder = 'Consulta al gemelo cognitivo…',
  activeMode,
  isAuto,
}: Props) {
  const ref = inputRef
  const busy = coreState === 'thinking'
  const stateColor = STATE_COLOR[coreState]
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

  // Elastic textarea
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = Math.min(el.scrollHeight, 160) + 'px'
  }, [value])

  // ⌘K now belongs to the command palette (handled globally in App). The
  // composer stays reachable from there ("Enfocar compositor").

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-30 flex justify-center px-4">
      <div className="pointer-events-auto relative w-full max-w-2xl overflow-hidden rounded-2xl border border-hairline bg-surface/80 shadow-e3 backdrop-blur-2xl transition-all duration-300 focus-within:border-sky-core/35 focus-within:shadow-[0_0_0_1px_rgba(56,189,248,0.22),var(--shadow-e3)]">
        {/* top-edge scan — a state-tinted light traveling the composer's rail,
            so the bar reads as a live instrument surface, not a text box */}
        <span
          className="pointer-events-none absolute inset-x-0 top-0 h-px"
          style={{ background: `linear-gradient(90deg, transparent, ${stateColor}, transparent)`, width: '22%', animation: 'omni-scan 6s ease-in-out infinite', opacity: 0.7 }}
        />

        <div className="flex items-end gap-3 px-3 py-2.5">
          {/* active register — the console shows the lens it's speaking in, framed
              like a targeting readout; AUTO means KIVA is self-selecting */}
          <div
            className="hidden shrink-0 items-center gap-1.5 self-center rounded-lg border px-2 py-1 sm:flex"
            style={{ borderColor: `color-mix(in srgb, ${activeMode.accent} 30%, transparent)` }}
            title={isAuto ? `Enfoque adaptativo · ${activeMode.label}` : `Lente fijado · ${activeMode.label}`}
          >
            <span
              className="size-1.5 rounded-full"
              style={{ backgroundColor: activeMode.accent, boxShadow: `0 0 6px ${activeMode.accent}` }}
            />
            {isAuto && <span className="font-mono text-[9px] tracking-[0.16em] text-ink-600">AUTO</span>}
            <span className="font-mono text-[10px] tracking-[0.15em]" style={{ color: activeMode.accent }}>
              {activeMode.label}
            </span>
          </div>

          {/* elastic textarea */}
          <textarea
            ref={ref}
            rows={1}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                onSubmit()
              }
            }}
            placeholder={placeholder}
            className="max-h-40 flex-1 resize-none self-center bg-transparent py-1 text-[15px] leading-relaxed text-ink-100 placeholder:text-ink-600 focus:outline-none"
          />

          {/* session timer / Ctrl+K hint */}
          {listening ? (
            <span className="shrink-0 self-center font-mono text-[11px] tracking-widest text-emerald-ok tabular-nums">
              {fmt(elapsed)}
            </span>
          ) : (
            !value && (
              <button
                type="button"
                onClick={onOpenPalette}
                title="Paleta de comandos"
                aria-label="Abrir paleta de comandos"
                className="hidden shrink-0 self-center rounded border border-hairline px-1.5 py-0.5 font-mono text-[10px] tracking-widest text-ink-600 transition-colors hover:border-sky-core/35 hover:text-sky-core sm:block"
              >
                {isMac ? '⌘K' : 'Ctrl+K'}
              </button>
            )
          )}

          {/* one intelligent listen control — press to start (KIVA already knows
              the source from the lens); the caret reveals the source override */}
          <ListenControl
            listening={listening}
            onToggle={onToggleMic}
            sys={sys}
            mic={mic}
            onSetSource={onSetSource}
            variant="compact"
          />

          {/* send / stop */}
          <button
            onClick={onSubmit}
            disabled={!value.trim() && !busy}
            className="flex size-8 shrink-0 items-center justify-center self-center rounded-lg text-obsidian transition-all duration-200 hover:brightness-110 active:scale-95 focus-visible:ring-2 focus-visible:ring-sky-core/50 focus-visible:outline-none disabled:opacity-30 disabled:hover:brightness-100"
            style={{
              backgroundColor: busy ? 'var(--color-amber-tac)' : 'var(--color-sky-core)',
              boxShadow: value.trim() || busy ? `0 0 14px ${busy ? 'rgba(245,158,11,0.45)' : 'rgba(56,189,248,0.45)'}` : 'none',
            }}
            aria-label={busy ? 'Stop' : 'Send'}
          >
            {busy ? (
              <span className="size-2.5 rounded-[2px] bg-obsidian" />
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                <path
                  d="M5 12h14M13 6l6 6-6 6"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
