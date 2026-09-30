/* Exporta componente(s) + constantes/hooks compartidos (convención del proyecto): fast-refresh de HMR no aplica. */
/* eslint-disable react-refresh/only-export-components */
import { useEffect, useState, type ReactNode } from 'react'
import { useTheme } from '../ThemeContext'
import { LENS_META } from '../lensMeta'

interface ReferenceStatusBarProps {
  focusId: string
  focusLabel: string
  focusOptions: Array<{ id: string; label: string }>
  /** lente efectivo detectado en AUTO — colorea el pill y el title */
  effectiveModeId?: string
  onFocusChange: (focusId: string) => void
  operatorLabel: string
  onOperatorChange: (operator: string) => void
  voiceStatus: string
  connectionLabel: string
  connectionTitle: string
  onToggleTheme: () => void
  onOpenSessions: () => void
  onOpenModes: () => void
  onOpenSettings: () => void
  onOpenOverlay: () => void
  onOpenProactive: () => void
  onOpenStyleGuide?: () => void
  soundOn: boolean
  onToggleSound: () => void
  /** observaciones sin accionar del centro proactivo */
  pendingCount?: number
  /** el core morfó al header → reservar su slot "KIVA ·" */
  compactCore?: boolean
}

/** Per-lens accent (mirrors the reference palette — general reads as steel). */
export const FOCUS_ACCENTS: Record<string, string> = {
  auto: '#38bdf8',
  interview: '#38bdf8',
  english: '#10b981',
  meeting: '#f59e0b',
  code: '#38bdf8',
  debug: '#f87171',
  writing: '#10b981',
  general: '#adadb6',
}

/** Trust posture preview per interlocutor — display model of the tenant gate. */
/** Postura de confianza REAL por interlocutor — la usa también el gate de
    recuperación de memoria y el inspector cognitivo del turno. */
export const OPERATOR_META: Record<string, {
  accent: string
  trust: number
  relation: string
  tiers: Array<'PUBLIC_LEGACY' | 'FAMILY_ONLY' | 'CONFIDENTIAL_VAULT'>
  canConfig: boolean
}> = {
  owner: { accent: '#38bdf8', trust: 1.0, relation: 'creator', tiers: ['PUBLIC_LEGACY', 'FAMILY_ONLY', 'CONFIDENTIAL_VAULT'], canConfig: true },
  mateo: { accent: '#10b981', trust: 0.82, relation: 'family', tiers: ['PUBLIC_LEGACY', 'FAMILY_ONLY'], canConfig: false },
  stranger: { accent: '#f59e0b', trust: 0.3, relation: 'stranger', tiers: ['PUBLIC_LEGACY'], canConfig: false },
}

const TIER_META = {
  PUBLIC_LEGACY: { label: 'PÚBLICO', color: '#adadb6' },
  FAMILY_ONLY: { label: 'FAMILIA', color: '#10b981' },
  CONFIDENTIAL_VAULT: { label: 'BÓVEDA', color: '#38bdf8' },
} as const

const operators = [
  { value: 'owner', label: 'OWNER' },
  { value: 'mateo', label: 'FAMILY · MATEO' },
  { value: 'stranger', label: 'STRANGER' },
]

function AutoGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3Z" />
      <path d="M18 15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2Z" />
    </svg>
  )
}

function ModeGlyphMini({ id }: { id: string }) {
  const props = { width: 12, height: 12, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  switch (id) {
    case 'interview': return <svg {...props}><rect x="4" y="7" width="16" height="12" rx="2" /><path d="M9 7V5a3 3 0 0 1 6 0v2" /></svg>
    case 'english': return <svg {...props}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.5 3.8 5.7 3.8 9S14.5 18.5 12 21" /></svg>
    case 'meeting': return <svg {...props}><circle cx="7" cy="10" r="3" /><circle cx="17" cy="10" r="3" /><path d="M2 20c0-2.8 2.2-5 5-5M22 20c0-2.8-2.2-5-5-5" /></svg>
    case 'code': return <svg {...props}><path d="M9 8l-4 4 4 4M15 8l4 4-4 4" /></svg>
    case 'debug': return <svg {...props}><rect x="8" y="8" width="8" height="10" rx="4" /><path d="M12 4v4M5 10l3 1M19 10l-3 1" /></svg>
    case 'writing': return <svg {...props}><path d="M4 20h16M6 16l9-9a2 2 0 0 0-3-3l-9 9v3h3Z" /></svg>
    default: return <svg {...props}><circle cx="12" cy="12" r="8" /><path d="M12 8v4l2.5 2.5" /></svg>
  }
}

function OperatorGlyph({ operator }: { operator: string }) {
  if (operator === 'mateo') {
    return (
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <circle cx="8.5" cy="9" r="2.6" /><circle cx="15.5" cy="9" r="2.6" />
        <path d="M3.5 19c0-2.8 2.2-4.8 5-4.8M20.5 19c0-2.8-2.2-4.8-5-4.8" />
      </svg>
    )
  }

  if (operator === 'stranger') {
    return (
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <circle cx="12" cy="9" r="2.8" /><path d="M6.5 19.5c0-3 2.5-5.2 5.5-5.2s5.5 2.2 5.5 5.2" strokeDasharray="2.4 2.4" />
      </svg>
    )
  }

  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      <circle cx="12" cy="8" r="3.2" /><path d="M5.5 20c0-3.6 2.9-6.5 6.5-6.5s6.5 2.9 6.5 6.5" />
      <path d="M18 3.5l.7 1.8 1.8.7-1.8.7L18 8.5l-.7-1.8L15.5 6l1.8-.7L18 3.5Z" />
    </svg>
  )
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`text-ink-600 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  )
}

function MenuGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M4 7h16M4 12h16M4 17h10" />
    </svg>
  )
}

function ThemeGlyph({ dark }: { dark: boolean }) {
  return dark ? (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  ) : (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6 19 19M19 5l-1.4 1.4M6.4 17.6 5 19" />
    </svg>
  )
}

function OverlayGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <rect x="13" y="4" width="7" height="16" rx="1.5" />
      <path d="M4 8h5M4 12h5M4 16h3" strokeLinecap="round" />
    </svg>
  )
}

function RadarGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" strokeOpacity="0.5" />
      <circle cx="12" cy="12" r="4.5" strokeOpacity="0.75" />
      <path d="M12 12L18.5 7.5" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
    </svg>
  )
}

function CirclesGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <circle cx="8" cy="8" r="3.2" />
      <circle cx="16" cy="16" r="3.2" />
      <path d="M8 11.2V16M16 12.8V8" strokeLinecap="round" />
    </svg>
  )
}

function SoundGlyph({ on }: { on: boolean }) {
  return on ? (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 9v6h4l5 4V5L8 9H4Z" />
      <path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />
    </svg>
  ) : (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 9v6h4l5 4V5L8 9H4Z" />
      <path d="M17 9.5l4 5M21 9.5l-4 5" />
    </svg>
  )
}

function DetectGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 12L18.5 7" />
      <path d="M12 4.5a7.5 7.5 0 1 0 7.3 5.8" strokeDasharray="1.5 3" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
    </svg>
  )
}

function SettingsGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1" strokeLinecap="round" />
    </svg>
  )
}

function ToolButton({
  label,
  title,
  onClick,
  children,
  badge = 0,
  hideBelowSm = false,
  pressed,
}: {
  label: string
  title: string
  onClick: () => void
  children: ReactNode
  badge?: number
  hideBelowSm?: boolean
  pressed?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative ${hideBelowSm ? 'hidden sm:flex' : 'flex'} size-6 items-center justify-center rounded-md border border-hairline text-ink-400 transition-all duration-200 hover:border-hairline-strong hover:bg-white/[0.05] hover:text-ink-100 active:scale-90 focus-visible:ring-2 focus-visible:ring-sky-core/40 focus-visible:outline-none`}
      aria-label={label}
      aria-pressed={pressed}
      title={title}
    >
      {children}
      {badge > 0 ? (
        <span
          className="absolute -top-1 -right-1 flex min-w-[13px] items-center justify-center rounded-full px-[3px] font-mono text-[8px] leading-none text-obsidian tabular-nums"
          style={{ height: 13, backgroundColor: 'var(--color-sky-core)', boxShadow: '0 0 6px var(--color-sky-core)' }}
        >
          {badge > 9 ? '9+' : badge}
        </span>
      ) : null}
    </button>
  )
}

export default function ReferenceStatusBar({
  focusId,

  effectiveModeId = 'general',
  onFocusChange,
  operatorLabel,
  onOperatorChange,
  voiceStatus,
  connectionLabel,
  connectionTitle,
  onToggleTheme,
  onOpenSessions,
  onOpenModes,
  onOpenSettings,
  onOpenOverlay,
  onOpenProactive,
  onOpenStyleGuide,
  soundOn,
  onToggleSound,
  pendingCount = 0,
  compactCore = false,
}: ReferenceStatusBarProps) {
  const { theme } = useTheme()
  const [focusOpen, setFocusOpen] = useState(false)
  const [operatorOpen, setOperatorOpen] = useState(false)
  const isAuto = focusId === 'auto'
  const isDark = theme.id !== 'porcelain'
  const operator = operators.find((item) => item.value === operatorLabel) ?? operators[0]
  const operatorMeta = OPERATOR_META[operator.value] ?? OPERATOR_META.owner
  // Standby/offline read as resting steel; only active voice states bloom.
  const voiceDotColor = voiceStatus === 'LISTENING'
    ? theme.success
    : voiceStatus === 'SPEAKING'
      ? theme.primary
      : theme.textGhost
  // En AUTO el pill viste el acento del lente DETECTADO (mock: mode.accent).
  const detectedLens = LENS_META[effectiveModeId as keyof typeof LENS_META] ?? LENS_META.general
  const pinnedLens = LENS_META[focusId as keyof typeof LENS_META] ?? LENS_META.general
  const pillAccent = isAuto ? detectedLens.accent : pinnedLens.accent

  useEffect(() => {
    if (!focusOpen && !operatorOpen) return
    const closeMenus = (event: MouseEvent) => {
      const target = event.target as Node
      if (!(target as HTMLElement).closest('[data-kiva-status-menu]')) {
        setFocusOpen(false)
        setOperatorOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setFocusOpen(false)
        setOperatorOpen(false)
      }
    }
    document.addEventListener('mousedown', closeMenus)
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('mousedown', closeMenus)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [focusOpen, operatorOpen])

  return (
    <header
      data-testid="kiva-hud-bar"
      className="relative z-30 flex h-8 shrink-0 items-center justify-between border-b bg-surface/70 px-4 backdrop-blur-2xl"
      style={{ borderColor: theme.borderDim }}
    >
      <div className="flex items-center gap-4 font-mono text-[11px] tracking-[0.12em]">
        <button
          type="button"
          onClick={onOpenSessions}
          className="flex size-6 items-center justify-center rounded-md text-ink-400 transition-all duration-200 hover:bg-white/[0.06] hover:text-ink-100 active:scale-90 focus-visible:ring-2 focus-visible:ring-sky-core/40 focus-visible:outline-none"
          aria-label="Open history"
          title="Sessions"
        >
          <MenuGlyph />
        </button>
        {/* Reserva el slot donde aterriza el CognitiveCore migrado */}
        {compactCore ? (
          <div className="flex items-center gap-2" style={{ paddingLeft: 34 }}>
            <span className="text-ink-100">KIVA</span>
            <span className="text-ink-600">·</span>
          </div>
        ) : null}
        <span className="hidden items-center gap-1.5 whitespace-nowrap sm:flex" style={{ color: theme.textMuted }}>
          <span className="size-1.5 rounded-full" style={{ backgroundColor: theme.success, boxShadow: `0 0 6px ${theme.success}` }} />
          <span style={{ color: theme.textGhost }}>CORE:</span>
          <span style={{ color: theme.textPrimary }}>v6 OPERATIONAL</span>
        </span>
        <span className="hidden text-ink-600 sm:inline">·</span>
        <span className="hidden items-center gap-1.5 whitespace-nowrap sm:flex" style={{ color: theme.textMuted }}>
          <span style={{ color: theme.textGhost }}>MEMORY:</span>
          <span style={{ color: theme.textPrimary }}>121 PASS / DUAL-TENANT</span>
        </span>
        <span className="hidden text-ink-600 md:inline">·</span>
        <span className="hidden items-center gap-1.5 whitespace-nowrap md:flex" style={{ color: theme.textMuted }}>
          <span className="size-1.5 rounded-full" style={{ backgroundColor: voiceDotColor, boxShadow: `0 0 6px ${voiceDotColor}` }} />
          <span style={{ color: theme.textGhost }}>VOICE:</span>
          <span style={{ color: theme.textPrimary }}>{voiceStatus}</span>
        </span>
      </div>

      <div className="flex items-center gap-2">
        <div className="relative" data-kiva-status-menu>
          <button
            type="button"
            onClick={() => { setFocusOpen((value) => !value); setOperatorOpen(false) }}
            className="flex items-center gap-1.5 rounded-md border py-0.5 pr-1.5 pl-2 font-mono text-[10px] tracking-[0.12em] transition-all duration-200 hover:bg-white/[0.05] active:scale-95 focus-visible:ring-2 focus-visible:ring-sky-core/40 focus-visible:outline-none"
            style={{ color: 'var(--color-ink-400)', borderColor: focusOpen ? 'var(--color-hairline-strong)' : 'var(--color-hairline)' }}
            aria-haspopup="menu"
            aria-expanded={focusOpen}
            aria-label="Lente de enfoque"
            title={isAuto ? `Enfoque adaptativo — KIVA detectó: ${detectedLens.name}.` : `Lente fijada — ${pinnedLens.name}.`}
          >
            <span className="hidden text-ink-600 sm:inline">FOCUS:</span>
            {isAuto ? (
              <span className="relative text-sky-core">
                <AutoGlyph />
                {/* sensing pulse — KIVA is actively self-focusing */}
                <span className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-sky-core" style={{ boxShadow: '0 0 6px var(--color-sky-core)', animation: 'halo-pulse 2.4s ease-in-out infinite' }} />
              </span>
            ) : (
              <span style={{ color: pillAccent }}><ModeGlyphMini id={focusId} /></span>
            )}
            {isAuto ? (
              <>
                <span className="hidden text-ink-100 md:inline">AUTO-DETECT</span>
                <span className="hidden text-ink-600 md:inline">·</span>
                <span style={{ color: pillAccent }}>{detectedLens.label}</span>
              </>
            ) : (
              <>
                <span className="hidden text-ink-100 sm:inline">{pinnedLens.label}</span>
                <span
                  className="rounded-sm px-1 text-[8px] tracking-[0.1em]"
                  style={{ color: pillAccent, backgroundColor: `${pillAccent}1f` }}
                  title="Lente fijada"
                >
                  FIJA
                </span>
              </>
            )}
            <Chevron open={focusOpen} />
          </button>
          {focusOpen ? (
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
                type="button"
                role="menuitemradio"
                aria-checked={isAuto}
                onClick={() => { onFocusChange('auto'); setFocusOpen(false) }}
                className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-white/[0.05]"
              >
                <span className="text-sky-core"><AutoGlyph /></span>
                <span className="min-w-0 flex-1">
                  <span className="block font-mono text-[11px] tracking-[0.06em] text-ink-100">Auto · Adaptive Brain</span>
                  <span className="block font-mono text-[9px] tracking-[0.06em] text-ink-600">KIVA decide el registro él mismo · recomendado</span>
                </span>
                {isAuto ? <span className="size-1.5 rounded-full bg-sky-core shadow-[0_0_6px_var(--color-sky-core)]" /> : null}
              </button>

              <div className="mx-2.5 my-1 flex items-center gap-2">
                <span className="font-mono text-[8px] tracking-[0.14em] text-ink-600">FORZAR LENTE · OVERRIDE</span>
                <span className="h-px flex-1 bg-hairline" />
              </div>

              {(Object.keys(LENS_META) as Array<keyof typeof LENS_META>).map((id) => {
                const lens = LENS_META[id]
                const on = !isAuto && focusId === id
                return (
                  <button
                    key={id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={on}
                    onClick={() => { onFocusChange(id); setFocusOpen(false) }}
                    className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-white/[0.05]"
                  >
                    <span style={{ color: lens.accent }}><ModeGlyphMini id={id} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-mono text-[11px] tracking-[0.06em] text-ink-100">{lens.name}</span>
                      <span className="block truncate font-mono text-[9px] tracking-[0.06em] text-ink-600">{lens.subtitle}</span>
                    </span>
                    {on ? <span className="size-1.5 rounded-full" style={{ backgroundColor: lens.accent, boxShadow: `0 0 6px ${lens.accent}` }} /> : null}
                  </button>
                )
              })}

              <div className="my-1 h-px bg-hairline" />
              <button
                type="button"
                role="menuitem"
                onClick={() => { setFocusOpen(false); window.setTimeout(() => onOpenModes(), 0) }}
                className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left font-mono text-[10px] tracking-[0.1em] text-ink-400 transition-colors hover:bg-white/[0.05] hover:text-ink-100"
              >
                <SettingsGlyph /> Custom Focus Directives…
              </button>
            </div>
          ) : null}
        </div>

        <div className="relative" data-kiva-status-menu>
          <button
            type="button"
            onClick={() => { setOperatorOpen((value) => !value); setFocusOpen(false) }}
            className="flex items-center gap-1.5 rounded-md border py-0.5 pr-1.5 pl-2 font-mono text-[10px] tracking-[0.12em] transition-all duration-200 hover:bg-white/[0.05] active:scale-95 focus-visible:ring-2 focus-visible:ring-sky-core/40 focus-visible:outline-none"
            style={{ borderColor: operatorOpen ? 'var(--color-hairline-strong)' : 'var(--color-hairline)', color: 'var(--color-ink-400)' }}
            aria-haspopup="menu"
            aria-expanded={operatorOpen}
            aria-label="Operador activo"
            title="Interlocutor detectado — preview de postura de confianza (no es login)"
          >
            <span style={{ color: operatorMeta.accent }}><OperatorGlyph operator={operatorLabel} /></span>
            <span className="text-ink-100">{operator.label}</span>
            <span className="hidden text-ink-600 sm:inline">·</span>
            <span className="hidden text-ink-400 sm:inline">t{operatorMeta.trust.toFixed(2)}</span>
            <Chevron open={operatorOpen} />
          </button>
          {operatorOpen ? (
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
              {operators.map((item) => {
                const meta = OPERATOR_META[item.value] ?? OPERATOR_META.owner
                const selected = item.value === operatorLabel
                return (
                  <button
                    key={item.value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    onClick={() => { onOperatorChange(item.value); setOperatorOpen(false) }}
                    className="w-full rounded-md px-2.5 py-2 text-left transition-colors hover:bg-white/[0.05]"
                    style={{ backgroundColor: selected ? `${meta.accent}14` : 'transparent' }}
                  >
                    <span className="flex items-center gap-2">
                      <span style={{ color: meta.accent }}><OperatorGlyph operator={item.value} /></span>
                      <span className="font-mono text-[11px] tracking-[0.06em] text-ink-100">{item.label}</span>
                      <span className="ml-auto flex items-center gap-1">
                        {meta.canConfig ? (
                          <span className="rounded-sm px-1 text-[7.5px] tracking-[0.1em] text-obsidian" style={{ backgroundColor: meta.accent }}>CONFIG</span>
                        ) : null}
                        {selected ? <span className="size-1.5 rounded-full" style={{ backgroundColor: meta.accent, boxShadow: `0 0 6px ${meta.accent}` }} /> : null}
                      </span>
                    </span>
                    <span className="mt-1 block font-mono text-[8.5px] leading-relaxed tracking-[0.04em] text-ink-400">
                      {meta.relation} · trust {meta.trust.toFixed(2)}
                    </span>
                    <span className="mt-1.5 flex flex-wrap gap-1">
                      {(Object.keys(TIER_META) as Array<keyof typeof TIER_META>).map((tier) => {
                        const granted = meta.tiers.includes(tier)
                        const tierMeta = TIER_META[tier]
                        return (
                          <span
                            key={tier}
                            className="rounded-sm border px-1 py-px text-[7.5px] tracking-[0.08em]"
                            style={
                              granted
                                ? { color: tierMeta.color, borderColor: `${tierMeta.color}55` }
                                : { color: 'var(--color-ink-600)', borderColor: 'var(--color-hairline)', textDecoration: 'line-through' }
                            }
                          >
                            {tierMeta.label}
                          </span>
                        )
                      })}
                    </span>
                  </button>
                )
              })}
            </div>
          ) : null}
        </div>

        <ToolButton label="Centro proactivo de KIVA" title="Centro proactivo de KIVA" onClick={onOpenProactive} badge={pendingCount}><RadarGlyph /></ToolButton>
        <ToolButton label="Toggle theme" title={isDark ? 'Switch to Daylight' : 'Switch to Obsidian'} onClick={onToggleTheme}><ThemeGlyph dark={isDark} /></ToolButton>
        <ToolButton
          label="Toggle sound cues"
          pressed={soundOn}
          title={soundOn ? 'Silenciar señales de audio' : 'Activar señales de audio'}
          onClick={onToggleSound}
        >
          <span style={soundOn ? { color: 'var(--color-sky-core)' } : undefined}><SoundGlyph on={soundOn} /></span>
        </ToolButton>
        <ToolButton label="Enter HUD overlay" title="HUD overlay mode" onClick={onOpenOverlay} hideBelowSm><OverlayGlyph /></ToolButton>
        <ToolButton label="Open design tokens" title="Design tokens" onClick={onOpenStyleGuide ?? (() => {})} hideBelowSm><CirclesGlyph /></ToolButton>
        <ToolButton label="Open settings" title="System configuration" onClick={onOpenSettings}><SettingsGlyph /></ToolButton>
        <span className="sr-only" title={connectionTitle}>{connectionLabel}</span>
      </div>
    </header>
  )
}
