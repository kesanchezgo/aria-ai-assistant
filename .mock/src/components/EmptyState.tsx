import { SEED_PROMPTS, sourceListenCta, type FocusId, type Mode, type Operator, type Session } from '../lib/kiva'

/* ── Custom vector glyphs (no icon library) ───────────────────────── */
const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

function ResumeGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" {...S}>
      <path d="M4 12a8 8 0 1 0 2.3-5.6" />
      <path d="M4 4v3h3" />
      <path d="M12 8v4l3 1.6" />
    </svg>
  )
}
function SparkGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" {...S}>
      <path d="M12 3l1.7 6.3L20 11l-6.3 1.7L12 21l-1.7-8.3L4 11l6.3-1.7L12 3Z" />
    </svg>
  )
}
function EarGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" {...S}>
      <path d="M6 10a6 6 0 1 1 12 0c0 3-2.5 3.6-3.5 5-1 1.3-.5 3.5-2.5 3.5A2.5 2.5 0 0 1 9.5 16" />
      <path d="M9.5 10a2.5 2.5 0 0 1 5 0" />
    </svg>
  )
}
function ArrowGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" {...S}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  )
}

type Props = {
  operator: Operator
  focus: FocusId
  activeMode: Mode
  lastSession: Session | null
  onOpenSession: (s: Session) => void
  onSeed: (text: string) => void
  onListen: () => void
  sys: boolean
  mic: boolean
}

/**
 * Proactive empty state — a blank console shouldn't be a void. KIVA opens the
 * turn: it offers to resume the last chapter, proposes intent-shaped prompts for
 * the active lens, and (in assist/coach lenses) invites you to let it listen.
 * Everything here is one click from doing real work.
 */
export function EmptyState({ operator, focus, activeMode, lastSession, onOpenSession, onSeed, onListen, sys, mic }: Props) {
  const seeds = SEED_PROMPTS[focus] ?? SEED_PROMPTS.auto
  const cta = sourceListenCta(sys, mic)
  const canListen = !cta.disabled
  const listenLabel = cta.idle

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-32 z-20 flex justify-center px-6">
      <div
        className="animate-rise pointer-events-auto w-full max-w-xl"
        style={{ animationDelay: '120ms' }}
      >
        {/* opening line — KIVA speaks first */}
        <div className="mb-3 text-center font-mono text-[10px] tracking-[0.22em] text-ink-600">
          <span style={{ color: activeMode.accent }}>●</span>{' '}
          {focus === 'auto' ? 'ENFOQUE ADAPTATIVO' : `LENTE · ${activeMode.label.toUpperCase()}`}{' '}
          <span className="text-ink-700">·</span> ¿POR DÓNDE EMPEZAMOS, {operator.tag.toUpperCase()}?
        </div>

        {/* resume last chapter */}
        {lastSession && (
          <button
            onClick={() => onOpenSession(lastSession)}
            className="group mb-2 flex w-full items-center gap-3 rounded-xl border border-hairline bg-surface/60 px-3.5 py-2.5 text-left backdrop-blur-xl transition-all duration-200 hover:translate-y-[-1px] hover:border-hairline-strong hover:bg-surface/80"
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-hairline text-ink-500 transition-colors duration-200 group-hover:border-sky-core/40 group-hover:text-sky-core">
              <ResumeGlyph />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] text-ink-100">Retomar «{lastSession.title}»</span>
              <span className="mt-0.5 block font-mono text-[10px] tracking-[0.1em] text-ink-600">
                {lastSession.day} · {lastSession.time} · {lastSession.turns} TURNOS · [{lastSession.project}]
              </span>
            </span>
            <span className="shrink-0 text-ink-600 transition-all duration-200 group-hover:translate-x-0.5 group-hover:text-sky-core">
              <ArrowGlyph />
            </span>
          </button>
        )}

        {/* seed prompts for the active lens */}
        <div className="grid gap-2 sm:grid-cols-3">
          {seeds.map((s, i) => (
            <button
              key={s}
              onClick={() => onSeed(s)}
              className="group flex items-start gap-2 rounded-xl border border-hairline bg-surface/50 px-3 py-2.5 text-left backdrop-blur-xl transition-all duration-200 hover:translate-y-[-1px] hover:border-hairline-strong hover:bg-surface/80"
              style={{ animation: `rise-in 0.4s cubic-bezier(0.22,1,0.36,1) ${180 + i * 60}ms both` }}
            >
              <span className="mt-0.5 shrink-0 opacity-50 transition-opacity group-hover:opacity-100" style={{ color: activeMode.accent }}>
                <SparkGlyph />
              </span>
              <span className="text-[12.5px] leading-snug text-ink-300 transition-colors group-hover:text-ink-100">{s}</span>
            </button>
          ))}
        </div>

        {/* let KIVA listen */}
        {canListen && (
          <button
            onClick={onListen}
            className="group mx-auto mt-3 flex items-center gap-2 rounded-full border border-hairline px-3.5 py-1.5 font-mono text-[10px] tracking-[0.16em] text-ink-400 transition-all duration-200 hover:border-emerald-ok/40 hover:text-emerald-ok active:scale-95"
          >
            <span className="text-emerald-ok"><EarGlyph /></span>
            {listenLabel.toUpperCase()}
          </button>
        )}
      </div>
    </div>
  )
}
