import { useEffect, useRef, useState } from 'react'
import { KivaMark } from './KivaMark'

/**
 * BootSequence — KIVA doesn't appear, it powers on.
 *
 * A brief cold-start ritual: the core ignites, containment rings expand, and the
 * subsystems hook in one line at a time (memory, tenant isolation, local voice)
 * before the console fades through. Shown once per session and fully skippable —
 * press anything or click to cut straight in. Honors reduced-motion by
 * collapsing to a near-instant fade via the global media query.
 */

export type BootLine = { t: string; label: string; ok: string }

const DEFAULT_LINES: BootLine[] = [
  { t: 'INIT', label: 'Cognitive core', ok: 'ONLINE' },
  { t: 'MOUNT', label: 'HOCMA v6 · memoria inmutable', ok: 'SCHEMA OK' },
  { t: 'GATE', label: 'Aislamiento dual-tenant', ok: 'SEALED' },
  { t: 'VOICE', label: 'TTS / STT en dispositivo', ok: 'LOCAL' },
  { t: 'GRAPH', label: 'Resolución causal', ok: 'READY' },
]

export function BootSequence({ onDone, lines }: { onDone: () => void; lines?: BootLine[] }) {
  const LINES = lines ?? DEFAULT_LINES
  const [step, setStep] = useState(0)
  const [leaving, setLeaving] = useState(false)
  const doneRef = useRef(false)

  // Cut the ritual short — one exit path, guarded so it fires once.
  const finish = () => {
    if (doneRef.current) return
    doneRef.current = true
    setLeaving(true)
    setTimeout(onDone, 460)
  }

  // finish via ref sincronizado sin deps: los timers del boot NO se reinician
  // si el padre recrea el callback en cada render, y siempre llama al vigente.
  const finishRef = useRef(finish)
  useEffect(() => {
    finishRef.current = finish
  })
  useEffect(() => {
    // Reveal one subsystem line every ~360ms, then hold briefly and hand off.
    const timers: ReturnType<typeof setTimeout>[] = []
    LINES.forEach((_, i) => timers.push(setTimeout(() => setStep(i + 1), 480 + i * 360)))
    timers.push(setTimeout(() => finishRef.current(), 480 + LINES.length * 360 + 900))
    return () => timers.forEach(clearTimeout)
    // LINES en deps: un guion nuevo (prop lines) reinicia el ritual — semántica correcta.
  }, [LINES])

  useEffect(() => {
    const onKey = () => finishRef.current()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div
      role="status"
      aria-label="Iniciando KIVA"
      onClick={finish}
      className="fixed inset-0 z-[90] flex flex-col items-center justify-center bg-obsidian"
      style={{ animation: leaving ? 'boot-out 440ms ease forwards' : undefined, cursor: 'pointer' }}
    >
      {/* igniting core with expanding containment rings */}
      <div className="relative flex size-40 items-center justify-center" style={{ animation: 'boot-ignite 700ms cubic-bezier(0.22,1,0.36,1) both' }}>
        {[0, 0.35, 0.7].map((d) => (
          <span
            key={d}
            className="absolute inset-0 rounded-full border border-sky-core/40"
            style={{ animation: `boot-ring 1.8s ease-out ${d}s infinite` }}
          />
        ))}
        <span aria-hidden>
          <KivaMark size={92} color="var(--color-sky-core)" />
        </span>
      </div>

      <div className="mt-8 font-mono text-[11px] tracking-[0.4em] text-ink-400">
        KIVA <span className="text-ink-700">//</span> COGNITIVE TWIN v6
      </div>

      {/* subsystem checklist — hooks in line by line */}
      <div className="mt-7 flex w-[min(360px,80vw)] flex-col gap-1.5">
        {LINES.map((l, i) => {
          const shown = step > i
          return (
            <div
              key={l.t}
              className="flex items-center gap-2.5 font-mono text-[10px] tracking-[0.12em]"
              style={{ opacity: shown ? 1 : 0, animation: shown ? 'boot-line 360ms ease both' : undefined }}
            >
              <span className="size-1 shrink-0 rounded-full bg-emerald-ok" style={{ boxShadow: '0 0 5px var(--color-emerald-ok)' }} />
              <span className="w-12 shrink-0 text-ink-600">{l.t}</span>
              <span className="flex-1 truncate text-ink-300">{l.label}</span>
              <span className="shrink-0 text-emerald-ok">{l.ok}</span>
            </div>
          )
        })}
      </div>

      <div className="mt-8 font-mono text-[9px] tracking-[0.3em] text-ink-800">
        PULSA CUALQUIER TECLA PARA ENTRAR
      </div>
    </div>
  )
}
