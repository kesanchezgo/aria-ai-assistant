/**
 * InstrumentFrame — the HUD's targeting language, scaled down for modals.
 *
 * A set of four corner brackets that hug a positioned container's edges plus a
 * faint scan line that sweeps the top edge. It turns a plain rounded dialog into
 * something that reads as a panel *inside* the console — same vocabulary as the
 * AmbientField brackets and the Omnibar scan line, just contained.
 *
 * Drop it as the first child of any `relative` container. It's inert decoration
 * (pointer-events-none, aria-hidden) and inherits the accent via `color`.
 */
export function InstrumentFrame({ accent = 'var(--color-sky-core)' }: { accent?: string }) {
  const corners: Array<{ pos: string; rot: string }> = [
    { pos: 'top-1.5 left-1.5', rot: 'rotate-0' },
    { pos: 'top-1.5 right-1.5', rot: 'rotate-90' },
    { pos: 'bottom-1.5 right-1.5', rot: 'rotate-180' },
    { pos: 'bottom-1.5 left-1.5', rot: '-rotate-90' },
  ]
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-20 overflow-hidden rounded-2xl">
      {corners.map((c, i) => (
        <svg
          key={i}
          className={`absolute ${c.pos} ${c.rot}`}
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          style={{ color: accent, opacity: 0.5 }}
        >
          <path d="M1 7V1h6" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
        </svg>
      ))}
      {/* top-edge scan — mirrors the Omnibar command console */}
      <span
        className="absolute top-0 left-0 h-px"
        style={{
          width: '24%',
          background: `linear-gradient(90deg, transparent, ${accent}, transparent)`,
          opacity: 0.6,
          animation: 'omni-scan 7s ease-in-out infinite',
        }}
      />
    </div>
  )
}
