import { useId } from 'react'

type Props = {
  /** rendered pixel size (square) */
  size?: number
  /** mark colour — defaults to currentColor so it inherits text colour */
  color?: string
  /** flat silhouette (solid fills, no gradients) — crisper below ~18px */
  flat?: boolean
  className?: string
  title?: string
}

/**
 * KIVA logomark — the cognitive core, crystallized into a still brand mark.
 *
 * It distills the living CognitiveCore (a ringed, orbited body) into one iconic
 * silhouette: a volumetric core with a top-left terminator for real depth, a
 * single tilted orbit drawn back-and-front so it reads dimensional, and one
 * luminous data node riding the front of the ring. Not a flat "atom": the
 * shaded sphere + off-axis single node are what make it unmistakably KIVA, and
 * the silhouette (disc + tilted ring) survives down to 16px.
 *
 * Monochrome by design — pass `color` (or set text colour) to tint it to the
 * live state or an operator accent.
 */
export function KivaMark({ size = 24, color = 'currentColor', flat = false, className, title = 'KIVA' }: Props) {
  const uid = useId().replace(/[:]/g, '')
  const coreId = `kv-core-${uid}`
  const shadeId = `kv-shade-${uid}`
  const clipId = `kv-clip-${uid}`

  // Flat silhouette — solid core, no terminator or gradient. Holds up crisp at
  // favicon / inline-text sizes where soft gradients muddy the form.
  if (flat) {
    return (
      <svg viewBox="0 0 24 24" width={size} height={size} fill="none" className={className} role="img" aria-label={title} style={{ color }}>
        <g transform="rotate(-25 12 12)">
          <ellipse cx="12" cy="12" rx="10.3" ry="4.15" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.2" />
        </g>
        <circle cx="12" cy="12" r="5" fill="currentColor" fillOpacity="0.9" />
        <g transform="rotate(-25 12 12)">
          <path d="M1.7 12 A10.3 4.15 0 0 0 22.3 12" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          <circle cx="21.2" cy="12" r="1.7" fill="currentColor" />
        </g>
      </svg>
    )
  }

  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      className={className}
      role="img"
      aria-label={title}
      style={{ color }}
    >
      <defs>
        {/* lit sphere — light gathers top-left */}
        <radialGradient id={coreId} cx="38%" cy="34%" r="74%">
          <stop offset="0%" stopColor="currentColor" stopOpacity="1" />
          <stop offset="58%" stopColor="currentColor" stopOpacity="0.5" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.24" />
        </radialGradient>
        {/* directional terminator — shade falls to bottom-right */}
        <linearGradient id={shadeId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="44%" stopColor="#000" stopOpacity="0" />
          <stop offset="100%" stopColor="#000" stopOpacity="0.5" />
        </linearGradient>
        <clipPath id={clipId}>
          <circle cx="12" cy="12" r="5" />
        </clipPath>
      </defs>

      {/* orbit — back half (behind the core) */}
      <g transform="rotate(-25 12 12)">
        <ellipse cx="12" cy="12" rx="10.3" ry="4.15" stroke="currentColor" strokeOpacity="0.34" strokeWidth="1.1" />
      </g>

      {/* core body — lit sphere with terminator shade */}
      <circle cx="12" cy="12" r="5" fill={`url(#${coreId})`} />
      <g clipPath={`url(#${clipId})`}>
        <circle cx="12" cy="12" r="5" fill={`url(#${shadeId})`} />
      </g>
      {/* rim light */}
      <circle cx="12" cy="12" r="5" stroke="currentColor" strokeOpacity="0.72" strokeWidth="0.9" />

      {/* orbit — front half (passes over the core) + a single luminous node */}
      <g transform="rotate(-25 12 12)">
        <path d="M1.7 12 A10.3 4.15 0 0 0 22.3 12" stroke="currentColor" strokeOpacity="0.92" strokeWidth="1.2" strokeLinecap="round" />
        <circle cx="21.2" cy="12" r="1.65" fill="currentColor" style={{ filter: 'drop-shadow(0 0 1.5px currentColor)' }} />
      </g>
    </svg>
  )
}

/**
 * KIVA wordmark lockup — the mark set beside the name, with an optional tagline.
 * The mark carries the colour; the name stays in ink so the pairing reads as a
 * single, quiet brand signature rather than two competing objects.
 */
export function KivaWordmark({
  size = 22,
  color = 'var(--color-sky-core)',
  tagline,
  className,
}: {
  size?: number
  color?: string
  tagline?: string
  className?: string
}) {
  return (
    <div className={`flex items-center gap-2.5 ${className ?? ''}`}>
      <KivaMark size={size} color={color} />
      <div className="flex flex-col leading-none">
        <span className="font-mono text-[13px] tracking-[0.34em] text-ink-100">KIVA</span>
        {tagline && (
          <span className="mt-1 font-mono text-[8px] tracking-[0.22em] text-ink-600 uppercase">{tagline}</span>
        )}
      </div>
    </div>
  )
}
