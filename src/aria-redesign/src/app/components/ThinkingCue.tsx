/* Exporta componente(s) + constantes/hooks compartidos (convención del proyecto): fast-refresh de HMR no aplica. */
/* eslint-disable react-refresh/only-export-components */
/**
 * ThinkingCue — while KIVA composes, it says out loud how it's approaching the
 * turn. Makes the process visible, not just the result. Hovers just above the
 * Omnibar, exactly where the reply will land.
 */

/** How KIVA narrates the register it detected for the turn. */
export const CUE_REASON: Record<string, string> = {
  debug: 'detecté un stack trace — voy directo a la causa raíz',
  interview: 'esto huele a práctica de entrevista — me pongo riguroso',
  meeting: 'hay agenda y decisiones — extraigo acuerdos y action items',
  code: 'veo código — reviso con precisión técnica',
  english: 'practicamos inglés — corrijo gramática y términos al vuelo',
  writing: 'quieres redactar — cuido tu voz y el estilo',
  general: 'nada técnico que encuadrar — razono libre, como somos',
}

export function ThinkingCue({ reason, accent }: { reason: string; accent: string }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-28 z-30 flex justify-center px-6">
      <div
        className="animate-cue relative flex max-w-xl items-center gap-3 overflow-hidden rounded-full border bg-surface/60 py-2 pr-4 pl-3.5 backdrop-blur-2xl"
        style={{
          borderColor: 'color-mix(in srgb, currentColor 0%, transparent)',
          boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${accent} 22%, transparent), 0 8px 30px -12px color-mix(in srgb, ${accent} 33%, transparent)`,
        }}
      >
        {/* slow specular pass — the surface feels alive, not static */}
        <span
          className="pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 skew-x-[-18deg]"
          style={{
            background: `linear-gradient(90deg, transparent, color-mix(in srgb, ${accent} 13%, transparent), transparent)`,
            animation: 'cue-sheen 2.8s ease-in-out infinite',
          }}
        />
        <span className="animate-spark shrink-0" style={{ color: accent }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3l1.6 4.4L18 11l-4.4 1.6L12 17l-1.6-4.4L6 11l4.4-1.6L12 3Z" />
          </svg>
        </span>
        <span className="truncate font-mono text-[11px] italic leading-none tracking-[0.03em] text-ink-100/90">
          {reason}
        </span>
        {/* thinking ellipsis — one dot breathing at a time */}
        <span className="flex shrink-0 items-center gap-1 pl-0.5">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="size-[3px] rounded-full"
              style={{ backgroundColor: accent, animation: `cue-dot 1.4s ease-in-out ${i * 0.18}s infinite` }}
            />
          ))}
        </span>
      </div>
    </div>
  )
}
