import { type CSSProperties, useId } from 'react'
export type CognitiveCoreState = 'idle' | 'listening' | 'thinking' | 'speaking'

// rev: holographic Saturn core — wireframe globe + raster scan + projection edge (no eye)

// The core is an emissive hologram — a projection of light, not UI chrome. It
// glows the SAME vivid hues in dark and light themes (the AA-darkened theme
// tokens would turn it into dull navy on white and kill the holographic read),
// so these are intentionally literal, not var(--color-*).
const STATE_COLOR: Record<CognitiveCoreState, string> = {
  idle: '#38bdf8',
  listening: '#10b981',
  thinking: '#f59e0b',
  speaking: '#38bdf8',
}

type Props = {
  size?: number
  state: CognitiveCoreState
  /** 0..1 live audio amplitude driving orbital reaction */
  amplitude?: number
  /** Optional surface accent used by the legacy renderer and overlay. */
  accent?: string
  muted?: boolean
  onClick?: () => void
  className?: string
}

/**
 * KIVA cognitive core — a holographic ringed globe woven into a gyroscopic cage
 * and orbited by an instrument reticle. The body is a projection of light: a
 * translucent wireframe sphere whose longitude meridians sweep to read as a
 * genuine spin, textured with raster scanlines and a travelling projection beam,
 * with a diffuse heartbeat glow at its core — deliberately a body, never an eye.
 *
 * Personality by state:
 *   idle      → breathes ~0.2 Hz, slow heartbeat, unhurried spin.
 *   listening → sphere flexes with mic amplitude, sound ripples drawn inward,
 *               the heartbeat swells with your voice (emerald).
 *   thinking  → orbital planes and globe spin accelerate, axis wobbles, the
 *               projection glitches more often (amber).
 *   speaking  → voice waves radiate and the heartbeat throbs in cadence (cyan).
 */
export function CognitiveCore({ size = 160, state, amplitude = 0, accent, muted = false, onClick, className = '' }: Props) {
  // The literal state colour only seeds the interpolatable custom property; every
  // stroke/fill below reads `var(--kiva-c)` so a single transition on the wrapper
  // cross-fades the whole body when the state changes.
  const stateColor = accent ?? STATE_COLOR[state]
  const color = 'var(--kiva-c)'
  const react = state === 'listening' ? amplitude : 0
  const listening = state === 'listening'
  const thinking = state === 'thinking'
  const speaking = state === 'speaking'
  const uid = useId().replace(/[:]/g, '')
  const gradId = `kiva-planet-${uid}`
  const shadeId = `kiva-shade-${uid}`
  const haloId = `kiva-halo-${uid}`
  const rimId = `kiva-rim-${uid}`
  const clipId = `kiva-clip-${uid}`
  const c = 100

  // Planet + Saturn ring geometry. The ring hugs the planet (a tight inner band)
  // so it never fights the wide orbital cage — clear concentric layering.
  const planetR = 24 + react * 3
  const ringRx = 50
  const ringRy = 15 + react * 3
  const gapRx = 39
  const gapRy = 11 + react * 2

  // Gyroscopic orbital planes — the outer cage, pushed clear of the ring and
  // kept fainter so it reads as background structure, not a competing ring.
  const planes = [
    { tilt: 62, dur: thinking ? 6 : 15, dir: 'orbit-cw', op: 0.26, rx: 90, ry: 36 },
    { tilt: 118, dur: thinking ? 4.2 : 11, dir: 'orbit-ccw', op: 0.36, rx: 78, ry: 30 },
  ]

  // Front arc of a horizontal ring (near half, passes in front of the planet)
  const frontArc = (rx: number, ry: number) => `M ${c - rx} ${c} A ${rx} ${ry} 0 0 1 ${c + rx} ${c}`

  const saturnAnim = thinking
    ? 'breathe 3s ease-in-out infinite, think-wobble 3.2s ease-in-out infinite'
    : `breathe ${speaking ? 2.6 : 3.6}s ease-in-out infinite`
  // Heartbeat cadence conveys the state's inner tempo — never fully at rest.
  const beatDur = speaking ? 0.9 : thinking ? 1.5 : listening ? 2 : 3.4

  // Holographic globe wireframe — longitude meridians (vertical ellipses) and
  // latitude parallels (perspective-flattened horizontal ellipses), so the body
  // reads as a projected 3D sphere of light rather than a solid planet.
  const R = planetR
  const spinDur = thinking ? 3.5 : listening ? 5 : 6.5
  const meridianCount = 5
  const parallels = [-0.62, -0.31, 0, 0.31, 0.62].map((k) => {
    const dy = R * k
    const rx = Math.sqrt(Math.max(0, R * R - dy * dy))
    return { dy, rx, ry: rx * 0.17 }
  })
  // Raster scanlines filling the sphere — the classic hologram texture.
  const raster: number[] = []
  for (let y = -R + 2; y < R; y += 3.5) raster.push(y)

  // Faint starfield in the containment field — fixed positions, twinkling out of
  // phase, so the core sits in a small pocket of space rather than a void.
  const stars = [
    { x: 52, y: 64, r: 1.3, d: 3.2, t: 0 }, { x: 150, y: 58, r: 1, d: 2.8, t: 1.1 },
    { x: 66, y: 141, r: 1.1, d: 3.6, t: 0.5 }, { x: 146, y: 138, r: 1.4, d: 3, t: 1.8 },
    { x: 40, y: 104, r: 0.9, d: 2.6, t: 2.2 }, { x: 161, y: 96, r: 1.2, d: 4, t: 0.8 },
    { x: 100, y: 38, r: 1, d: 3.4, t: 1.4 }, { x: 108, y: 160, r: 1.1, d: 2.9, t: 2.6 },
    { x: 74, y: 52, r: 0.9, d: 3.8, t: 0.3 }, { x: 133, y: 152, r: 1, d: 3.1, t: 1.6 },
    { x: 56, y: 120, r: 1, d: 2.7, t: 2 }, { x: 149, y: 120, r: 0.9, d: 3.5, t: 0.6 },
  ]

  return (
    <div
      className={`relative ${className}`}
      style={{
        opacity: muted ? 0.5 : 1,
        cursor: onClick ? 'pointer' : 'default',
        width: size,
        height: size,
        '--kiva-c': stateColor,
        transition: '--kiva-c 650ms cubic-bezier(0.22, 1, 0.36, 1)',
      } as CSSProperties}
      onClick={onClick}
      role="img"
      aria-label={`KIVA cognitive core — ${state}`}
    >
      <svg
        viewBox="0 0 200 200"
        width={size}
        height={size}
        fill="none"
        style={{
          filter: `drop-shadow(0 0 26px color-mix(in srgb, ${color} 30%, transparent))`,
          animation: `holo-flicker 6s ease-in-out infinite, holo-glitch ${thinking ? 5 : 9}s steps(1, end) infinite`,
        }}
      >
        <defs>
          <radialGradient id={gradId} cx="34%" cy="28%" r="84%">
            <stop offset="0%" stopColor={color} stopOpacity="1" />
            <stop offset="32%" stopColor={color} stopOpacity="0.62" />
            <stop offset="66%" stopColor={color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={color} stopOpacity="0.1" />
          </radialGradient>
          {/* atmospheric bloom — a soft glowing envelope, richer than a flat shadow */}
          <radialGradient id={haloId} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={color} stopOpacity="0.28" />
            <stop offset="42%" stopColor={color} stopOpacity="0.1" />
            <stop offset="72%" stopColor={color} stopOpacity="0.03" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </radialGradient>
          {/* faint self-lit depth — holograms glow more toward their core */}
          <radialGradient id={shadeId} cx="42%" cy="38%" r="66%">
            <stop offset="0%" stopColor={color} stopOpacity="0.14" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </radialGradient>
          {/* fresnel limb — a projected sphere is brightest where it curves away,
              so the wireframe reads as volume rather than a flat disc of lines */}
          <radialGradient id={rimId} cx="50%" cy="50%" r="50%">
            <stop offset="55%" stopColor={color} stopOpacity="0" />
            <stop offset="86%" stopColor={color} stopOpacity="0.04" />
            <stop offset="100%" stopColor={color} stopOpacity="0.34" />
          </radialGradient>
          <clipPath id={clipId}>
            <circle cx={c} cy={c} r={planetR} />
          </clipPath>
        </defs>

        {/* the whole projection is suspended in the air — a gentle levitation, so
            KIVA reads as a live presence held in a field, never parked */}
        <g style={{ transformOrigin: 'center', animation: 'hud-float 7s ease-in-out infinite' }}>

        {/* atmospheric bloom */}
        <circle cx={c} cy={c} r={96} fill={`url(#${haloId})`} style={{ transformOrigin: 'center', animation: `halo-pulse ${speaking ? 2.6 : thinking ? 3.4 : 4.8}s ease-in-out infinite` }} />

        {/* ambient presence ping — the entity radiates even at rest; the louder
            listen/voice ripples take over during those states */}
        {!listening &&
          !speaking &&
          [0, 1.6].map((delay) => (
            <circle
              key={delay}
              cx={c}
              cy={c}
              r={planetR}
              stroke={color}
              strokeWidth={1}
              style={{ transformOrigin: 'center', animation: `ambient-pulse ${thinking ? 2.6 : 3.2}s ease-out ${delay}s infinite` }}
            />
          ))}

        {/* faint containment field */}
        <circle cx={c} cy={c} r={92} stroke={color} strokeOpacity={0.07} strokeWidth={1} />

        {/* HUD tick ring — an instrument reticle slowly rotating around the core */}
        <g style={{ transformOrigin: 'center', animation: `orbit-cw ${thinking ? 16 : 28}s linear infinite` }}>
          {Array.from({ length: 24 }).map((_, i) => {
            const a = ((i * 15) * Math.PI) / 180
            const long = i % 4 === 0
            const r1 = long ? 84 : 88
            return (
              <line
                key={i}
                x1={c + Math.cos(a) * r1}
                y1={c + Math.sin(a) * r1}
                x2={c + Math.cos(a) * 92}
                y2={c + Math.sin(a) * 92}
                stroke={color}
                strokeOpacity={long ? 0.38 : 0.16}
                strokeWidth={long ? 1 : 0.6}
              />
            )
          })}
        </g>
        {/* HUD readout arc — a segmented ring counter-rotating for a live instrument feel */}
        <circle
          cx={c}
          cy={c}
          r={96}
          stroke={color}
          strokeOpacity={0.24}
          strokeWidth={1}
          strokeDasharray="2 10 34 8 3 140"
          style={{ transformOrigin: 'center', animation: `orbit-ccw ${thinking ? 12 : 20}s linear infinite` }}
        />

        {/* starfield */}
        {stars.map((s, i) => (
          <circle key={i} cx={s.x} cy={s.y} r={s.r} fill={color} style={{ transformOrigin: `${s.x}px ${s.y}px`, animation: `twinkle ${s.d}s ease-in-out ${s.t}s infinite` }} />
        ))}

        {/* gyroscopic orbital planes with traveling data nodes (behind planet) */}
        {planes.map((p, i) => (
          <g key={i} transform={`rotate(${p.tilt} ${c} ${c})`}>
            <g style={{ transformOrigin: 'center', animation: `${p.dir} ${p.dur}s linear infinite` }}>
              <ellipse cx={c} cy={c} rx={p.rx} ry={p.ry} stroke={color} strokeOpacity={p.op} strokeWidth={1} />
              {/* node with a soft comet trail */}
              <circle cx={c + p.rx} cy={c} r={4.2} fill={color} opacity={0.25} style={{ filter: 'blur(2px)' }} />
              <circle cx={c + p.rx} cy={c} r={2.2} fill={color} style={{ filter: `drop-shadow(0 0 5px ${color})` }} />
            </g>
          </g>
        ))}

        {/* Listening — ripples drawn inward as the core drinks in sound */}
        {listening &&
          [0, 0.8].map((delay) => (
            <circle
              key={delay}
              cx={c}
              cy={c}
              r={planetR}
              stroke={color}
              strokeWidth={1}
              style={{ transformOrigin: 'center', animation: `listen-ripple 1.6s ease-out ${delay}s infinite` }}
            />
          ))}

        {/* Saturn assembly — the living body: breathes, wobbles while thinking */}
        <g style={{ transformOrigin: 'center', animation: saturnAnim }}>
          <g transform={`rotate(-22 ${c} ${c})`}>
            {/* ring — back half (behind the planet) */}
            <ellipse cx={c} cy={c} rx={ringRx} ry={ringRy} stroke={color} strokeOpacity={0.55} strokeWidth={1.4} />
            <ellipse cx={c} cy={c} rx={gapRx} ry={gapRy} stroke={color} strokeOpacity={0.28} strokeWidth={1} />
            {/* energy flowing around the band — reads as a live tech halo, not rock */}
            <ellipse
              cx={c}
              cy={c}
              rx={ringRx}
              ry={ringRy}
              stroke={color}
              strokeOpacity={0.9}
              strokeWidth={1.4}
              strokeLinecap="round"
              strokeDasharray="1.5 9"
              style={{ filter: `drop-shadow(0 0 3px ${color})`, animation: `ring-flow ${thinking ? 1.1 : 1.8}s linear infinite` }}
            />

            {/* holographic globe body — translucent light, not solid matter */}
            <g clipPath={`url(#${clipId})`}>
              {/* faint volumetric fill */}
              <circle cx={c} cy={c} r={planetR} fill={`url(#${gradId})`} opacity={0.4} />
              {/* self-lit core glow */}
              <circle cx={c} cy={c} r={planetR} fill={`url(#${shadeId})`} />

              {/* raster scanlines — the hologram texture */}
              {raster.map((y, i) => (
                <line key={`r${i}`} x1={c - R} y1={c + y} x2={c + R} y2={c + y} stroke={color} strokeOpacity={0.07} strokeWidth={0.5} />
              ))}

              {/* heartbeat — diffuse inner glow, not a pupil */}
              <circle
                cx={c}
                cy={c}
                r={planetR * 0.42 * (1 + react * 0.5)}
                fill={color}
                style={{
                  filter: `blur(3px) drop-shadow(0 0 7px ${color})`,
                  transformOrigin: `${c}px ${c}px`,
                  animation: `core-pulse ${beatDur}s ease-in-out infinite`,
                }}
              />

              {/* latitude parallels — static rings of the spinning globe */}
              {parallels.map((p, i) => (
                <ellipse key={`p${i}`} cx={c} cy={c + p.dy} rx={p.rx} ry={p.ry} stroke={color} strokeOpacity={0.24} strokeWidth={0.7} />
              ))}
              {/* longitude meridians — phased scaleX sweeps read as a real spin */}
              {Array.from({ length: meridianCount }).map((_, i) => (
                <ellipse
                  key={`m${i}`}
                  cx={c}
                  cy={c}
                  rx={R}
                  ry={R}
                  stroke={color}
                  strokeOpacity={0.3}
                  strokeWidth={0.7}
                  style={{ transformOrigin: 'center', animation: `globe-spin ${spinDur}s linear ${(-(i * spinDur) / meridianCount).toFixed(3)}s infinite` }}
                />
              ))}

              {/* fresnel limb glow — brightens the curve of the sphere */}
              <circle cx={c} cy={c} r={planetR} fill={`url(#${rimId})`} />

              {/* projection sweep travelling down the globe */}
              <line
                x1={c - R}
                y1={c}
                x2={c + R}
                y2={c}
                stroke={color}
                strokeWidth={1.4}
                strokeLinecap="round"
                style={{ filter: `drop-shadow(0 0 5px ${color})`, animation: `holo-scan ${listening ? 2 : thinking ? 2.4 : 3.2}s ease-in-out infinite` }}
              />
            </g>
            {/* glowing projection edge */}
            <circle cx={c} cy={c} r={planetR} stroke={color} strokeOpacity={0.7} strokeWidth={1} style={{ filter: `drop-shadow(0 0 4px ${color})` }} />

            {/* ring — front half (passes in front of the planet) */}
            <path d={frontArc(ringRx, ringRy)} stroke={color} strokeOpacity={0.85} strokeWidth={1.4} strokeLinecap="round" />
            <path d={frontArc(gapRx, gapRy)} stroke={color} strokeOpacity={0.45} strokeWidth={1} strokeLinecap="round" />
            {/* travelling glint along the front ring — a live specular sweep */}
            <path
              d={frontArc(ringRx, ringRy)}
              stroke={color}
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeDasharray="26 200"
              style={{ filter: `drop-shadow(0 0 4px ${color})`, animation: `ring-glint ${thinking ? 3.2 : 5.5}s ease-in-out infinite` }}
            />
          </g>
        </g>

        {/* Speaking — concentric voice waves radiating outward */}
        {speaking &&
          [0, 0.6, 1.2].map((delay) => (
            <circle
              key={delay}
              cx={c}
              cy={c}
              r={planetR}
              stroke={color}
              strokeWidth={1}
              style={{ transformOrigin: 'center', animation: `voice-wave 1.8s ease-out ${delay}s infinite` }}
            />
          ))}
        </g>
      </svg>
    </div>
  )
}

export default CognitiveCore
