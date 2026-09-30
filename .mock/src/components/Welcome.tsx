import { useEffect, useRef } from 'react'
import { KivaMark } from './KivaMark'

/** Bespoke gesture glyphs — no icon library. */
const g = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }

function BrainGlyph() {
  return (<svg width="18" height="18" viewBox="0 0 24 24" {...g}><path d="M12 5.5a3 3 0 0 0-5.2 2 2.6 2.6 0 0 0-1.3 4.2A2.7 2.7 0 0 0 7 16.4 2.6 2.6 0 0 0 12 17Z" /><path d="M12 5.5a3 3 0 0 1 5.2 2 2.6 2.6 0 0 1 1.3 4.2A2.7 2.7 0 0 1 17 16.4 2.6 2.6 0 0 1 12 17Z" /><circle cx="12" cy="11.2" r="1" fill="currentColor" stroke="none" /></svg>)
}
function KeyGlyph() {
  return (<svg width="18" height="18" viewBox="0 0 24 24" {...g}><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" /></svg>)
}
function EarGlyph() {
  return (<svg width="18" height="18" viewBox="0 0 24 24" {...g}><path d="M7 10a5 5 0 0 1 10 0c0 2.4-1.7 3.4-2.7 4.5-.8.9-.8 1.8-.8 2.8a2.3 2.3 0 0 1-4.5.6" /><path d="M10 10a2 2 0 0 1 4 0" /></svg>)
}
function LogGlyph() {
  return (<svg width="18" height="18" viewBox="0 0 24 24" {...g}><path d="M5 5h14M5 12h14M5 19h9" /></svg>)
}

const GESTURES = [
  { icon: <BrainGlyph />, title: 'Foco adaptativo', body: 'Por defecto KIVA detecta el registro él mismo. Fija un lente solo si quieres forzar un encuadre.' },
  { icon: <KeyGlyph />, title: 'Paleta de comandos', body: 'Pulsa ⌘K (o Ctrl+K) para navegar, cambiar de lente o interlocutor — todo desde el teclado.' },
  { icon: <EarGlyph />, title: 'Escucha en vivo', body: 'Activa el ecualizador y KIVA copilota: transcribe la sala y deja notas útiles al margen.' },
  { icon: <LogGlyph />, title: 'Bitácora continua', body: 'Las sesiones no son chats sueltos — son capítulos de una sola mente. Retómalos cuando quieras.' },
]

/**
 * First-run welcome — a single, dismissible overlay that introduces KIVA and its
 * four core gestures. Shown once (persisted by the caller); never blocks return
 * visits. Esc or the button closes it.
 */
export function Welcome({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 sm:p-8">
      <div className="animate-scrim absolute inset-0 bg-obsidian/80 backdrop-blur-md" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Bienvenida a KIVA"
        tabIndex={-1}
        className="animate-settle relative w-full max-w-lg overflow-hidden rounded-2xl border border-sky-core/25 bg-surface/90 p-6 shadow-e4 ring-1 ring-sky-core/10 backdrop-blur-2xl outline-none sm:p-8"
      >
        {/* accent sheen */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px" style={{ background: 'linear-gradient(90deg, transparent, var(--color-sky-core), transparent)', opacity: 0.7 }} />

        <div className="flex items-center gap-3">
          <span className="text-sky-core" style={{ filter: 'drop-shadow(0 0 8px rgba(56,189,248,0.5))', animation: 'breathe 4s ease-in-out infinite' }}>
            <KivaMark size={34} />
          </span>
          <div className="min-w-0">
            <div className="font-mono text-[13px] tracking-[0.34em] text-ink-100">KIVA</div>
            <div className="mt-1 font-mono text-[9px] tracking-[0.22em] text-ink-600 uppercase">Cognitive Twin · v6</div>
          </div>
        </div>

        <p className="mt-4 text-[14px] leading-relaxed text-ink-400">
          Soy tu gemelo cognitivo — una sola mente continua, no un asistente que reinicia. Cuatro gestos y estás dentro:
        </p>

        <div className="mt-5 space-y-3">
          {GESTURES.map((x, i) => (
            <div
              key={x.title}
              className="flex items-start gap-3 rounded-xl border border-hairline bg-white/[0.02] p-3"
              style={{ animation: `rise-in 320ms cubic-bezier(0.22,1,0.36,1) ${i * 70}ms both` }}
            >
              <span className="mt-0.5 shrink-0 text-sky-core">{x.icon}</span>
              <div className="min-w-0">
                <div className="font-mono text-[11px] tracking-[0.14em] text-ink-100 uppercase">{x.title}</div>
                <p className="mt-1 text-[12.5px] leading-relaxed text-ink-400">{x.body}</p>
              </div>
            </div>
          ))}
        </div>

        <button
          onClick={onClose}
          className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl border border-sky-core/40 bg-sky-core/10 py-2.5 font-mono text-[11px] tracking-[0.2em] text-sky-core transition-all duration-200 hover:bg-sky-core/15 active:scale-[0.98]"
        >
          ENTRAR A LA CONSOLA
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </button>
      </div>
    </div>
  )
}
