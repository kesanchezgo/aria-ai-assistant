import type { CoreState } from '../lib/kiva'
import { type Fault, faultColor } from './SystemAlert'
import { Readout, useLiveTelemetry } from './Telemetry'

/**
 * AmbientField — the room KIVA lives in.
 *
 * Everything behind the conversation is one powered-on instrument, not a flat
 * void: a gyro reticle breathing behind the resting core, corner brackets that
 * frame the viewport, degree rulers down the edges, a depth grid, and live
 * telemetry ticking in the margins. It's the difference between "an app on a
 * dark background" and "a console you're standing inside".
 *
 * All hairline, low-opacity, mono — tactical minimalist, never busy. The whole
 * layer is inert (pointer-events-none, aria-hidden) and reacts to the core's
 * state color so the environment shares the core's mood.
 */

const STATE_COLOR: Record<CoreState, string> = {
  idle: 'var(--color-sky-core)',
  listening: 'var(--color-emerald-ok)',
  thinking: 'var(--color-amber-tac)',
  speaking: 'var(--color-sky-core)',
}

/** Corner bracket — an L of two hairlines framing the viewport edge. */
function Bracket({ corner }: { corner: 'tl' | 'tr' | 'bl' | 'br' }) {
  const pos = {
    tl: 'top-14 left-4',
    tr: 'top-14 right-4',
    bl: 'bottom-24 left-4',
    br: 'bottom-24 right-4',
  }[corner]
  const rot = { tl: 'rotate-0', tr: 'rotate-90', br: 'rotate-180', bl: '-rotate-90' }[corner]
  return (
    <svg
      className={`absolute ${pos} ${rot} text-ink-800`}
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

/** A vertical degree ruler pinned to a viewport edge — instrument gravitas. */
function EdgeRuler({ side }: { side: 'left' | 'right' }) {
  const ticks = Array.from({ length: 21 }, (_, i) => i)
  return (
    <div
      className={`absolute top-1/2 hidden -translate-y-1/2 flex-col gap-[7px] sm:flex ${
        side === 'left' ? 'left-2 items-start' : 'right-2 items-end'
      }`}
    >
      {ticks.map((i) => {
        const major = i % 5 === 0
        return (
          <span
            key={i}
            className="rounded-full bg-ink-800"
            style={{ height: 1, width: major ? 9 : 4, opacity: major ? 0.6 : 0.3 }}
          />
        )
      })}
    </div>
  )
}

/**
 * The gyro reticle behind the resting core. Concentric dashed rings, a slowly
 * counter-rotating tick ring, cardinal ticks and degree marks — a targeting
 * frame that says "instrument locked on". Fades out as the core migrates up to
 * the header (mirrors the halo + identifier in FloatingCore).
 */
function Reticle({ color, active }: { color: string; active: boolean }) {
  const C = 200
  // Tick ring — many short radial ticks, cardinal ones longer.
  const ticks = Array.from({ length: 72 }, (_, i) => {
    const a = (i * 5 * Math.PI) / 180
    const cardinal = i % 18 === 0
    const major = i % 3 === 0
    const rOuter = 176
    const rInner = cardinal ? 158 : major ? 167 : 171
    return {
      x1: C + Math.cos(a) * rInner,
      y1: C + Math.sin(a) * rInner,
      x2: C + Math.cos(a) * rOuter,
      y2: C + Math.sin(a) * rOuter,
      op: cardinal ? 0.7 : major ? 0.4 : 0.2,
    }
  })
  return (
    <div
      className="pointer-events-none fixed z-20"
      style={{
        left: '50vw',
        top: '42vh',
        width: 400,
        height: 400,
        transform: 'translate(-50%, -50%)',
        opacity: active ? 0 : 1,
        transition: 'opacity 700ms ease',
        color,
      }}
    >
      <svg viewBox="0 0 400 400" width="400" height="400" fill="none">
        {/* faint depth rings */}
        <circle cx={C} cy={C} r={120} stroke="currentColor" strokeOpacity="0.07" strokeWidth="1" />
        <circle cx={C} cy={C} r={150} stroke="currentColor" strokeOpacity="0.05" strokeWidth="1" strokeDasharray="2 7" />
        {/* rotating tick ring */}
        <g style={{ transformOrigin: 'center', animation: 'orbit-cw 90s linear infinite' }}>
          {ticks.map((t, i) => (
            <line key={i} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} stroke="currentColor" strokeOpacity={t.op} strokeWidth="1" />
          ))}
        </g>
        {/* counter-rotating dashed sweep ring */}
        <g style={{ transformOrigin: 'center', animation: 'orbit-ccw 120s linear infinite' }}>
          <circle cx={C} cy={C} r={185} stroke="currentColor" strokeOpacity="0.12" strokeWidth="1" strokeDasharray="1 5" />
          {/* one bright locked marker riding the ring */}
          <circle cx={C + 185} cy={C} r={2} fill="currentColor" style={{ filter: 'drop-shadow(0 0 4px currentColor)' }} />
        </g>
        {/* crosshair with a gap around the core */}
        <g stroke="currentColor" strokeOpacity="0.14" strokeWidth="1">
          <line x1={C} y1={30} x2={C} y2={96} />
          <line x1={C} y1={304} x2={C} y2={370} />
          <line x1={30} y1={C} x2={96} y2={C} />
          <line x1={304} y1={C} x2={370} y2={C} />
        </g>
      </svg>
    </div>
  )
}

export function AmbientField({
  state,
  active,
  latencyMs,
  thru,
  intensity = 1,
  fault = null,
}: {
  state: CoreState
  active: boolean
  /** real latency of the last landed reply (ms), if any */
  latencyMs?: number | null
  /** live tokens/s while KIVA streams, else null → ambient drift */
  thru?: number | null
  /** 0..1 global opacity of the whole instrument layer */
  intensity?: number
  /** active subsystem fault — recolors the affected telemetry cluster */
  fault?: Fault | null
}) {
  const color = STATE_COLOR[state]
  // The targeting frame is structural, not expressive: it rests in neutral steel
  // and only blooms into the state color once KIVA is actually engaged, so the
  // accent reads as activity rather than a permanent blue wash.
  const frameColor = state === 'idle' ? 'var(--color-ink-700)' : color
  const telemetry = useLiveTelemetry(latencyMs, thru)
  const uplinkFault = fault && (fault.kind === 'uplink' || fault.kind === 'memory') ? fault : null
  const uplinkColor = uplinkFault ? faultColor(uplinkFault.severity) : frameColor
  const uplinkValue = uplinkFault ? (uplinkFault.severity === 'down' ? 'FAULT' : 'DEGRADED') : 'LOCAL'

  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 overflow-hidden"
      style={{ opacity: Math.max(0, Math.min(1, intensity)), transition: 'opacity 500ms ease' }}
    >
      {/* depth grid — faded to nothing at center so it never fights the stream */}
      <div
        className="absolute inset-0 opacity-[0.5]"
        style={{
          backgroundImage:
            'linear-gradient(var(--color-hairline) 1px, transparent 1px), linear-gradient(90deg, var(--color-hairline) 1px, transparent 1px)',
          backgroundSize: '54px 54px',
          maskImage: 'radial-gradient(120% 90% at 50% 42%, transparent 8%, rgba(0,0,0,0.5) 55%, #000 100%)',
          WebkitMaskImage: 'radial-gradient(120% 90% at 50% 42%, transparent 8%, rgba(0,0,0,0.5) 55%, #000 100%)',
        }}
      />

      {/* viewport frame */}
      <Bracket corner="tl" />
      <Bracket corner="tr" />
      <Bracket corner="bl" />
      <Bracket corner="br" />
      <EdgeRuler side="left" />
      <EdgeRuler side="right" />

      {/* gyro reticle behind the resting core */}
      <Reticle color={frameColor} active={active} />

      {/* live margin telemetry — the room is powered on and reporting.
          Hidden on phones where it would crowd the stream, revealed md+. */}
      <div className="absolute top-16 left-9 hidden flex-col gap-2 md:flex">
        <Readout label="UPLINK" value={uplinkValue} color={uplinkColor} />
        <Readout label="LAT" value={telemetry.lat} color={frameColor} />
      </div>
      <div className="absolute bottom-28 left-9 hidden flex-col gap-2 md:flex">
        <Readout
          label="MEM·v6"
          value={fault?.kind === 'memory' ? 'READ-ONLY' : '121 PASS'}
          color={fault?.kind === 'memory' ? faultColor(fault.severity) : 'var(--color-violet-mind)'}
        />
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
