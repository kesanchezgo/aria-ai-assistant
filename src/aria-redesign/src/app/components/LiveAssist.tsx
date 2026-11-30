import { useEffect, useRef } from 'react'
import { listenLabel, NOTE_KIND, type LensListen, type NoteKind } from '../lensMeta'

/**
 * LiveAssist — the copilot surface. While KIVA listens it shows what it
 * overhears and drops helpful notes in real time: answers to say, action items,
 * corrections. Notes accumulate like a copilot's margin, so you can glance down
 * and keep the conversation going. Floats just above the omnibar.
 */
export function LiveAssist({
  listening,
  thinking,
  lensAccent,
  lensLabel,
  lensListen,
  source,
  heard,
  notes,
  onUse,
  onDismiss,
}: {
  listening: boolean
  thinking: boolean
  lensAccent: string
  lensLabel: string
  lensListen: LensListen
  source: string
  /** what KIVA overhears right now (partial transcript included) */
  heard: string
  /** live notes — observaciones reales con tipo para colorear */
  notes: Array<{ text: string; kind?: NoteKind }>
  onUse?: (text: string) => void
  onDismiss: () => void
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  // Keep the freshest note in view as the copilot's margin fills.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [notes.length])

  if (!listening && !thinking && !heard) return null

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--composer-height,6rem)+0.5rem)] z-30 flex justify-center px-4">
      <div
        className="pointer-events-auto flex max-h-[46vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border bg-surface/80 shadow-e3 backdrop-blur-2xl"
        style={{ borderColor: `color-mix(in srgb, ${lensAccent} 25%, transparent)`, animation: 'rise-in 280ms cubic-bezier(0.22,1,0.36,1) both' }}
      >
        {/* accent sheen keyed to the active lens */}
        <div className="h-px w-full shrink-0" style={{ background: `linear-gradient(90deg, transparent, ${lensAccent}, transparent)`, opacity: 0.7 }} />

        <div className="flex min-h-0 flex-col px-4 py-3">
          {/* header: what KIVA is doing right now */}
          <div className="mb-2 flex shrink-0 items-center justify-between font-mono text-[10px] tracking-[0.16em]">
            <span className="flex items-center gap-2" style={{ color: lensAccent }}>
              <span className="relative flex size-1.5">
                <span className="absolute inline-flex size-full animate-ping rounded-full opacity-60" style={{ backgroundColor: lensAccent }} />
                <span className="relative inline-flex size-1.5 rounded-full" style={{ backgroundColor: lensAccent }} />
              </span>
              {listenLabel(lensListen).toUpperCase()} · {lensLabel}
            </span>
            <button
              onClick={onDismiss}
              aria-label="Detener escucha"
              className="text-ink-600 transition-colors hover:text-ink-100"
              title="Detener escucha · Esc"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>

          {/* what KIVA overhears right now */}
          <p className="shrink-0 font-mono text-[11px] leading-relaxed text-ink-400">
            <span className="text-ink-600">{source} ›</span> {heard || '…'}
            {thinking && <span className="ml-0.5 inline-block h-3 w-1.5 translate-y-0.5 animate-pulse" style={{ backgroundColor: lensAccent }} />}
          </p>

          {thinking && notes.length === 0 && (
            <p className="mt-2 shrink-0 font-mono text-[11px] tracking-[0.14em] text-ink-600">
              KIVA está tomando nota…
            </p>
          )}

          {/* accumulating notes — newest at the bottom, scroll for the rest */}
          {notes.length > 0 && (
            <div ref={scrollRef} className="mt-2.5 flex min-h-0 flex-col gap-2 overflow-y-auto pr-1">
              {notes.map((note, i) => {
                const kind = NOTE_KIND[note.kind ?? 'note']
                return (
                  <div
                    key={i}
                    className="group/note rounded-xl border border-hairline bg-white/[0.02] p-2.5"
                    style={{ animation: 'rise-in 300ms cubic-bezier(0.22,1,0.36,1) both' }}
                  >
                    <div className="mb-1 flex items-center gap-1.5">
                      <span className="size-1.5 rounded-full" style={{ backgroundColor: kind.color, boxShadow: `0 0 6px ${kind.color}` }} />
                      <span className="font-mono text-[9px] tracking-[0.2em]" style={{ color: kind.color }}>
                        {kind.label}
                      </span>
                    </div>
                    <p className="text-[13.5px] leading-relaxed text-ink-100">{note.text}</p>
                    {kind.usable && onUse && (
                      <button
                        onClick={() => onUse(note.text)}
                        className="mt-2 rounded-lg border px-2.5 py-1 font-mono text-[9px] tracking-[0.16em] transition-all duration-200 hover:brightness-110 active:scale-95"
                        style={{ color: kind.color, borderColor: `color-mix(in srgb, ${kind.color} 33%, transparent)` }}
                      >
                        USAR ESTO
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
