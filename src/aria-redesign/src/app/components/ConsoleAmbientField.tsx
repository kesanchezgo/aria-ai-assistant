/* Exporta componente(s) + constantes/hooks compartidos (convención del proyecto): fast-refresh de HMR no aplica. */
/* eslint-disable react-refresh/only-export-components */
import { useMemo } from 'react'
import type { CognitiveCoreState } from './CognitiveCore'

interface ConsoleAmbientFieldProps {
  state: CognitiveCoreState
  active: boolean
  latencyMs?: number | null
  /** measured output throughput while a real response is streaming */
  throughput?: number | null
  /** only shown when the backend provides a real coherence signal */
  coherence?: string | null
  /** active subsystem fault — recolors the affected telemetry cluster */
  fault?: { kind: 'uplink' | 'memory' | 'audio'; severity: 'degraded' | 'down' } | null
  /** 0..1 global opacity of the whole instrument layer */
  intensity?: number
}

const FAULT_COLOR: Record<'degraded' | 'down', string> = {
  degraded: 'var(--color-amber-tac)',
  down: 'var(--color-pink-link)',
}

const STATE_COLORS: Record<CognitiveCoreState, string> = {
  idle: 'var(--color-sky-core)',
  listening: 'var(--color-emerald-ok)',
  thinking: 'var(--color-amber-tac)',
  speaking: 'var(--color-sky-core)',
}

/**
 * Shared ambient telemetry with the mock's drift behavior: real signals win
 * (last reply latency, live streaming throughput); while idle the needles keep
 * moving with a quiet resting drift instead of reading em-dashes. Exported so
 * the overlay view reports through the same instrument.
 */
export type LiveTelemetry = { clock: string; coh: string; lat: string; thru: string }

export const useLiveTelemetry = (
  latencyMs: number | null | undefined,
  throughput: number | null | undefined,
  coherence: string | null | undefined,
): LiveTelemetry => {
  // Estándar de instrumentación: sin medición real el instrumento muestra '—'
  // (STANDBY), jamás un número simulado. Los valores reales sustituyen al
  // marcador en cuanto existen (latencia del turno, t/s del stream).
  return useMemo(() => {
    const now = new Date()
    const hh = String(now.getUTCHours()).padStart(2, '0')
    const mm = String(now.getUTCMinutes()).padStart(2, '0')
    const ss = String(now.getUTCSeconds()).padStart(2, '0')
    return {
      clock: `${hh}:${mm}:${ss}Z`,
      coh: coherence ?? '—',
      lat: typeof latencyMs === 'number' && Number.isFinite(latencyMs)
        ? `${Math.max(0, Math.round(latencyMs))}ms`
        : '—',
      thru: typeof throughput === 'number' && Number.isFinite(throughput)
        ? `${Math.max(0, Math.round(throughput))} t/s`
        : '—',
    }
  }, [latencyMs, throughput, coherence])
}

/** A single margin readout — a faint labelled value with a state pip. */
export function Readout({ label, value, color, align = 'left' }: { label: string; value: string; color: string; align?: 'left' | 'right' }) {
  return (
    <div className={`flex items-center gap-2 ${align === 'right' ? 'flex-row-reverse' : ''}`}>
      <span className="size-1 rounded-full" style={{ backgroundColor: color, boxShadow: `0 0 5px ${color}` }} />
      <span className="font-mono text-[9px] leading-none tracking-[0.24em] text-ink-800">{label}</span>
      <span className="font-mono text-[9px] leading-none tracking-[0.18em] text-ink-600 tabular-nums">{value}</span>
    </div>
  )
}

function CornerBracket({ corner }: { corner: 'tl' | 'tr' | 'bl' | 'br' }) {
  const position = {
      tl: 'top-14 left-4 rotate-0',
      tr: 'top-14 right-4 rotate-90',
      bl: 'bottom-24 left-4 -rotate-90',
      br: 'bottom-24 right-4 rotate-180',
    }[corner]

  return (
    <svg
      aria-hidden="true"
      className={`absolute ${position} text-ink-800`}
      width="26"
      height="26"
      viewBox="0 0 26 26"
      fill="none"
      style={{ animation: 'reticle-breathe 6s ease-in-out infinite' }}
    >
      <path d="M1 9V1h8" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeOpacity="0.7" />
      <circle cx="1.5" cy="1.5" r="0.9" fill="currentColor" />
    </svg>
  )
}

function EdgeRuler({ side }: { side: 'left' | 'right' }) {
  return (
    <div
      aria-hidden="true"
      className={`absolute top-1/2 hidden -translate-y-1/2 flex-col gap-[7px] sm:flex ${side === 'left' ? 'left-2 items-start' : 'right-2 items-end'}`}
    >
      {Array.from({ length: 21 }, (_, index) => {
        const major = index % 5 === 0
        return (
          <span
            key={index}
            className="rounded-full bg-ink-800"
            style={{ height: 1, width: major ? 9 : 4, opacity: major ? 0.6 : 0.3 }}
          />
        )
      })}
    </div>
  )
}

function Reticle({ color, hidden }: { color: string; hidden: boolean }) {
  const center = 200
  const ticks = Array.from({ length: 72 }, (_, index) => {
    const angle = (index * 5 * Math.PI) / 180
    const cardinal = index % 18 === 0
    const major = index % 3 === 0
    const inner = cardinal ? 158 : major ? 167 : 171
    return {
      x1: center + Math.cos(angle) * inner,
      y1: center + Math.sin(angle) * inner,
      x2: center + Math.cos(angle) * 176,
      y2: center + Math.sin(angle) * 176,
      opacity: cardinal ? 0.7 : major ? 0.4 : 0.2,
    }
  })

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed z-20"
      style={{
        left: '50%',
        top: 'var(--core-y, 42%)',
        width: 'min(400px, 92vw)',
        height: 'min(400px, 92vw)',
        transform: 'translate(-50%, -50%)',
        opacity: hidden ? 0 : 1,
        transition: 'opacity 700ms ease',
        color,
      }}
    >
      <svg viewBox="0 0 400 400" width="100%" height="100%" fill="none">
        <circle cx={center} cy={center} r="120" stroke="currentColor" strokeOpacity="0.07" strokeWidth="1" />
        <circle cx={center} cy={center} r="150" stroke="currentColor" strokeOpacity="0.05" strokeWidth="1" strokeDasharray="2 7" />
        <g style={{ transformOrigin: 'center', animation: 'orbit-cw 90s linear infinite' }}>
          {ticks.map((tick, index) => (
            <line key={index} {...tick} stroke="currentColor" strokeWidth="1" />
          ))}
        </g>
        <g style={{ transformOrigin: 'center', animation: 'orbit-ccw 120s linear infinite' }}>
          <circle cx={center} cy={center} r="185" stroke="currentColor" strokeOpacity="0.12" strokeWidth="1" strokeDasharray="1 5" />
          <circle cx={center + 185} cy={center} r="2" fill="currentColor" style={{ filter: 'drop-shadow(0 0 4px currentColor)' }} />
        </g>
        <g stroke="currentColor" strokeOpacity="0.14" strokeWidth="1">
          <line x1={center} y1="30" x2={center} y2="96" />
          <line x1={center} y1="304" x2={center} y2="370" />
          <line x1="30" y1={center} x2="96" y2={center} />
          <line x1="304" y1={center} x2="370" y2={center} />
        </g>
      </svg>
    </div>
  )
}

export default function ConsoleAmbientField({ state, active, latencyMs, throughput, coherence, fault, intensity = 1 }: ConsoleAmbientFieldProps) {
  const color = STATE_COLORS[state]
  const frameColor = state === 'idle' ? 'var(--color-ink-700)' : color
  const telemetry = useLiveTelemetry(latencyMs, throughput, coherence)
  // El mock solo recolorea UPLINK por fallas de uplink/memoria; una falla de
  // audio no apaga el enlace local.
  const uplinkFault = fault && (fault.kind === 'uplink' || fault.kind === 'memory') ? fault : null

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden" style={{ opacity: Math.max(0, Math.min(1, intensity)), transition: 'opacity 500ms ease' }}>
      <div
        className="absolute inset-0 opacity-[0.5]"
        style={{
          backgroundImage: 'linear-gradient(var(--color-hairline) 1px, transparent 1px), linear-gradient(90deg, var(--color-hairline) 1px, transparent 1px)',
          backgroundSize: '54px 54px',
          maskImage: 'radial-gradient(120% 90% at 50% 42%, transparent 8%, rgba(0,0,0,0.5) 55%, #000 100%)',
          WebkitMaskImage: 'radial-gradient(120% 90% at 50% 42%, transparent 8%, rgba(0,0,0,0.5) 55%, #000 100%)',
        }}
      />
      <CornerBracket corner="tl" />
      <CornerBracket corner="tr" />
      <CornerBracket corner="bl" />
      <CornerBracket corner="br" />
      <EdgeRuler side="left" />
      <EdgeRuler side="right" />
      <Reticle color={frameColor} hidden={active} />

      <div className="absolute top-16 left-9 hidden flex-col gap-2 md:flex">
        <Readout label="UPLINK" value={uplinkFault ? (uplinkFault.severity === 'down' ? 'FAULT' : 'DEGRADED') : 'LOCAL'} color={uplinkFault ? FAULT_COLOR[uplinkFault.severity] : frameColor} />
        <Readout label="LAT" value={telemetry.lat} color={frameColor} />
      </div>
      <div className="absolute bottom-28 left-9 hidden flex-col gap-2 md:flex">
        <Readout label="MEM·v6" value={fault?.kind === 'memory' ? 'READ-ONLY' : 'HOCMA · DUAL-TENANT'} color={fault?.kind === 'memory' ? FAULT_COLOR[fault.severity] : 'var(--color-violet-mind)'} />
        <Readout label="COH" value={telemetry.coh} color="var(--color-emerald-ok)" />
      </div>
      <div className="absolute bottom-28 right-9 hidden flex-col items-end gap-2 md:flex">
        <Readout label="CHRONO" value={telemetry.clock} color={frameColor} align="right" />
        <Readout label="THRU" value={telemetry.thru} color={frameColor} align="right" />
        <Readout label="TENANT" value="ISOLATED" color="var(--color-amber-tac)" align="right" />
      </div>
    </div>
  )
}
