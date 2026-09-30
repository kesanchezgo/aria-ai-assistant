import { useEffect, useState } from 'react'

/**
 * SystemAlert — how the console behaves when a subsystem falters.
 *
 * A calm HUD reports good news by staying quiet; it earns trust by how it handles
 * the bad. When the uplink degrades or the audio subsystem drops, KIVA doesn't
 * throw a modal error — it surfaces a single, composed band under the status bar:
 * what failed, in its own voice, with the one action that recovers it. Amber for
 * degraded, a deeper red for a hard fault. Everything else keeps working.
 */

export type Fault = {
  kind: 'uplink' | 'memory' | 'audio'
  severity: 'degraded' | 'down'
  /** KIVA's own account of what happened */
  message: string
  /** label for the single recovery affordance */
  action: string
}

export const FAULT_LABEL: Record<Fault['kind'], string> = {
  uplink: 'ENLACE',
  memory: 'MEMORIA · HOCMA',
  audio: 'AUDIO',
}

/** Severity → the palette the whole alert (and the HUD telemetry) borrow. */
export function faultColor(severity: Fault['severity']): string {
  return severity === 'down' ? 'var(--color-pink-link)' : 'var(--color-amber-tac)'
}

/** A small warning triangle — bespoke, matches the console's hand-drawn glyphs. */
function AlertGlyph({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 4.5 21 19H3L12 4.5Z" />
      <path d="M12 10v4" />
      <circle cx="12" cy="16.6" r="0.6" fill="currentColor" stroke="none" />
    </svg>
  )
}

export function SystemAlert({
  fault,
  recovering,
  onRecover,
  onDismiss,
}: {
  fault: Fault
  recovering: boolean
  onRecover: () => void
  onDismiss: () => void
}) {
  const color = faultColor(fault.severity)

  // First-fault orientation — a one-time whisper the very first time KIVA reports
  // a fault, so the calm band doesn't read as "everything's broken". Never a modal;
  // it explains once that the rest keeps working, then never returns.
  const [firstFault, setFirstFault] = useState(false)
  useEffect(() => {
    try {
      if (localStorage.getItem('kiva-fault-coached') !== '1') {
        setFirstFault(true)
        localStorage.setItem('kiva-fault-coached', '1')
      }
    } catch {
      /* storage unavailable — skip the hint */
    }
  }, [])

  return (
    <div role="alert" aria-live="assertive" className="pointer-events-none fixed inset-x-0 top-14 z-40 flex flex-col items-center px-4">
      <div
        className="pointer-events-auto flex w-full max-w-xl items-center gap-3 overflow-hidden rounded-xl border bg-surface/80 py-2 pr-2 pl-3.5 backdrop-blur-2xl"
        style={{
          borderColor: `color-mix(in srgb, ${color} 45%, transparent)`,
          boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 20%, transparent), 0 12px 40px -16px ${color}66`,
          animation: 'murmur-in 500ms cubic-bezier(0.22,1,0.36,1) both',
        }}
      >
        {/* pulsing severity beacon */}
        <span className="relative flex size-4 shrink-0 items-center justify-center" style={{ color }}>
          <span className="absolute inset-0 rounded-full" style={{ background: color, opacity: 0.18, animation: 'core-pulse 1.4s ease-in-out infinite' }} />
          <AlertGlyph />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[9px] tracking-[0.18em]" style={{ color }}>
              {FAULT_LABEL[fault.kind]} · {fault.severity === 'down' ? 'CAÍDO' : 'DEGRADADO'}
            </span>
          </div>
          <p className="mt-0.5 truncate font-mono text-[11px] leading-snug tracking-[0.02em] text-ink-200">{fault.message}</p>
        </div>

        <button
          onClick={onRecover}
          disabled={recovering}
          className="shrink-0 rounded-md border px-2.5 py-1.5 font-mono text-[9.5px] tracking-[0.12em] transition-all duration-200 hover:bg-white/[0.04] active:scale-[0.98] disabled:opacity-60"
          style={{ borderColor: `color-mix(in srgb, ${color} 45%, transparent)`, color }}
        >
          {recovering ? 'RESTABLECIENDO…' : fault.action}
        </button>
        <button
          onClick={onDismiss}
          aria-label="Descartar alerta"
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-ink-600 transition-colors hover:bg-white/[0.06] hover:text-ink-200"
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      {firstFault && (
        <p
          className="pointer-events-none mt-1.5 w-full max-w-xl px-1 font-mono text-[9px] leading-relaxed tracking-[0.06em] text-ink-500"
          style={{ animation: 'murmur-in 600ms cubic-bezier(0.22,1,0.36,1) both' }}
        >
          Todo lo demás sigue operativo — KIVA aísla el fallo. Pulsa «{fault.action}» para restablecer o descártalo.
        </p>
      )}
    </div>
  )
}

/** Demo fault presets — labeled honestly; there is no live backend in this build. */
export const DEMO_FAULTS: Record<'uplink' | 'memory', Fault> = {
  uplink: {
    kind: 'uplink',
    severity: 'degraded',
    message: 'Latencia alta con el núcleo local. Sigo respondiendo desde caché de sesión.',
    action: 'REINTENTAR',
  },
  memory: {
    kind: 'memory',
    severity: 'down',
    message: 'No puedo sellar en la memoria inmutable. Trabajo en modo solo-lectura hasta restablecer.',
    action: 'RECONECTAR',
  },
}
