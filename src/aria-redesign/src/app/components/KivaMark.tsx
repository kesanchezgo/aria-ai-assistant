import { useId } from 'react'

type KivaMarkProps = {
  size?: number
  color?: string
  /** silueta plana (rellenos sólidos, sin gradientes) — más nítida bajo ~18px */
  flat?: boolean
  className?: string
  title?: string
}

/** Static KIVA mark used by the reference settings and boot surfaces. */
export function KivaMark({ size = 24, color = 'currentColor', flat = false, className, title = 'KIVA' }: KivaMarkProps) {
  const uid = useId().replace(/[:]/g, '')
  const coreId = `kiva-mark-core-${uid}`
  const shadeId = `kiva-mark-shade-${uid}`
  const clipId = `kiva-mark-clip-${uid}`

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
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" className={className} role="img" aria-label={title} style={{ color }}>
      <defs>
        <radialGradient id={coreId} cx="38%" cy="34%" r="74%">
          <stop offset="0%" stopColor="currentColor" stopOpacity="1" />
          <stop offset="58%" stopColor="currentColor" stopOpacity="0.5" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.24" />
        </radialGradient>
        <linearGradient id={shadeId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="44%" stopColor="#000" stopOpacity="0" />
          <stop offset="100%" stopColor="#000" stopOpacity="0.5" />
        </linearGradient>
        <clipPath id={clipId}><circle cx="12" cy="12" r="5" /></clipPath>
      </defs>
      <g transform="rotate(-25 12 12)">
        <ellipse cx="12" cy="12" rx="10.3" ry="4.15" stroke="currentColor" strokeOpacity="0.34" strokeWidth="1.1" />
      </g>
      <circle cx="12" cy="12" r="5" fill={`url(#${coreId})`} />
      <g clipPath={`url(#${clipId})`}><circle cx="12" cy="12" r="5" fill={`url(#${shadeId})`} /></g>
      <circle cx="12" cy="12" r="5" stroke="currentColor" strokeOpacity="0.72" strokeWidth="0.9" />
      <g transform="rotate(-25 12 12)">
        <path d="M1.7 12 A10.3 4.15 0 0 0 22.3 12" stroke="currentColor" strokeOpacity="0.92" strokeWidth="1.2" strokeLinecap="round" />
        <circle cx="21.2" cy="12" r="1.65" fill="currentColor" style={{ filter: 'drop-shadow(0 0 1.5px currentColor)' }} />
      </g>
    </svg>
  )
}

export function KivaWordmark({ size = 22, color = 'var(--aria-primary)', tagline, className }: { size?: number; color?: string; tagline?: string; className?: string }) {
  return (
    <div className={`flex items-center gap-2.5 ${className ?? ''}`}>
      <KivaMark size={size} color={color} />
      <div className="flex flex-col leading-none">
        <span className="font-mono text-[13px] tracking-[0.34em] text-[color:var(--aria-text-primary)]">KIVA</span>
        {tagline ? <span className="mt-1 font-mono text-[8px] uppercase tracking-[0.22em] text-[color:var(--aria-text-ghost)]">{tagline}</span> : null}
      </div>
    </div>
  )
}
