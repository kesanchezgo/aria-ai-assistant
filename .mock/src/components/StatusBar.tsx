import { useEffect, useRef, useState } from 'react'
import { MODES, OPERATORS, STATE_UI, SYSTEM_METRICS, TIER_META, type CoreState, type Mode, type ModeId, type Operator } from '../lib/kiva'

/** Per-interlocutor marks — hand-drawn, no icon library. */
function OperatorGlyph({ id }: { id: Operator['id'] }) {
  const p = { width: 12, height: 12, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  switch (id) {
    // owner/creator — a signet: head with an authorship spark
    case 'owner': return (<svg {...p}><circle cx="12" cy="8" r="3.2" /><path d="M5.5 20c0-3.6 2.9-6.5 6.5-6.5s6.5 2.9 6.5 6.5" /><path d="M18 3.5l.7 1.8 1.8.7-1.8.7L18 8.5l-.7-1.8L15.5 6l1.8-.7L18 3.5Z" /></svg>)
    // family — two heads, shared circle
    case 'family': return (<svg {...p}><circle cx="8.5" cy="9" r="2.6" /><circle cx="15.5" cy="9" r="2.6" /><path d="M3.5 19c0-2.8 2.2-4.8 5-4.8M20.5 19c0-2.8-2.2-4.8-5-4.8" /></svg>)
    // stranger — a head inside a dashed, unverified ring
    default: return (<svg {...p}><circle cx="12" cy="9" r="2.8" /><path d="M6.5 19.5c0-3 2.5-5.2 5.5-5.2s5.5 2.2 5.5 5.2" strokeDasharray="2.4 2.4" /></svg>)
  }
}

/** Behavioral-detection mark — a soft radar sweep (KIVA infers who it's addressing). */
function DetectGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 12L18.5 7" />
      <path d="M12 4.5a7.5 7.5 0 1 0 7.3 5.8" strokeDasharray="1.5 3" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
    </svg>
  )
}

function AutoGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3Z" />
      <path d="M18 15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2Z" />
    </svg>
  )
}

function ModeGlyphMini({ id }: { id: Mode['id'] }) {
  const p = { width: 12, height: 12, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  switch (id) {
    case 'interview': return (<svg {...p}><rect x="4" y="7" width="16" height="12" rx="2" /><path d="M9 7V5a3 3 0 0 1 6 0v2" /></svg>)
    case 'english': return (<svg {...p}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.5 3.8 5.7 3.8 9S14.5 18.5 12 21" /></svg>)
    case 'meeting': return (<svg {...p}><circle cx="7" cy="10" r="3" /><circle cx="17" cy="10" r="3" /><path d="M2 20c0-2.8 2.2-5 5-5M22 20c0-2.8-2.2-5-5-5" /></svg>)
    case 'code': return (<svg {...p}><path d="M9 8l-4 4 4 4M15 8l4 4-4 4" /></svg>)
    case 'debug': return (<svg {...p}><rect x="8" y="8" width="8" height="10" rx="4" /><path d="M12 4v4M5 10l3 1M19 10l-3 1" /></svg>)
    case 'writing': return (<svg {...p}><path d="M4 20h16M6 16l9-9a2 2 0 0 0-3-3l-9 9v3h3Z" /></svg>)
    default: return (<svg {...p}><circle cx="12" cy="12" r="8" /><path d="M12 8v4l2.5 2.5" /></svg>)
  }
}

function Metric({ label, value, dot }: { label: string; value: string; dot?: string }) {
  return (
    <span className="flex items-center gap-1.5">
      {dot && (
        <span
          className="size-1.5 rounded-full"
          style={{ backgroundColor: dot, boxShadow: `0 0 6px ${dot}` }}
        />
      )}
      <span className="text-ink-600">{label}:</span>
      <span className="text-ink-100">{value}</span>
    </span>
  )
}

type Props = {
  operator: Operator
  onOperator: (id: Operator['id']) => void
  coreState: CoreState
  compactCore: boolean
  voiceEnabled: boolean
  activeMode: Mode
  /** live lens list (reflects user edits); falls back to defaults */
  modes?: Mode[]
  isAuto: boolean
  onOpenModes: () => void
  onSetAuto: () => void
  onSetMode: (id: ModeId) => void
  theme: 'dark' | 'light'
  onToggleTheme: () => void
  soundOn: boolean
  onToggleSound: () => void
  onEnterHud: () => void
  onOpenHistory: () => void
  onOpenSettings: () => void
  onOpenStyleGuide: () => void
  onOpenProactive: () => void
  /** unacted observations KIVA has surfaced this session */
  pendingCount: number
}

export function StatusBar({
  operator,
  onOperator,
  coreState,
  compactCore,
  voiceEnabled,
  activeMode,
  modes = MODES,
  isAuto,
  onOpenModes,
  onSetAuto,
  onSetMode,
  theme,
  onToggleTheme,
  soundOn,
  onToggleSound,
  onEnterHud,
  onOpenHistory,
  onOpenSettings,
  onOpenStyleGuide,
  onOpenProactive,
  pendingCount,
}: Props) {
  const mode = activeMode ?? modes[0]
  const [focusOpen, setFocusOpen] = useState(false)
  const [opOpen, setOpOpen] = useState(false)
  const focusRef = useRef<HTMLDivElement>(null)
  const opRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!focusOpen) return
    const onDoc = (e: MouseEvent) => {
      if (focusRef.current && !focusRef.current.contains(e.target as Node)) setFocusOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setFocusOpen(false)
    document.addEventListener('mousedown', onDoc)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      window.removeEventListener('keydown', onKey)
    }
  }, [focusOpen])

  useEffect(() => {
    if (!opOpen) return
    const onDoc = (e: MouseEvent) => {
      if (opRef.current && !opRef.current.contains(e.target as Node)) setOpOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpOpen(false)
    document.addEventListener('mousedown', onDoc)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      window.removeEventListener('keydown', onKey)
    }
  }, [opOpen])
  const voice = !voiceEnabled
    ? 'OFFLINE'
    : coreState === 'listening'
      ? 'LISTENING'
      : coreState === 'speaking'
        ? 'SPEAKING'
        : 'STANDBY'
  const voiceDot = !voiceEnabled
    ? 'var(--color-ink-600)'
    : coreState === 'speaking' || coreState === 'listening'
      ? STATE_UI[coreState].color
      : 'var(--color-ink-600)'

  return (
    <header className="fixed inset-x-0 top-0 z-30 flex h-8 items-center justify-between border-b border-hairline bg-surface/70 px-4 backdrop-blur-2xl">
      <div className="flex items-center gap-4 font-mono text-[11px] tracking-[0.12em]">
        {/* history drawer trigger */}
        <button
          onClick={onOpenHistory}
          className="flex size-6 items-center justify-center rounded-md text-ink-400 transition-all duration-200 hover:bg-white/[0.06] hover:text-ink-100 active:scale-90 focus-visible:ring-2 focus-visible:ring-sky-core/40 focus-visible:outline-none"
          aria-label="Open history"
          title="Sessions"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <path d="M4 7h16M4 12h16M4 17h10" />
          </svg>
        </button>
        {/* Reserves the slot the migrating CognitiveCore settles into */}
        {compactCore && (
          <div className="flex items-center gap-2" style={{ paddingLeft: 34 }}>
            <span className="text-ink-100">KIVA</span>
            <span className="text-ink-600">·</span>
          </div>
        )}
        <Metric label="CORE" value={SYSTEM_METRICS.core} dot="var(--color-emerald-ok)" />
        <span className="hidden text-ink-600 sm:inline">·</span>
        <span className="hidden sm:inline">
          <Metric label="MEMORY" value={`${SYSTEM_METRICS.memory} / DUAL-TENANT`} />
        </span>
        <span className="hidden text-ink-600 md:inline">·</span>
        <span className="hidden md:inline">
          <Metric label="VOICE" value={voice} dot={voiceDot} />
        </span>
      </div>

      <div className="flex items-center gap-2">
        {/* Focus lens — AUTO by default (KIVA detects the register). The pill
            opens a compact micro-menu of lenses; a pinned lens sharpens, never
            replaces, KIVA. "Directivas…" opens the full Lentes de Enfoque manager. */}
        <div ref={focusRef} className="relative">
          <button
            onClick={() => setFocusOpen((v) => !v)}
            className="flex items-center gap-1.5 rounded-md border py-0.5 pr-1.5 pl-2 font-mono text-[10px] tracking-[0.12em] transition-all duration-200 hover:bg-white/[0.05] active:scale-95 focus-visible:ring-2 focus-visible:ring-sky-core/40 focus-visible:outline-none"
            title={
              isAuto
                ? `Enfoque adaptativo — KIVA detectó: ${mode.name}.`
                : `Lente fijada — ${mode.name}.`
            }
            style={{
              color: 'var(--color-ink-400)',
              borderColor: focusOpen ? 'var(--color-hairline-strong)' : 'var(--color-hairline)',
            }}
            aria-haspopup="menu"
            aria-expanded={focusOpen}
          >
            <span className="hidden text-ink-600 sm:inline">FOCUS:</span>
            {isAuto ? (
              <>
                <span className="relative text-sky-core">
                  <AutoGlyph />
                  {/* sensing pulse — KIVA is actively self-focusing */}
                  <span className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-sky-core" style={{ boxShadow: '0 0 6px var(--color-sky-core)', animation: 'halo-pulse 2.4s ease-in-out infinite' }} />
                </span>
                <span className="hidden text-ink-100 md:inline">AUTO-DETECT</span>
                <span className="hidden text-ink-600 md:inline">·</span>
                <span style={{ color: mode.accent }}>{mode.label}</span>
              </>
            ) : (
              <>
                <span style={{ color: mode.accent }}>
                  <ModeGlyphMini id={mode.id} />
                </span>
                <span className="hidden text-ink-100 sm:inline">{mode.label}</span>
                <span
                  className="rounded-sm px-1 text-[8px] tracking-[0.1em]"
                  style={{ color: mode.accent, backgroundColor: `${mode.accent}1f` }}
                  title="Lente fijada"
                >
                  FIJA
                </span>
              </>
            )}
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`text-ink-600 transition-transform duration-200 ${focusOpen ? 'rotate-180' : ''}`}>
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>

          {focusOpen && (
            <div
              role="menu"
              className="absolute right-0 top-[calc(100%+6px)] z-50 w-64 overflow-hidden rounded-lg border border-hairline bg-surface/95 p-1 shadow-e2 backdrop-blur-2xl"
              style={{ animation: 'rise-in 0.18s cubic-bezier(0.22,1,0.36,1) both' }}
            >
              <div className="px-2.5 pt-1.5 pb-1 font-mono text-[8.5px] leading-relaxed tracking-[0.08em] text-ink-600">
                KIVA razona libre sobre cualquier tema. Los lentes no lo limitan — solo fuerzan un encuadre.
              </div>

              {/* Adaptive brain — the default (KIVA self-focuses) */}
              <button
                role="menuitemradio"
                aria-checked={isAuto}
                onClick={() => { onSetAuto(); setFocusOpen(false) }}
                className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-white/[0.05]"
              >
                <span className="text-sky-core"><AutoGlyph /></span>
                <span className="min-w-0 flex-1">
                  <span className="block font-mono text-[11px] tracking-[0.06em] text-ink-100">Auto · Adaptive Brain</span>
                  <span className="block font-mono text-[9px] tracking-[0.06em] text-ink-600">KIVA decide el registro él mismo · recomendado</span>
                </span>
                {isAuto && <span className="size-1.5 rounded-full bg-sky-core shadow-[0_0_6px_var(--color-sky-core)]" />}
              </button>

              <div className="mx-2.5 my-1 flex items-center gap-2">
                <span className="font-mono text-[8px] tracking-[0.14em] text-ink-600">FORZAR LENTE · OVERRIDE</span>
                <span className="h-px flex-1 bg-hairline" />
              </div>

              {modes.map((m) => {
                const on = !isAuto && m.id === mode.id
                return (
                  <button
                    key={m.id}
                    role="menuitemradio"
                    aria-checked={on}
                    onClick={() => { onSetMode(m.id); setFocusOpen(false) }}
                    className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-white/[0.05]"
                  >
                    <span style={{ color: m.accent }}><ModeGlyphMini id={m.id} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-mono text-[11px] tracking-[0.06em] text-ink-100">{m.name}</span>
                      <span className="block truncate font-mono text-[9px] tracking-[0.06em] text-ink-600">{m.subtitle}</span>
                    </span>
                    {on && <span className="size-1.5 rounded-full" style={{ backgroundColor: m.accent, boxShadow: `0 0 6px ${m.accent}` }} />}
                  </button>
                )
              })}

              <div className="my-1 h-px bg-hairline" />

              <button
                role="menuitem"
                onClick={() => { setFocusOpen(false); onOpenModes() }}
                className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left font-mono text-[10px] tracking-[0.1em] text-ink-400 transition-colors hover:bg-white/[0.05] hover:text-ink-100"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
                  <circle cx="12" cy="12" r="3" />
                  <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1" strokeLinecap="round" />
                </svg>
                Custom Focus Directives…
              </button>
            </div>
          )}
        </div>

        {/* Interlocutor — NOT a login. In production KIVA infers who it's
            addressing behaviorally (docs/IDENTITY.md: no password/token);
            owner is asserted by config (isOwnerTenant). Here it's a demo lens
            to preview each trust posture. */}
        <div ref={opRef} className="relative">
          <button
            onClick={() => setOpOpen((v) => !v)}
            className="flex items-center gap-1.5 rounded-md border py-0.5 pr-1.5 pl-2 font-mono text-[10px] tracking-[0.12em] transition-all duration-200 hover:bg-white/[0.05] active:scale-95 focus-visible:ring-2 focus-visible:ring-sky-core/40 focus-visible:outline-none"
            style={{ borderColor: opOpen ? 'var(--color-hairline-strong)' : 'var(--color-hairline)' }}
            aria-haspopup="menu"
            aria-expanded={opOpen}
            title="Interlocutor detectado — preview de postura de confianza (no es login)"
          >
            <span style={{ color: operator.accent }}><OperatorGlyph id={operator.id} /></span>
            <span className="text-ink-100">{operator.tag.toUpperCase()}</span>
            <span className="hidden text-ink-600 sm:inline">·</span>
            <span className="hidden text-ink-400 sm:inline">t{operator.trust.toFixed(2)}</span>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`text-ink-600 transition-transform duration-200 ${opOpen ? 'rotate-180' : ''}`}>
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>

          {opOpen && (
            <div
              role="menu"
              className="absolute right-0 top-[calc(100%+6px)] z-50 w-[290px] overflow-hidden rounded-lg border border-hairline bg-surface/95 p-1 shadow-e2 backdrop-blur-2xl"
              style={{ animation: 'rise-in 0.18s cubic-bezier(0.22,1,0.36,1) both' }}
            >
              <div className="flex items-start gap-1.5 px-2.5 pt-1.5 pb-1">
                <span className="mt-px text-ink-400"><DetectGlyph /></span>
                <span className="font-mono text-[8.5px] leading-relaxed tracking-[0.06em] text-ink-400">
                  KIVA infiere al interlocutor por voz y contexto — sin contraseña. Owner se fija por config. Preview de postura ↓
                </span>
              </div>

              {OPERATORS.map((op) => {
                const on = op.id === operator.id
                return (
                  <button
                    key={op.id}
                    role="menuitemradio"
                    aria-checked={on}
                    onClick={() => { onOperator(op.id); setOpOpen(false) }}
                    className="w-full rounded-md px-2.5 py-2 text-left transition-colors hover:bg-white/[0.05]"
                    style={on ? { backgroundColor: `${op.accent}14` } : undefined}
                  >
                    <span className="flex items-center gap-2">
                      <span style={{ color: op.accent }}><OperatorGlyph id={op.id} /></span>
                      <span className="font-mono text-[11px] tracking-[0.06em] text-ink-100">{op.label}</span>
                      <span className="ml-auto flex items-center gap-1">
                        {op.canConfig && (
                          <span className="rounded-sm px-1 text-[7.5px] tracking-[0.1em] text-obsidian" style={{ backgroundColor: op.accent }}>CONFIG</span>
                        )}
                        {on && <span className="size-1.5 rounded-full" style={{ backgroundColor: op.accent, boxShadow: `0 0 6px ${op.accent}` }} />}
                      </span>
                    </span>
                    <span className="mt-1 block font-mono text-[8.5px] leading-relaxed tracking-[0.04em] text-ink-400">
                      {op.relation} · trust {op.trust.toFixed(2)}
                    </span>
                    {/* privacy-tier access — the real retrieval.ts gate */}
                    <span className="mt-1.5 flex flex-wrap gap-1">
                      {(['PUBLIC_LEGACY', 'FAMILY_ONLY', 'CONFIDENTIAL_VAULT'] as const).map((tier) => {
                        const granted = op.tiers.includes(tier)
                        return (
                          <span
                            key={tier}
                            className="rounded-sm border px-1 py-px text-[7.5px] tracking-[0.08em]"
                            style={
                              granted
                                ? { color: TIER_META[tier].color, borderColor: `${TIER_META[tier].color}55` }
                                : { color: 'var(--color-ink-600)', borderColor: 'var(--color-hairline)', textDecoration: 'line-through' }
                            }
                          >
                            {TIER_META[tier].label}
                          </span>
                        )
                      })}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Proactive center — KIVA's log of unbidden observations, with a live
            badge of how many are still pending action */}
        <button
          onClick={onOpenProactive}
          className="relative flex size-6 items-center justify-center rounded-md border border-hairline text-ink-400 transition-all duration-200 hover:border-hairline-strong hover:bg-white/[0.05] hover:text-ink-100 active:scale-90 focus-visible:ring-2 focus-visible:ring-sky-core/40 focus-visible:outline-none"
          aria-label={pendingCount > 0 ? `Centro proactivo · ${pendingCount} pendientes` : 'Centro proactivo'}
          title="Centro proactivo de KIVA"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="9" strokeOpacity="0.5" />
            <circle cx="12" cy="12" r="4.5" strokeOpacity="0.75" />
            <path d="M12 12L18.5 7.5" />
            <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
          </svg>
          {pendingCount > 0 && (
            <span
              className="absolute -top-1 -right-1 flex min-w-[13px] items-center justify-center rounded-full px-[3px] font-mono text-[8px] leading-none text-obsidian tabular-nums"
              style={{ height: 13, backgroundColor: 'var(--color-sky-core)', boxShadow: '0 0 6px var(--color-sky-core)' }}
            >
              {pendingCount > 9 ? '9+' : pendingCount}
            </span>
          )}
        </button>

        {/* Theme toggle */}
        <button
          onClick={onToggleTheme}
          className="flex size-6 items-center justify-center rounded-md border border-hairline text-ink-400 transition-all duration-200 hover:border-hairline-strong hover:bg-white/[0.05] hover:text-ink-100 active:scale-90 focus-visible:ring-2 focus-visible:ring-sky-core/40 focus-visible:outline-none"
          aria-label="Toggle theme"
          title={theme === 'dark' ? 'Switch to Daylight' : 'Switch to Obsidian'}
        >
          {theme === 'dark' ? (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none">
              <path
                d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
            </svg>
          ) : (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6 19 19M19 5l-1.4 1.4M6.4 17.6 5 19" />
            </svg>
          )}
        </button>

        {/* Sound cues toggle */}
        <button
          onClick={onToggleSound}
          className="flex size-6 items-center justify-center rounded-md border border-hairline text-ink-400 transition-all duration-200 hover:border-hairline-strong hover:bg-white/[0.05] hover:text-ink-100 active:scale-90 focus-visible:ring-2 focus-visible:ring-sky-core/40 focus-visible:outline-none"
          aria-label="Toggle sound cues"
          aria-pressed={soundOn}
          title={soundOn ? 'Silenciar señales de audio' : 'Activar señales de audio'}
          style={{ color: soundOn ? 'var(--color-sky-core)' : undefined }}
        >
          {soundOn ? (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 9v6h4l5 4V5L8 9H4Z" />
              <path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />
            </svg>
          ) : (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 9v6h4l5 4V5L8 9H4Z" />
              <path d="M17 9.5l4 5M21 9.5l-4 5" />
            </svg>
          )}
        </button>

        {/* HUD overlay mode */}
        <button
          onClick={onEnterHud}
          className="hidden size-6 items-center justify-center rounded-md border border-hairline text-ink-400 transition-all duration-200 hover:border-hairline-strong hover:bg-white/[0.05] hover:text-ink-100 active:scale-90 focus-visible:ring-2 focus-visible:ring-sky-core/40 focus-visible:outline-none sm:flex"
          aria-label="Enter HUD overlay"
          title="HUD overlay mode"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <rect x="13" y="4" width="7" height="16" rx="1.5" />
            <path d="M4 8h5M4 12h5M4 16h3" strokeLinecap="round" />
          </svg>
        </button>

        {/* style guide */}
        <button
          onClick={onOpenStyleGuide}
          className="hidden size-6 items-center justify-center rounded-md border border-hairline text-ink-400 transition-all duration-200 hover:border-hairline-strong hover:bg-white/[0.05] hover:text-ink-100 active:scale-90 focus-visible:ring-2 focus-visible:ring-sky-core/40 focus-visible:outline-none sm:flex"
          aria-label="Open design tokens"
          title="Design tokens"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <circle cx="8" cy="8" r="3.2" />
            <circle cx="16" cy="16" r="3.2" />
            <path d="M8 11.2V16M16 12.8V8" strokeLinecap="round" />
          </svg>
        </button>

        {/* settings */}
        <button
          onClick={onOpenSettings}
          className="flex size-6 items-center justify-center rounded-md border border-hairline text-ink-400 transition-all duration-200 hover:border-hairline-strong hover:bg-white/[0.05] hover:text-ink-100 active:scale-90 focus-visible:ring-2 focus-visible:ring-sky-core/40 focus-visible:outline-none"
          aria-label="Open settings"
          title="System configuration"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <circle cx="12" cy="12" r="3" />
            <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </header>
  )
}
