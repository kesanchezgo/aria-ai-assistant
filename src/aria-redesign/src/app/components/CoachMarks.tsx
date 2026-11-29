import { useEffect, useRef, useState } from 'react'

/**
 * CoachMarks — a non-modal orientation shown once after the welcome.
 *
 * Soft spotlights on the controls that actually change how KIVA behaves: the
 * command console (Ctrl+K), the AUTO focus lens and the proactive center. Each
 * points at the real element on screen, dismisses on click or Esc, and never
 * returns once seen.
 *
 * Deliberately restrained: no scrim, the console stays usable underneath. It's a
 * whisper of guidance, not a gate.
 */

type Step = {
  /** where the callout sits + which edge its pointer grows from */
  place: string
  arrow: 'up' | 'down'
  /** horizontal placement of the pointer nub (defaults to centered) */
  nub?: string
  kbd?: string
  title: string
  body: string
}

const STEPS: Step[] = [
  {
    place: 'bottom-28 left-1/2 -translate-x-1/2',
    arrow: 'down',
    kbd: 'Ctrl+K',
    title: 'Consola de comandos',
    body: 'Todo se conduce desde aquí: navega, cambia de lente o de interlocutor, todo con el teclado.',
  },
  {
    place: 'top-16 left-1/2 -translate-x-1/2',
    arrow: 'up',
    title: 'Enfoque adaptativo',
    body: 'Por defecto KIVA elige el registro él mismo (AUTO). Fija un lente solo si quieres forzar el encuadre.',
  },
  {
    place: 'top-11 right-3',
    arrow: 'up',
    nub: 'right-24',
    title: 'Centro proactivo',
    body: 'KIVA observa por su cuenta y guarda lo que nota aquí — con un contador de lo que espera tu atención. Ábrelo cuando quieras retomar un hilo.',
  },
]

export function CoachMarks({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0)

  const finish = () => onDone()
  const next = () => {
    if (step < STEPS.length - 1) setStep((s) => s + 1)
    else finish()
  }

  // finish via ref sincronizado: el listener de Escape se registra UNA vez
  // y siempre llama a la versión vigente del callback.
  const finishRef = useRef(finish)
  useEffect(() => {
    finishRef.current = finish
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finishRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const s = STEPS[step]

  return (
    <div className="pointer-events-none fixed inset-0 z-[70]">
      <div
        key={step}
        className={`pointer-events-auto absolute ${s.place} w-[min(320px,88vw)]`}
        style={{ animation: 'murmur-in 460ms cubic-bezier(0.22,1,0.36,1) both' }}
      >
        {/* pointer nub aimed at the real control */}
        <span
          className={`absolute size-2.5 rotate-45 border-sky-core/40 bg-surface ${s.nub ?? 'left-1/2 -translate-x-1/2'}`}
          style={
            s.arrow === 'down'
              ? { bottom: -5, borderRight: '1px solid', borderBottom: '1px solid', borderColor: 'color-mix(in srgb, var(--color-sky-core) 40%, transparent)' }
              : { top: -5, borderLeft: '1px solid', borderTop: '1px solid', borderColor: 'color-mix(in srgb, var(--color-sky-core) 40%, transparent)' }
          }
        />
        <div
          className="relative overflow-hidden rounded-xl border border-sky-core/40 bg-surface/90 p-3.5 backdrop-blur-2xl"
          style={{ boxShadow: '0 18px 50px -20px rgba(0,0,0,0.9), inset 0 0 0 1px color-mix(in srgb, var(--color-sky-core) 12%, transparent)' }}
        >
          <span
            className="pointer-events-none absolute inset-x-0 top-0 h-px"
            style={{ background: 'linear-gradient(90deg, transparent, var(--color-sky-core), transparent)', opacity: 0.6 }}
          />
          <div className="flex items-center gap-2">
            <span className="font-mono text-[10px] tracking-[0.16em] text-ink-100 uppercase">{s.title}</span>
            {s.kbd && (
              <kbd className="rounded border border-hairline bg-surface-deep/60 px-1.5 py-0.5 font-mono text-[9px] tracking-[0.1em] text-sky-core">
                {s.kbd}
              </kbd>
            )}
            <span className="ml-auto font-mono text-[9px] tracking-wide text-ink-600 tabular-nums">
              {step + 1}/{STEPS.length}
            </span>
          </div>
          <p className="mt-1.5 text-[12px] leading-relaxed text-ink-400">{s.body}</p>
          <div className="mt-3 flex items-center justify-between">
            <button
              onClick={finish}
              className="font-mono text-[9.5px] tracking-[0.14em] text-ink-600 transition-colors hover:text-ink-300"
            >
              OMITIR
            </button>
            <button
              onClick={next}
              className="inline-flex items-center gap-1.5 rounded-md border border-sky-core/40 bg-sky-core/10 px-3 py-1 font-mono text-[9.5px] tracking-[0.14em] text-sky-core transition-all duration-200 hover:bg-sky-core/15 active:scale-[0.98]"
            >
              {step < STEPS.length - 1 ? 'SIGUIENTE' : 'ENTENDIDO'}
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
