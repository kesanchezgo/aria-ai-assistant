import { useEffect, useMemo, useState } from 'react'
import { ttlLabel, type Mode, type ModeId } from '../lib/kiva'
import { useModalChrome } from '../lib/useModalChrome'

/* ── Custom vector glyphs (no icon library) ───────────────────────── */
const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

function ModeGlyph({ id, size = 15 }: { id: ModeId; size?: number }) {
  const p = { width: size, height: size, viewBox: '0 0 24 24', ...S }
  switch (id) {
    case 'interview':
      return (<svg {...p}><rect x="4" y="7" width="16" height="12" rx="2" /><path d="M9 7V5a3 3 0 0 1 6 0v2" /></svg>)
    case 'english':
      return (<svg {...p}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.5 3.8 5.7 3.8 9S14.5 18.5 12 21C9.5 18.5 8.2 15.3 8.2 12S9.5 5.5 12 3Z" /></svg>)
    case 'meeting':
      return (<svg {...p}><path d="M7 10a3 3 0 1 0-.001-.001M17 10a3 3 0 1 0-.001-.001" /><path d="M2 20c0-2.8 2.2-5 5-5M22 20c0-2.8-2.2-5-5-5" /></svg>)
    case 'code':
      return (<svg {...p}><path d="M9 8l-4 4 4 4M15 8l4 4-4 4" /></svg>)
    case 'debug':
      return (<svg {...p}><rect x="8" y="8" width="8" height="10" rx="4" /><path d="M12 4v4M5 10l3 1M19 10l-3 1M5 18l3-1M19 18l-3-1" /></svg>)
    case 'writing':
      return (<svg {...p}><path d="M4 20h16M6 16l9-9a2 2 0 0 0-3-3l-9 9v3h3Z" /></svg>)
    default:
      return (<svg {...p}><circle cx="12" cy="12" r="8" /><path d="M12 8v4l2.5 2.5" /></svg>)
  }
}

function CloseIcon() {
  return (<svg width="14" height="14" viewBox="0 0 24 24" {...S}><path d="M6 6l12 12M18 6 6 18" /></svg>)
}
function ModesIcon({ size = 14 }: { size?: number }) {
  return (<svg width={size} height={size} viewBox="0 0 24 24" {...S}><circle cx="6" cy="7" r="2.4" /><circle cx="18" cy="17" r="2.4" /><path d="M8.4 7H20M4 17h11.6" /></svg>)
}
function BoltIcon() {
  return (<svg width="13" height="13" viewBox="0 0 24 24" {...S}><path d="M13 3 5 13h6l-1 8 8-10h-6l1-8Z" /></svg>)
}
function ClockIcon() {
  return (<svg width="12" height="12" viewBox="0 0 24 24" {...S}><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3 2" /></svg>)
}
function AutoGlyph({ size = 15 }: { size?: number }) {
  return (<svg width={size} height={size} viewBox="0 0 24 24" {...S}><path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3Z" /><path d="M18 15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2Z" /></svg>)
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block font-mono text-[10px] tracking-[0.16em] text-ink-600 uppercase">{label}</span>
      {children}
    </label>
  )
}

const inputCls =
  'w-full rounded-lg border border-hairline bg-surface-deep/60 px-3 py-2 text-[13px] text-ink-100 placeholder:text-ink-600 transition-colors duration-200 focus:border-sky-core/40 focus:outline-none'

type Props = {
  open: boolean
  onClose: () => void
  activeModeId: ModeId
  isAuto: boolean
  onActivateAuto: () => void
  onActivateMode: (id: ModeId) => void
  /** lifted lens state — edits persist across open/close (owned by App) */
  modes: Mode[]
  onPatchMode: (id: ModeId, patch: Partial<Mode>) => void
}

/**
 * Focus-lens manager. KIVA is ONE identity (configured once in Settings ›
 * Identity); a lens only sharpens the register — language, L1 TTL and a short
 * focus directive. There is deliberately NO personality/traits editor here: a
 * second personalization layer would fragment the twin (architecture spec's
 * golden rule — "Kiva nunca deja de ser Kiva").
 */
export function ModeManager({ open, onClose, activeModeId, isAuto, onActivateAuto, onActivateMode, modes, onPatchMode }: Props) {
  const [selMode, setSelMode] = useState<ModeId>(activeModeId)

  const panelRef = useModalChrome<HTMLDivElement>(open, onClose)

  useEffect(() => {
    if (open) setSelMode(activeModeId)
  }, [open, activeModeId])

  const mode = useMemo(() => modes.find((m) => m.id === selMode) ?? modes[0], [modes, selMode])

  const patchMode = (patch: Partial<Mode>) => onPatchMode(mode.id, patch)

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ animation: 'scrim-in 220ms ease' }}
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-obsidian/70 backdrop-blur-md" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Gestor de lentes de enfoque"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[90vh] w-full max-w-[900px] flex-col overflow-hidden rounded-2xl border border-hairline-strong bg-surface/90 shadow-e4 backdrop-blur-2xl outline-none"
        style={{ animation: 'settle-in 320ms cubic-bezier(0.22,1,0.36,1)' }}
      >
        {/* header */}
        <div className="flex items-center justify-between border-b border-hairline px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="flex size-8 items-center justify-center rounded-lg border border-hairline text-sky-core">
              <ModesIcon size={16} />
            </span>
            <div>
              <div className="font-mono text-[12px] tracking-[0.14em] text-ink-100">LENTES DE ENFOQUE</div>
              <div className="mt-0.5 font-mono text-[10px] tracking-[0.1em] text-ink-600">
                Por defecto KIVA gestiona su propio foco · fijar un lente es la excepción, no la norma
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            className="flex size-7 items-center justify-center rounded-md text-ink-600 transition-all duration-200 hover:bg-white/[0.06] hover:text-ink-100 active:scale-90"
            aria-label="Close"
          >
            <CloseIcon />
          </button>
        </div>

        {/* body — master/detail */}
        <div className="grid min-h-0 flex-1 grid-cols-[264px_1fr]">
          {/* lens list */}
          <div className="min-h-0 overflow-y-auto border-r border-hairline p-2">
            {/* Adaptive default — the JARVIS-like continuous register */}
            <button
              onClick={onActivateAuto}
              className="group relative mb-1 flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-all duration-200 hover:bg-white/[0.04]"
              style={{ backgroundColor: isAuto ? 'rgba(56,189,248,0.10)' : 'transparent' }}
            >
              <span className="absolute top-2.5 bottom-2.5 left-0 w-[2px] rounded-full" style={{ backgroundColor: isAuto ? 'var(--color-sky-core)' : 'transparent', boxShadow: isAuto ? '0 0 8px var(--color-sky-core)' : 'none' }} />
              <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border border-hairline text-sky-core">
                <AutoGlyph />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[12px] text-ink-100">Adaptativo · KIVA decide</span>
                  {isAuto && (
                    <span className="rounded-full px-1.5 py-px font-mono text-[8px] tracking-[0.12em] text-sky-core" style={{ backgroundColor: 'rgba(56,189,248,0.12)' }}>● ACTIVO</span>
                  )}
                </span>
                <span className="mt-0.5 block truncate font-mono text-[10px] tracking-[0.04em] text-ink-600">Razona libre · cualquier tema, no solo los lentes · recomendado</span>
              </span>
            </button>

            {/* Manual overrides — rarely needed; KIVA already self-focuses in Auto */}
            <div className="mx-2 mt-2 mb-1 flex items-center gap-2">
              <span className="font-mono text-[9px] tracking-[0.16em] text-ink-600">FORZAR LENTE · OVERRIDE</span>
              <span className="h-px flex-1 bg-hairline" />
            </div>

            {modes.map((m, i) => {
              const on = m.id === selMode
              const isActive = !isAuto && m.id === activeModeId
              return (
                <button
                  key={m.id}
                  onClick={() => setSelMode(m.id)}
                  className="group relative mb-1 flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-all duration-200 hover:bg-white/[0.04]"
                  style={{
                    backgroundColor: on ? 'rgba(255,255,255,0.05)' : 'transparent',
                    animation: `rise-in 360ms cubic-bezier(0.22,1,0.36,1) ${i * 40}ms both`,
                  }}
                >
                  <span
                    className="absolute top-2.5 bottom-2.5 left-0 w-[2px] rounded-full transition-all duration-300"
                    style={{ backgroundColor: on ? m.accent : 'transparent', boxShadow: on ? `0 0 8px ${m.accent}` : 'none' }}
                  />
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border border-hairline" style={{ color: m.accent }}>
                    <ModeGlyph id={m.id} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[12px] text-ink-100">{m.label}</span>
                      {isActive && (
                        <span className="rounded-full px-1.5 py-px font-mono text-[8px] tracking-[0.12em]" style={{ color: m.accent, backgroundColor: `${m.accent}1f` }}>
                          ● ACTIVO
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-[10px] tracking-[0.04em] text-ink-600">{m.subtitle}</span>
                    <span className="mt-1 flex items-center gap-2 font-mono text-[9px] tracking-[0.1em] text-ink-600">
                      <span className="rounded border border-hairline px-1 py-px text-ink-400">{m.lang}</span>
                      <span className="flex items-center gap-1"><ClockIcon />{ttlLabel(m.ttlSeconds)}</span>
                    </span>
                  </span>
                </button>
              )
            })}
          </div>

          {/* lens editor */}
          <div className="min-h-0 overflow-y-auto p-6">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="flex size-10 items-center justify-center rounded-xl border border-hairline" style={{ color: mode.accent }}>
                  <ModeGlyph id={mode.id} size={20} />
                </span>
                <div>
                  <div className="text-[15px] text-ink-100">{mode.name}</div>
                  <div className="font-mono text-[10px] tracking-[0.1em] text-ink-600">
                    lente de enfoque · <span className="text-ink-400">registro «{mode.label}»</span>
                  </div>
                </div>
              </div>
              {(() => {
                const pinned = !isAuto && mode.id === activeModeId
                return (
                  <button
                    onClick={() => onActivateMode(mode.id)}
                    disabled={pinned}
                    className="flex items-center gap-1.5 rounded-lg px-3 py-2 font-mono text-[10px] tracking-[0.14em] transition-all duration-200 active:scale-95 disabled:opacity-40"
                    style={{
                      color: pinned ? 'var(--color-ink-400)' : 'var(--color-obsidian)',
                      backgroundColor: pinned ? 'transparent' : mode.accent,
                      border: pinned ? '1px solid var(--color-hairline)' : 'none',
                    }}
                  >
                    <BoltIcon />
                    {pinned ? 'LENTE FIJA' : 'FIJAR LENTE'}
                  </button>
                )
              })()}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Field label="Nombre de la lente">
                <input className={inputCls} value={mode.label} onChange={(e) => patchMode({ label: e.target.value })} />
              </Field>
              <Field label="Idioma">
                <div className="flex items-center gap-0.5 rounded-lg border border-hairline p-1">
                  {(['ES', 'EN'] as const).map((l) => {
                    const on = mode.lang === l
                    return (
                      <button
                        key={l}
                        onClick={() => patchMode({ lang: l })}
                        className="flex-1 rounded-md px-2 py-1.5 font-mono text-[11px] tracking-[0.12em] transition-all duration-200 active:scale-95"
                        style={{ color: on ? 'var(--color-obsidian)' : 'var(--color-ink-400)', backgroundColor: on ? mode.accent : 'transparent' }}
                      >
                        {l}
                      </button>
                    )
                  })}
                </div>
              </Field>
            </div>

            <div className="mt-3">
              <Field label="Descripción">
                <input className={inputCls} value={mode.subtitle} onChange={(e) => patchMode({ subtitle: e.target.value })} />
              </Field>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3">
              <Field label="Color de acento">
                <div className="flex items-center gap-2 pt-1">
                  {['#38bdf8', '#10b981', '#f59e0b', '#f87171', '#adadb6'].map((c) => (
                    <button
                      key={c}
                      onClick={() => patchMode({ accent: c })}
                      className="size-6 rounded-full transition-all duration-200 active:scale-90"
                      style={{ backgroundColor: c, outline: mode.accent === c ? `2px solid ${c}` : 'none', outlineOffset: 2 }}
                      aria-label={c}
                    />
                  ))}
                </div>
              </Field>
              <Field label="TTL contexto (L1)">
                <div className="flex items-center gap-2 rounded-lg border border-hairline bg-surface-deep/60 px-3 py-2 font-mono text-[12px] text-ink-100">
                  <span className="text-ink-600"><ClockIcon /></span>
                  {ttlLabel(mode.ttlSeconds)}
                  <span className="text-ink-600">· {mode.ttlSeconds.toLocaleString()} s</span>
                </div>
              </Field>
            </div>

            <div className="my-5 h-px bg-hairline" />

            <Field label="Directiva de enfoque · FOCUS DIRECTIVE">
              <textarea
                rows={4}
                className={`${inputCls} resize-none font-mono text-[12px] leading-relaxed`}
                value={mode.brief}
                onChange={(e) => patchMode({ brief: e.target.value })}
              />
            </Field>
            <p className="mt-2 font-mono text-[10px] leading-relaxed tracking-[0.04em] text-ink-600">
              Regla dorada: una directiva breve que <span className="text-ink-400">enfoca</span> a KIVA
              («audítame el código con máxima severidad», «simula una entrevista Senior Backend») y que él
              ejecuta <span className="text-ink-400">desde su ADN</span> —incisivo, técnico, con tu cadencia—,
              nunca como un tutor genérico. No sobrescribe el system prompt: la personalidad es una sola y vive
              en <span className="text-ink-400">Settings › Identity</span> (IDENTITY.md inmutable).
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
