import { useEffect, useRef, useState } from 'react'
import { markActed, recordMurmur, type Murmur } from '../../lib/proactive'

/**
 * AmbientMurmur — KIVA thinking out loud, unprompted.
 *
 * A companion that only ever reacts isn't a presence; it's a form. So when the
 * console sits idle, KIVA volunteers: a brief it noticed, a thread worth
 * resuming, a memory nudging for attention. The murmur surfaces softly under the
 * status bar, rotates through observations, and is one click away from becoming
 * a real query. Dismissed murmurs stay quiet for the session.
 *
 * Deliberately restrained — one line, low presence, never while you're typing,
 * listening, or mid-conversation (the parent gates `active`).
 */

export function AmbientMurmur({
  active,
  onSeed,
  murmurs,
}: {
  /** parent gates this: blank console, idle core, not listening */
  active: boolean
  onSeed: (text: string) => void
  /** real-state observations composed by the parent */
  murmurs: Murmur[]
}) {
  const [idx, setIdx] = useState(-1) // -1 = nothing surfaced yet
  const [dismissed, setDismissed] = useState(false)
  const pool = useRef<number[]>([])
  const logKey = useRef<string | null>(null)
  // Ref sincronizado: surface vive en timers que sobreviven al render — sin
  // esto la clausura ve los murmurs del PRIMER render (exhaustive-deps).
  const murmursRef = useRef(murmurs)
  useEffect(() => {
    murmursRef.current = murmurs
  }, [murmurs])

  // Draw a non-repeating order so murmurs don't feel looped, and record each
  // surfacing in the shared proactive log.
  const surface = () => {
    const current = murmursRef.current
    // arreglos vacíos o acortados: sin observación que subir (pool desalineado)
    if (current.length === 0) return
    if (pool.current.length === 0) {
      pool.current = current.map((_, i) => i).sort(() => Math.random() - 0.5)
    }
    const i = pool.current.shift()
    if (i === undefined || i >= current.length) {
      pool.current = []
      return
    }
    logKey.current = recordMurmur(current[i])
    setIdx(i)
  }

  useEffect(() => {
    if (!active || dismissed) {
      // reset diferido: el effect corre tras el render, el valor ya es visible
      const reset = setTimeout(() => setIdx(-1), 0)
      return () => clearTimeout(reset)
    }
    // First murmur after a beat of stillness, then rotate slowly.
    const first = setTimeout(surface, 9000)
    const rotate = setInterval(surface, 17000)
    return () => {
      clearTimeout(first)
      clearInterval(rotate)
    }
  }, [active, dismissed])

  if (!active || dismissed || idx < 0) return null
  const m = murmurs[idx]
  if (!m) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-14 z-30 flex justify-center px-4"
    >
      <div
        key={idx} /* re-trigger the entrance on each rotation */
        className="pointer-events-auto flex max-w-lg items-center gap-2.5 rounded-full border border-hairline bg-surface/70 py-1.5 pr-2 pl-3 backdrop-blur-2xl"
        style={{ animation: 'murmur-in 600ms cubic-bezier(0.22,1,0.36,1) both', boxShadow: '0 10px 34px -16px rgba(0,0,0,0.9)' }}
      >
        {/* presence pip — KIVA is the one speaking */}
        <span aria-hidden className="relative flex size-2 shrink-0 items-center justify-center">
          <span className="absolute size-2 rounded-full bg-sky-core/40" style={{ animation: 'halo-pulse 3s ease-in-out infinite' }} />
          <span className="size-1 rounded-full bg-sky-core" style={{ boxShadow: '0 0 6px var(--color-sky-core)' }} />
        </span>

        <button
          type="button"
          onClick={() => {
            if (!m.seed) return
            if (logKey.current) markActed(logKey.current)
            onSeed(m.seed)
          }}
          disabled={!m.seed}
          className="text-left font-mono text-[11px] leading-snug tracking-[0.02em] text-ink-300 transition-colors hover:text-ink-100 disabled:cursor-default disabled:hover:text-ink-300"
          title={m.seed ? 'Convertir en consulta' : undefined}
          aria-label={m.seed ? `KIVA sugiere: ${m.text}. Activar para convertir en consulta.` : `KIVA: ${m.text}`}
        >
          <span className="text-ink-600">KIVA · </span>
          {m.text}
        </button>

        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Silenciar murmullos"
          className="ml-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-ink-700 transition-colors hover:text-ink-300"
        >
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
    </div>
  )
}
