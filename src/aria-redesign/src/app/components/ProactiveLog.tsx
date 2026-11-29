import { useEffect, useRef } from 'react'
import { clearProactiveLog, markActed, useProactiveLog } from '../../lib/proactive'
import { InstrumentFrame } from './InstrumentFrame'

/** Bespoke glyph — a small radar sweep, KIVA scanning for what matters. */
function RadarGlyph({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" strokeOpacity="0.35" />
      <circle cx="12" cy="12" r="4.5" strokeOpacity="0.55" />
      <path d="M12 12L18.5 7.5" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
    </svg>
  )
}

/** Relative time, mono and terse — "hace 2 min", "ahora". */
function ago(at: number): string {
  const s = Math.round((Date.now() - at) / 1000)
  if (s < 10) return 'ahora'
  if (s < 60) return `hace ${s}s`
  const m = Math.round(s / 60)
  if (m < 60) return `hace ${m} min`
  const h = Math.round(m / 60)
  return `hace ${h} h`
}

/**
 * ProactiveLog — the memory of KIVA's unbidden observations.
 *
 * A right-docked panel replaying everything KIVA has surfaced this session: what
 * it noticed, when, and whether you acted on it. Each entry is still one click
 * from becoming a real query, so an observation you skipped in the moment isn't
 * lost — it waits here. Same tactical language as the rest of the console.
 */
export function ProactiveLog({
  open,
  onClose,
  onSeed,
}: {
  open: boolean
  onClose: () => void
  onSeed: (text: string) => void
}) {
  const log = useProactiveLog()
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    panelRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const acted = log.filter((e) => e.acted).length

  return (
    <div className="fixed inset-0 z-[60] flex justify-end">
      <div onClick={onClose} className="animate-scrim absolute inset-0 bg-obsidian/60 backdrop-blur-sm" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Centro proactivo de KIVA"
        tabIndex={-1}
        className="animate-slide-in-right relative flex h-full w-full max-w-md flex-col overflow-hidden border-l border-sky-core/25 bg-surface/90 shadow-e4 ring-1 ring-sky-core/10 backdrop-blur-2xl outline-none"
      >
        <InstrumentFrame />

        {/* header */}
        <div className="flex items-center gap-3 border-b border-hairline px-6 py-4">
          <span className="text-sky-core" style={{ filter: 'drop-shadow(0 0 5px rgba(56,189,248,0.5))' }}>
            <RadarGlyph />
          </span>
          <div className="min-w-0 flex-1">
            <div className="font-mono text-[11px] tracking-[0.24em] text-ink-100">CENTRO PROACTIVO</div>
            <div className="mt-0.5 font-mono text-[9px] tracking-[0.16em] text-ink-600">
              {log.length} OBSERVACIONES · {acted} ACCIONADAS
            </div>
          </div>
          <button
            onClick={onClose}
            className="flex size-6 items-center justify-center rounded-md text-ink-600 transition-all duration-200 hover:bg-white/[0.06] hover:text-ink-100 active:scale-90"
            aria-label="Cerrar"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        {/* body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {log.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-4 px-8 text-center">
              {/* a live radar actively sweeping — KIVA is watching, not idle */}
              <span className="relative flex size-16 items-center justify-center text-ink-600">
                <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
                  <circle cx="32" cy="32" r="28" stroke="currentColor" strokeWidth="1" strokeOpacity="0.22" />
                  <circle cx="32" cy="32" r="18" stroke="currentColor" strokeWidth="1" strokeOpacity="0.28" />
                  <circle cx="32" cy="32" r="8" stroke="currentColor" strokeWidth="1" strokeOpacity="0.35" />
                  <g style={{ transformOrigin: 'center', animation: 'orbit-cw 4s linear infinite' }}>
                    <line x1="32" y1="32" x2="60" y2="32" stroke="var(--color-sky-core)" strokeWidth="1.4" strokeLinecap="round" strokeOpacity="0.7" />
                    <path d="M32 32 L60 32 A28 28 0 0 0 55.6 16 Z" fill="var(--color-sky-core)" fillOpacity="0.07" />
                  </g>
                  <circle cx="32" cy="32" r="1.6" fill="var(--color-sky-core)" />
                </svg>
              </span>
              <p className="max-w-xs font-mono text-[11px] leading-relaxed tracking-wide text-ink-600">
                Aún no he levantado observaciones esta sesión. Cuando la consola quede en reposo, pensaré en voz
                alta y lo verás registrado aquí.
              </p>
            </div>
          ) : (
            <ul className="space-y-2">
              {log.map((e) => (
                <li
                  key={e.key}
                  className="group rounded-xl border border-hairline bg-white/[0.02] p-3 transition-colors hover:border-sky-core/25"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="size-1.5 shrink-0 rounded-full"
                      style={{
                        backgroundColor: e.acted ? 'var(--color-emerald-ok)' : 'var(--color-sky-core)',
                        boxShadow: `0 0 6px ${e.acted ? 'var(--color-emerald-ok)' : 'var(--color-sky-core)'}`,
                      }}
                    />
                    <span className="font-mono text-[9px] tracking-[0.14em] text-ink-600 uppercase">
                      {e.acted ? 'accionada' : 'pendiente'}
                    </span>
                    <span className="ml-auto font-mono text-[9px] tracking-wide text-ink-700 tabular-nums">{ago(e.at)}</span>
                  </div>
                  <p className="mt-2 text-[12.5px] leading-relaxed text-ink-300">{e.murmur.text}</p>
                  {e.murmur.seed && (
                    <button
                      onClick={() => {
                        // la observación accionada deja de contar como pendiente
                        markActed(e.key)
                        onSeed(e.murmur.seed!)
                      }}
                      className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-hairline px-2.5 py-1 font-mono text-[9.5px] tracking-[0.12em] text-ink-400 transition-all duration-200 hover:border-sky-core/40 hover:text-sky-core active:scale-[0.98]"
                    >
                      CONVERTIR EN CONSULTA
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M5 12h14M13 6l6 6-6 6" />
                      </svg>
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {log.length > 0 && (
          <div className="flex items-center justify-between border-t border-hairline px-6 py-3">
            <span className="font-mono text-[9px] tracking-wide text-ink-700">Historial de la sesión actual</span>
            <button
              onClick={clearProactiveLog}
              className="rounded-md border border-hairline px-2.5 py-1 font-mono text-[9.5px] tracking-[0.12em] text-amber-tac transition-colors hover:bg-amber-tac/5"
            >
              LIMPIAR
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
