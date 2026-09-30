/**
 * LockOverlay — config is owner-only: secondary operators hit a tenant lock
 * (mirrors `creator profile is immutable for secondary operator` in retrieval.ts).
 */
export function LockOverlay({ operatorLabel, onSwitchOwner }: { operatorLabel: string; onSwitchOwner: () => void }) {
  const tag = operatorLabel === 'mateo' ? 'FAMILY · MATEO' : operatorLabel === 'stranger' ? 'STRANGER' : operatorLabel
  const accent = operatorLabel === 'mateo' ? '#10b981' : operatorLabel === 'stranger' ? '#f59e0b' : '#38bdf8'
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-surface/80 px-8 text-center backdrop-blur-xl">
      <span className="flex size-14 items-center justify-center rounded-2xl border border-amber-tac/30 text-amber-tac" style={{ boxShadow: '0 0 24px rgba(245,158,11,0.15)' }}>
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <rect x="4.5" y="10.5" width="15" height="9.5" rx="2" />
          <path d="M8 10.5V7a4 4 0 0 1 8 0v3.5" />
          <circle cx="12" cy="15" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      </span>
      <div>
        <div className="font-mono text-[12px] tracking-[0.2em] text-ink-100">CONFIGURACIÓN RESERVADA AL OWNER</div>
        <p className="mx-auto mt-2 max-w-sm text-[13px] leading-relaxed text-ink-400">
          El operador activo <span style={{ color: accent }}>{tag}</span> no puede escribir el perfil
          del creador ni ajustar el sistema. El acceso a la memoria se limita a sus niveles de confianza.
        </p>
      </div>
      <button
        onClick={onSwitchOwner}
        className="inline-flex items-center gap-2 rounded-md border border-sky-core/40 px-4 py-2 font-mono text-[10px] tracking-[0.16em] text-sky-core transition-all duration-200 hover:bg-sky-core/10 active:scale-[0.98]"
      >
        CAMBIAR A OWNER
      </button>
    </div>
  )
}
