import { useEffect, useMemo, useState } from 'react'
import { useModalChrome } from '../../lib/useModalChrome'
import { motion } from 'motion/react'
import {
  Briefcase,
  ChevronDown,
  Check,
  Code2,
  Copy,
  Database,
  Eye,
  Globe,
  Layers,
  MessageSquare,
  Mic,
  Monitor,
  Network,
  Play,
  Plus,
  Radio,
  RadioTower,
  Save,
  Settings,
  Sparkles,
  Terminal,
  Trash2,
  Volume2,
  type LucideIcon,
} from 'lucide-react'
import { HUD_EASE } from '../motionTokens'
import { useTheme } from '../ThemeContext'

type ManagerTab = 'modes' | 'presets'
type TraitLevel = 'more' | 'default' | 'less'
type ModeIconKey =
  | 'briefcase'
  | 'globe'
  | 'message'
  | 'network'
  | 'terminal'
  | 'code'
  | 'mic'
  | 'monitor'
  | 'radio'
  | 'database'
  | 'sparkles'
  | 'settings'
  | 'play'
  | 'volume'
type ModeAccent = 'primary' | 'secondary' | 'success' | 'warning' | 'danger'

type PresetTraits = {
  warm: TraitLevel
  enthusiastic: TraitLevel
  scannable: TraitLevel
  emoji: TraitLevel
}

type PresetProfile = {
  userName: string
  roleUser: string
  aboutUser: string
  aboutModel: string
  personalityType: string
  traits: PresetTraits
}

type ModeItem = {
  id: string
  label: string
  subtitle: string
  lang: 'ES' | 'EN'
  badge?: string
  disabled?: boolean
  promptOverride?: string
  iconKey: ModeIconKey
  accent: ModeAccent
  linkedPreset?: string
}

interface ModeSavePayload {
  label: string
  subtitle: string
  lang: 'ES' | 'EN'
  badge?: string
  disabled: boolean
  promptOverride: string
  iconKey: ModeIconKey
  accent: ModeAccent
  linkedPreset?: string
}

interface ModePresetManagerModalProps {
  open: boolean
  initialTab: ManagerTab
  modes: ModeItem[]
  presetIds: string[]
  presetInstructions: Record<string, string>
  presetProfiles: Record<string, PresetProfile>
  activePresetId: string
  activeModeId: string
  isAuto: boolean
  onActivateAuto: () => void
  onActivateMode: (modeId: string) => void
  onSelectPreset: (presetId: string) => void
  onClose: () => void
  onSaveMode: (modeId: string, payload: ModeSavePayload) => void
  onSavePreset: (presetId: string, instructions: string) => void
  onSavePresetProfile: (presetId: string, profile: PresetProfile) => void
  onCreatePreset: (presetId: string, profile: PresetProfile) => void
  onDeletePreset: (presetId: string) => void
}

const ICONS: Array<{ key: ModeIconKey; icon: LucideIcon }> = [
  { key: 'briefcase', icon: Briefcase },
  { key: 'globe', icon: Globe },
  { key: 'message', icon: MessageSquare },
  { key: 'network', icon: Network },
  { key: 'terminal', icon: Terminal },
  { key: 'code', icon: Code2 },
  { key: 'mic', icon: Mic },
  { key: 'monitor', icon: Monitor },
  { key: 'radio', icon: RadioTower },
  { key: 'database', icon: Database },
  { key: 'sparkles', icon: Sparkles },
  { key: 'settings', icon: Settings },
  { key: 'play', icon: Play },
  { key: 'volume', icon: Volume2 },
]

function ReferenceModeGlyph({ id, size = 12 }: { id: string; size?: number }) {
  const props = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  switch (id) {
    case 'interview': return <svg {...props}><rect x="4" y="7" width="16" height="12" rx="2" /><path d="M9 7V5a3 3 0 0 1 6 0v2" /></svg>
    case 'english': return <svg {...props}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.5 3.8 5.7 3.8 9S14.5 18.5 12 21C9.5 18.5 8.2 15.3 8.2 12S9.5 5.5 12 3Z" /></svg>
    case 'meeting': return <svg {...props}><circle cx="7" cy="10" r="3" /><circle cx="17" cy="10" r="3" /><path d="M2 20c0-2.8 2.2-5 5-5M22 20c0-2.8-2.2-5-5-5" /></svg>
    case 'code': return <svg {...props}><path d="M9 8l-4 4 4 4M15 8l4 4-4 4" /></svg>
    case 'debug': return <svg {...props}><rect x="8" y="8" width="8" height="10" rx="4" /><path d="M12 4v4M5 10l3 1M19 10l-3 1M5 18l3-1M19 18l-3-1" /></svg>
    case 'writing': return <svg {...props}><path d="M4 20h16M6 16l9-9a2 2 0 0 0-3-3l-9 9v3h3Z" /></svg>
    default: return <svg {...props}><circle cx="12" cy="12" r="8" /><path d="M12 8v4l2.5 2.5" /></svg>
  }
}

function AdaptiveGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3Z" />
      <path d="M18 15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2Z" />
    </svg>
  )
}

function ModesIcon({ size = 16 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="6" cy="7" r="2.4" /><circle cx="18" cy="17" r="2.4" /><path d="M8.4 7H20M4 17h11.6" /></svg>
}

function CloseIcon() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
}

function BoltIcon() {
  return <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M13 3 5 13h6l-1 8 8-10h-6l1-8Z" /></svg>
}

function ClockIcon() {
  return <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3 2" /></svg>
}

const REFERENCE_LENS_COPY: Record<string, { label: string; subtitle: string; ttl: string; seconds: string; brief: string; color: string }> = {
  interview: {
    label: 'Entrevista',
    subtitle: 'Respuestas técnicas en tiempo real',
    ttl: '30 d',
    seconds: '2,592,000 s',
    brief: '1–3 frases naturales y accionables; sugiere un follow-up si no hay pregunta explícita.',
    color: '#38bdf8',
  },
  english: {
    label: 'Inglés',
    subtitle: 'Fluidez y coaching gramatical',
    ttl: '14 d',
    seconds: '1,209,600 s',
    brief: 'Responde en inglés B1 simple, 1–3 frases, y añade una línea «Fix:» con la corrección.',
    color: '#10b981',
  },
  meeting: {
    label: 'Reunión',
    subtitle: 'Resumen y action items',
    ttl: '14 d',
    seconds: '1,209,600 s',
    brief: 'Extrae Decisiones · Riesgos · Action items (responsable + fecha).',
    color: '#f59e0b',
  },
  code: {
    label: 'Code Review',
    subtitle: 'Bugs, riesgos y mejoras',
    ttl: '4 d',
    seconds: '345,600 s',
    brief: 'Revisión de código: bugs → riesgos → mejoras. Inglés salvo que el usuario escriba en español.',
    color: '#38bdf8',
  },
  debug: {
    label: 'Debug',
    subtitle: 'Causa raíz y fix mínimo',
    ttl: '4 d',
    seconds: '345,600 s',
    brief: 'Causa raíz, evidencia, fix mínimo y cómo verificarlo.',
    color: '#f87171',
  },
  writing: {
    label: 'Escritura',
    subtitle: 'Mejora textos sin perder tu voz',
    ttl: '30 d',
    seconds: '2,592,000 s',
    brief: 'Mejora el texto conservando la voz del autor, luego lista los cambios.',
    color: '#10b981',
  },
  general: {
    label: 'Libre',
    subtitle: 'Sin encuadre — razona pleno desde su ADN',
    ttl: '2 d',
    seconds: '172,800 s',
    brief: 'Sin plantilla: piensa libre y humano desde IDENTITY.md y la memoria total (L2). Cualquier tema —el cosmos, la vida, una duda suelta—, no solo los lentes técnicos; adapta idioma, profundidad y tono a la conversación.',
    color: '#adadb6',
  },
}

const DEFAULT_MODE_LABELS: Record<string, string> = {
  interview: 'Interview Assistant',
  english: 'English Practice',
  meeting: 'Meeting Notes',
  code: 'Code Review',
  debug: 'Debug Hunter',
  writing: 'Writing Assistant',
  general: 'General Assistant',
}

const DEFAULT_MODE_SUBTITLES: Record<string, string> = {
  interview: 'Respuestas tecnicas en real-time',
  english: 'Fluency y grammar coaching',
  meeting: 'Resumen y action items',
  code: 'Bugs, riesgos y mejoras',
  debug: 'Causa raiz y fix minimo',
  writing: 'Mejora textos sin perder tu voz',
  general: 'Respuestas claras y directas',
}

const referenceLens = (mode: ModeItem) => REFERENCE_LENS_COPY[mode.id] ?? REFERENCE_LENS_COPY.general

const referenceForm = (mode: ModeItem, form: ModeSavePayload, isAuto: boolean): ModeSavePayload => {
  const copy = referenceLens(mode)
  const untouchedLabel = !form.label || form.label === mode.label || (isAuto && mode.id === 'general' && form.label === 'General Assistant')
  const untouchedSubtitle = !form.subtitle || form.subtitle === mode.subtitle || (isAuto && mode.id === 'general' && form.subtitle === 'Respuestas claras y directas')

  return {
    ...form,
    label: untouchedLabel ? copy.label : form.label,
    subtitle: untouchedSubtitle ? copy.subtitle : form.subtitle,
    promptOverride: form.promptOverride || copy.brief,
  }
}

interface ReferenceLensViewProps {
  modes: ModeItem[]
  activeModeId: string
  isAuto: boolean
  selectedModeId: string
  isCreatingMode: boolean
  modeForm: ModeSavePayload
  saveState: 'idle' | 'ok'
  linkedPresetMenuOpen: boolean
  linkedPresetLabel: string
  presetIds: string[]
  onActivateAuto: () => void
  onActivateMode: (modeId: string) => void
  onSelectMode: (mode: ModeItem) => void
  onStartCreateMode: () => void
  onUpdateModeForm: (patch: Partial<ModeSavePayload>) => void
  onSaveMode: (form: ModeSavePayload) => void
  onToggleLinkedPreset: () => void
  onSelectLinkedPreset: (value: string) => void
}

function ReferenceLensView({
  modes,
  activeModeId,
  isAuto,
  selectedModeId,
  isCreatingMode,
  modeForm,
  saveState,
  linkedPresetMenuOpen,
  linkedPresetLabel,
  presetIds,
  onActivateAuto,
  onActivateMode,
  onSelectMode,
  onStartCreateMode,
  onUpdateModeForm,
  onSaveMode,
  onToggleLinkedPreset,
  onSelectLinkedPreset,
}: ReferenceLensViewProps) {
  const [showAdvanced, setShowAdvanced] = useState(false)
  const selectedMode = modes.find((item) => item.id === selectedModeId) ?? modes[0]
  if (!selectedMode) return null

  const copy = referenceLens(selectedMode)
  const displayForm = referenceForm(selectedMode, modeForm, isAuto && !isCreatingMode)
  const selectedColor = copy.color
  const isSelectedAuto = isAuto && !isCreatingMode
  const isPinned = !isSelectedAuto && selectedMode.id === activeModeId

  const update = (patch: Partial<ModeSavePayload>) => onUpdateModeForm(patch)
  const commit = () => onSaveMode(displayForm)

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
      <aside className="flex max-h-[40dvh] w-full shrink-0 flex-col overflow-y-auto border-b border-hairline p-2 md:max-h-none md:w-[264px] md:border-b-0 md:border-r">
        <button
          type="button"
          onClick={onActivateAuto}
          className="group relative mb-1 flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-all duration-200 hover:bg-white/[0.04]"
          style={{ backgroundColor: isSelectedAuto ? 'rgba(56,189,248,0.10)' : 'transparent' }}
        >
          <span className="absolute top-2.5 bottom-2.5 left-0 w-[2px] rounded-full" style={{ backgroundColor: isSelectedAuto ? 'var(--color-sky-core)' : 'transparent', boxShadow: isSelectedAuto ? '0 0 8px var(--color-sky-core)' : 'none' }} />
          <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border border-hairline text-sky-core"><AdaptiveGlyph /></span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span className="truncate text-[12px] text-ink-100">Adaptativo · KIVA decide</span>
              {isSelectedAuto ? <span className="rounded-full px-1.5 py-px font-mono text-[8px] tracking-[0.12em] text-sky-core" style={{ backgroundColor: 'rgba(56,189,248,0.12)' }}>● ACTIVO</span> : null}
            </span>
            <span className="mt-0.5 block truncate font-mono text-[10px] tracking-[0.04em] text-ink-600">Razona libre · cualquier tema, no solo los lentes · recomendado</span>
          </span>
        </button>

        <div className="mx-2 mt-2 mb-1 flex items-center gap-2">
          <span className="font-mono text-[9px] tracking-[0.16em] text-ink-600">FORZAR LENTE · OVERRIDE</span>
          <span className="h-px flex-1 bg-hairline" />
        </div>

        {modes.map((mode, index) => {
          const modeCopy = referenceLens(mode)
          const displayLabel = mode.label === modeCopy.label || mode.label === DEFAULT_MODE_LABELS[mode.id] || !mode.label ? modeCopy.label : mode.label
          const displaySubtitle = mode.subtitle === modeCopy.subtitle || mode.subtitle === DEFAULT_MODE_SUBTITLES[mode.id] || !mode.subtitle ? modeCopy.subtitle : mode.subtitle
          const selected = !isSelectedAuto && mode.id === selectedMode.id
          const active = !isAuto && mode.id === activeModeId
          return (
            <button
              key={mode.id}
              type="button"
              onClick={() => onSelectMode(mode)}
              className="group relative mb-1 flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-all duration-200 hover:bg-white/[0.04]"
              style={{
                backgroundColor: selected ? 'rgba(255,255,255,0.05)' : 'transparent',
                animation: `rise-in 360ms cubic-bezier(0.22,1,0.36,1) ${index * 40}ms both`,
                opacity: mode.disabled ? 0.55 : 1,
              }}
            >
              <span className="absolute top-2.5 bottom-2.5 left-0 w-[2px] rounded-full transition-all duration-300" style={{ backgroundColor: selected ? modeCopy.color : 'transparent', boxShadow: selected ? `0 0 8px ${modeCopy.color}` : 'none' }} />
              <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border border-hairline" style={{ color: modeCopy.color }}><ReferenceModeGlyph id={mode.id} size={15} /></span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[12px] text-ink-100">{displayLabel}</span>
                  {active ? <span className="rounded-full px-1.5 py-px font-mono text-[8px] tracking-[0.12em]" style={{ color: modeCopy.color, backgroundColor: `color-mix(in srgb, ${modeCopy.color} 12%, transparent)` }}>● ACTIVO</span> : null}
                </span>
                <span className="mt-0.5 block truncate font-mono text-[10px] tracking-[0.04em] text-ink-600">{displaySubtitle}</span>
                <span className="mt-1 flex items-center gap-2 font-mono text-[9px] tracking-[0.1em] text-ink-600">
                  <span className="rounded border border-hairline px-1 py-px text-ink-400">{mode.lang}</span>
                  <span className="flex items-center gap-1"><ClockIcon />{modeCopy.ttl}</span>
                </span>
              </span>
            </button>
          )
        })}

        <button type="button" onClick={onStartCreateMode} className="mt-3 flex items-center justify-center gap-1.5 rounded-lg border border-dashed px-2.5 py-2 text-[10px] text-ink-600 hover:text-ink-100">
          <Plus size={11} /> Nuevo modo
        </button>
      </aside>

      <section className="min-h-0 flex-1 overflow-y-auto p-6">
        <div className="mb-5 flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl border border-hairline" style={{ color: selectedColor }}><ReferenceModeGlyph id={isSelectedAuto ? 'general' : selectedMode.id} size={20} /></span>
            <div>
              <div className="text-[15px] text-ink-100">{isSelectedAuto ? 'Razonamiento libre' : (selectedMode.label === copy.label ? 'Razonamiento libre' : selectedMode.label)}</div>
              <div className="font-mono text-[10px] tracking-[0.1em] text-ink-600">lente de enfoque · <span className="text-ink-400">registro «{displayForm.label}»</span></div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => { commit(); if (!isPinned) onActivateMode(selectedMode.id) }}
            disabled={isPinned}
            className="flex items-center gap-1.5 rounded-lg px-3 py-2 font-mono text-[10px] tracking-[0.14em] transition-all duration-200 active:scale-95 disabled:opacity-40"
            style={{ color: isPinned ? 'var(--color-ink-400)' : 'var(--color-obsidian)', backgroundColor: isPinned ? 'transparent' : selectedColor, border: isPinned ? '1px solid var(--color-hairline)' : 'none' }}
          >
            <BoltIcon /> {isPinned ? 'LENTE FIJA' : 'FIJAR LENTE'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1.5 block font-mono text-[10px] tracking-[0.16em] text-ink-600 uppercase">Nombre de la lente</span>
            <input value={displayForm.label} onChange={(event) => update({ label: event.target.value })} onBlur={commit} className="w-full rounded-lg border border-hairline bg-surface-deep/60 px-3 py-2 text-[13px] text-ink-100 focus:border-sky-core/40 focus:outline-none" />
          </label>
          <label className="block">
            <span className="mb-1.5 block font-mono text-[10px] tracking-[0.16em] text-ink-600 uppercase">Idioma</span>
            <div className="flex items-center gap-0.5 rounded-lg border border-hairline p-1">
              {(['ES', 'EN'] as const).map((lang) => <button key={lang} type="button" onClick={() => { update({ lang }); onSaveMode({ ...displayForm, lang }) }} className="flex-1 rounded-md px-2 py-1.5 font-mono text-[11px] tracking-[0.12em]" style={{ color: displayForm.lang === lang ? 'var(--color-obsidian)' : 'var(--color-ink-400)', backgroundColor: displayForm.lang === lang ? selectedColor : 'transparent' }}>{lang}</button>)}
            </div>
          </label>
        </div>

        <div className="mt-3">
          <label className="block">
            <span className="mb-1.5 block font-mono text-[10px] tracking-[0.16em] text-ink-600 uppercase">Descripción</span>
            <input value={displayForm.subtitle} onChange={(event) => update({ subtitle: event.target.value })} onBlur={commit} className="w-full rounded-lg border border-hairline bg-surface-deep/60 px-3 py-2 text-[13px] text-ink-100 focus:border-sky-core/40 focus:outline-none" />
          </label>
        </div>

        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1.5 block font-mono text-[10px] tracking-[0.16em] text-ink-600 uppercase">Color de acento</span>
            <div className="flex items-center gap-2 pt-1">
              {[{ value: 'primary' as const, color: '#38bdf8' }, { value: 'success' as const, color: '#10b981' }, { value: 'warning' as const, color: '#f59e0b' }, { value: 'danger' as const, color: '#f87171' }, { value: 'secondary' as const, color: '#adadb6' }].map(({ value, color }) => { const selected = selectedMode.id === 'general' && displayForm.accent === 'primary' ? value === 'secondary' : value === displayForm.accent; return <button key={value} type="button" aria-label={color} onClick={() => { update({ accent: value }); onSaveMode({ ...displayForm, accent: value }) }} className="size-6 rounded-full transition-all duration-200 active:scale-90" style={{ backgroundColor: color, outline: selected ? `2px solid ${color}` : 'none', outlineOffset: 2 }} /> })}
            </div>
          </label>
          <div>
            <span className="mb-1.5 block font-mono text-[10px] tracking-[0.16em] text-ink-600 uppercase">TTL contexto (L1)</span>
            <div className="flex items-center gap-2 rounded-lg border border-hairline bg-surface-deep/60 px-3 py-2 font-mono text-[12px] text-ink-100"><span className="text-ink-600"><ClockIcon /></span>{copy.ttl}<span className="text-ink-600">· {copy.seconds}</span></div>
          </div>
        </div>

        <div className="my-5 h-px bg-hairline" />
        <label className="block">
          <span className="mb-1.5 block font-mono text-[10px] tracking-[0.16em] text-ink-600 uppercase">Directiva de enfoque · FOCUS DIRECTIVE</span>
          <textarea rows={4} value={displayForm.promptOverride} onChange={(event) => update({ promptOverride: event.target.value })} onBlur={commit} className="w-full resize-none rounded-lg border border-hairline bg-surface-deep/60 px-3 py-2 font-mono text-[12px] leading-relaxed text-ink-100 focus:border-sky-core/40 focus:outline-none" />
        </label>
        <p className="mt-2 font-mono text-[10px] leading-relaxed tracking-[0.04em] text-ink-600">Regla dorada: una directiva breve que <span className="text-ink-400">enfoca</span> a KIVA («audítame el código con máxima severidad», «simula una entrevista Senior Backend») y que él ejecuta <span className="text-ink-400">desde su ADN</span> —incisivo, técnico, con tu cadencia—, nunca como un tutor genérico. No sobrescribe el system prompt: la personalidad es una sola y vive en <span className="text-ink-400">Settings › Identity</span> (IDENTITY.md inmutable).</p>

        {/* Existing production-only fields remain hidden until explicitly requested so the reference surface stays visually faithful. */}
        {showAdvanced ? (
          <div className="mt-4 border-t border-hairline pt-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="font-mono text-[9px] tracking-[0.16em] text-ink-600">AJUSTES AVANZADOS DE LA LENTE</span>
              <button type="button" onClick={() => setShowAdvanced(false)} className="font-mono text-[9px] text-ink-600 hover:text-ink-100">OCULTAR</button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block"><span className="mb-1 block font-mono text-[9px] tracking-[0.14em] text-ink-600 uppercase">Etiqueta</span><input value={displayForm.badge ?? ''} onChange={(event) => update({ badge: event.target.value })} onBlur={commit} className="w-full rounded-lg border border-hairline bg-surface-deep/60 px-3 py-2 text-[12px] text-ink-100 focus:outline-none" /></label>
              <label className="block"><span className="mb-1 block font-mono text-[9px] tracking-[0.14em] text-ink-600 uppercase">Preset vinculado</span><div className="relative" data-linked-preset-dropdown><button type="button" onClick={onToggleLinkedPreset} className="flex w-full items-center justify-between rounded-lg border border-hairline bg-surface-deep/60 px-3 py-2 text-left text-[12px] text-ink-100"><span className="truncate">{linkedPresetLabel}</span><ChevronDown size={11} /></button>{linkedPresetMenuOpen ? <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-20 overflow-hidden rounded-lg border border-hairline bg-surface-deep shadow-e3">{[{ value: '', label: 'Sin personalizacion' }, ...presetIds.map((id) => ({ value: id, label: id }))].map((option) => <button key={option.label} type="button" onClick={() => onSelectLinkedPreset(option.value)} className="flex h-8 w-full items-center px-3 text-left text-[12px] text-ink-300 hover:bg-white/[0.05]">{option.label}</button>)}</div> : null}</div></label>
            </div>
            <button type="button" onClick={commit} className="mt-3 rounded-lg border border-hairline px-3 py-2 font-mono text-[10px] tracking-[0.12em] text-ink-400 hover:text-ink-100">{saveState === 'ok' ? 'GUARDADO' : 'GUARDAR CAMBIOS'}</button>
          </div>
        ) : (
          <button type="button" onClick={() => setShowAdvanced(true)} className="mt-4 self-start font-mono text-[9px] tracking-[0.16em] text-ink-600 hover:text-ink-100">
            AJUSTES AVANZADOS
          </button>
        )}
      </section>
    </div>
  )
}

const ACCENT_OPTIONS: ModeAccent[] = [
  'primary',
  'secondary',
  'success',
  'warning',
  'danger',
]

const DEFAULT_MODE_FORM: ModeSavePayload = {
  label: '',
  subtitle: '',
  lang: 'ES',
  badge: '',
  disabled: false,
  promptOverride: '',
  iconKey: 'briefcase',
  accent: 'primary',
  linkedPreset: '',
}

const DEFAULT_PRESET_PROFILE: PresetProfile = {
  userName: 'Kiva',
  roleUser: '',
  aboutUser: '',
  aboutModel: '',
  personalityType: '',
  traits: {
    warm: 'default',
    enthusiastic: 'default',
    scannable: 'default',
    emoji: 'default',
  },
}

const mapModeToForm = (mode?: ModeItem): ModeSavePayload => ({
  label: mode?.label || '',
  subtitle: mode?.subtitle || '',
  lang: mode?.lang || 'ES',
  badge: mode?.badge || '',
  disabled: Boolean(mode?.disabled),
  promptOverride: mode?.promptOverride || '',
  iconKey: mode?.iconKey || 'briefcase',
  accent: mode?.accent || 'primary',
  linkedPreset: mode?.linkedPreset || '',
})

const normalizePresetProfile = (
  presetId: string,
  presetInstructions: Record<string, string>,
  presetProfiles: Record<string, PresetProfile>,
): PresetProfile => {
  const incoming = presetProfiles[presetId]
  if (!incoming) {
    return {
      ...DEFAULT_PRESET_PROFILE,
      aboutModel: presetInstructions[presetId] || '',
    }
  }

  return {
    userName: incoming.userName || DEFAULT_PRESET_PROFILE.userName,
    roleUser: incoming.roleUser || '',
    aboutUser: incoming.aboutUser || '',
    aboutModel: incoming.aboutModel || presetInstructions[presetId] || '',
    personalityType: incoming.personalityType || '',
    traits: {
      warm: incoming.traits?.warm || 'default',
      enthusiastic: incoming.traits?.enthusiastic || 'default',
      scannable: incoming.traits?.scannable || 'default',
      emoji: incoming.traits?.emoji || 'default',
    },
  }
}

const accentColor = (accent: ModeAccent, theme: ReturnType<typeof useTheme>['theme']) => {
  if (accent === 'secondary') {
    return theme.secondary
  }

  if (accent === 'success') {
    return theme.success
  }

  if (accent === 'warning') {
    return theme.warning
  }

  if (accent === 'danger') {
    return theme.danger
  }

  return theme.primary
}

const accentSwatchColor = (accent: ModeAccent) => {
  if (accent === 'secondary') {
    return '#c084fc'
  }

  if (accent === 'success') {
    return '#10b981'
  }

  if (accent === 'warning') {
    return '#f59e0b'
  }

  if (accent === 'danger') {
    return '#f87171'
  }

  return '#818cf8'
}

export default function ModePresetManagerModal({
  open,
  initialTab,
  modes,
  presetIds,
  presetInstructions,
  presetProfiles,
  activePresetId,
  activeModeId,
  isAuto,
  onActivateAuto,
  onActivateMode,
  onSelectPreset,
  onClose,
  onSaveMode,
  onSavePreset,
  onSavePresetProfile,
  onCreatePreset,
  onDeletePreset,
}: ModePresetManagerModalProps) {
  const { theme } = useTheme()
  const fieldBg = theme.bgCard
  const fieldBorder = theme.borderDim
  const fieldText = theme.textPrimary
  const fieldTextMuted = theme.textSec

  // Chrome de modal compartido: Escape/Tab apilados (U5).
  const managerPanelRef = useModalChrome<HTMLDivElement>(open, onClose)
  const [tab, setTab] = useState<ManagerTab>(initialTab)
  const [saveState, setSaveState] = useState<'idle' | 'ok'>('idle')
  const showLegacyModesView = false

  const initialMode = modes.find((mode) => mode.id === activeModeId)
  const [selectedModeId, setSelectedModeId] = useState(activeModeId)
  const [isCreatingMode, setIsCreatingMode] = useState(false)
  const [modeForm, setModeForm] = useState<ModeSavePayload>(() => mapModeToForm(initialMode))

  const [selectedPresetId, setSelectedPresetId] = useState('')
  const [isCreatingPreset, setIsCreatingPreset] = useState(false)
  const [presetName, setPresetName] = useState('')
  const [presetForm, setPresetForm] = useState<PresetProfile>(DEFAULT_PRESET_PROFILE)
  const [showPayloadPreview, setShowPayloadPreview] = useState(false)
  const [linkedPresetMenuOpen, setLinkedPresetMenuOpen] = useState(false)
  const [payloadCopied, setPayloadCopied] = useState(false)

  useEffect(() => {
    if (!open) {
      return
    }

    // Escape/Tab del panel vive en useModalChrome (pila de modales, U5).
  }, [onClose, open])

  useEffect(() => {
    if (!linkedPresetMenuOpen) {
      return
    }

    const onWindowMouseDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null
      if (!target?.closest('[data-linked-preset-dropdown]')) {
        setLinkedPresetMenuOpen(false)
      }
    }

    window.addEventListener('mousedown', onWindowMouseDown)
    return () => {
      window.removeEventListener('mousedown', onWindowMouseDown)
    }
  }, [linkedPresetMenuOpen])

  const markSaved = () => {
    setSaveState('ok')
    window.setTimeout(() => {
      setSaveState('idle')
    }, 1300)
  }

  const onSelectMode = (mode: ModeItem) => {
    setSelectedModeId(mode.id)
    setIsCreatingMode(false)
    setLinkedPresetMenuOpen(false)
    setModeForm(mapModeToForm(mode))
    setSaveState('idle')
  }

  const startCreateMode = () => {
    setIsCreatingMode(true)
    setLinkedPresetMenuOpen(false)
    setSelectedModeId((current) => current || modes[0]?.id || '')
    setModeForm({
      ...DEFAULT_MODE_FORM,
      linkedPreset: presetIds[0] || '',
    })
    setSaveState('idle')
  }

  const saveMode = (nextForm: ModeSavePayload = modeForm) => {
    if (!selectedModeId) {
      return
    }

    onSaveMode(selectedModeId, {
      ...nextForm,
      label: nextForm.label.trim(),
      subtitle: nextForm.subtitle.trim(),
      badge: nextForm.badge?.trim() || undefined,
      promptOverride: nextForm.promptOverride.trim(),
      linkedPreset: nextForm.linkedPreset?.trim() || undefined,
    })

    setIsCreatingMode(false)
    markSaved()
  }

  const onSelectPresetItem = (presetId: string) => {
    const profile = normalizePresetProfile(presetId, presetInstructions, presetProfiles)
    setSelectedPresetId(presetId)
    setIsCreatingPreset(false)
    setPresetName(presetId)
    setPresetForm(profile)
    setSaveState('idle')
    onSelectPreset(presetId)
  }

  const startCreatePreset = () => {
    setIsCreatingPreset(true)
    setSelectedPresetId('')
    setPresetName('Nuevo preset')
    setPresetForm({
      ...DEFAULT_PRESET_PROFILE,
      userName: 'Kiva',
    })
    setShowPayloadPreview(false)
    setSaveState('idle')
  }

  const savePreset = () => {
    const payload: PresetProfile = {
      ...presetForm,
      userName: presetForm.userName.trim(),
      roleUser: presetForm.roleUser.trim(),
      aboutUser: presetForm.aboutUser.trim(),
      aboutModel: presetForm.aboutModel.trim(),
      personalityType: presetForm.personalityType.trim(),
    }

    if (isCreatingPreset) {
      const cleanName = presetName.trim()
      if (!cleanName) {
        return
      }

      onCreatePreset(cleanName, payload)
      setIsCreatingPreset(false)
      setSelectedPresetId(cleanName)
      setPresetName(cleanName)
      markSaved()
      return
    }

    if (!selectedPresetId) {
      return
    }

    onSavePreset(selectedPresetId, payload.aboutModel)
    onSavePresetProfile(selectedPresetId, payload)
    markSaved()
  }

  const deletePreset = () => {
    if (!selectedPresetId || isCreatingPreset) {
      return
    }

    onDeletePreset(selectedPresetId)
    setSelectedPresetId('')
    setPresetName('')
    setPresetForm(DEFAULT_PRESET_PROFILE)
    setSaveState('idle')
  }

  const modePlaceholder = !isCreatingMode && !selectedModeId
  const presetPlaceholder = !isCreatingPreset && !selectedPresetId
  const linkedPresetLabel = modeForm.linkedPreset || 'Sin personalizacion'

  const payloadPreview = useMemo(
    () =>
      JSON.stringify(
        {
          presetId: isCreatingPreset ? presetName : selectedPresetId,
          userName: presetForm.userName.trim(),
          roleUser: presetForm.roleUser.trim(),
          aboutUser: presetForm.aboutUser.trim(),
          aboutModel: presetForm.aboutModel.trim(),
          personalityType: presetForm.personalityType.trim(),
          traits: presetForm.traits,
        },
        null,
        2,
      ),
    [isCreatingPreset, presetForm, presetName, selectedPresetId],
  )

  const copyPayload = async () => {
    try {
      await navigator.clipboard.writeText(payloadPreview)
      setPayloadCopied(true)
      window.setTimeout(() => {
        setPayloadCopied(false)
      }, 1200)
    } catch {
      setPayloadCopied(false)
    }
  }

  if (!open) {
    return null
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="absolute inset-0 z-50 overflow-y-auto"
      style={{ backgroundColor: `color-mix(in srgb, ${theme.bgDeep} 70%, transparent)`, backdropFilter: 'blur(12px)' }}
      onClick={onClose}
    >
      <div className="flex min-h-full w-full items-center justify-center">
        <motion.div
          ref={managerPanelRef}
          initial={{ opacity: 0, scale: 0.97, y: 14 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.97 }}
          transition={{ duration: 0.2, ease: HUD_EASE }}
          onClick={(event) => event.stopPropagation()}
          className="relative my-auto flex w-full max-w-[900px] flex-col overflow-hidden rounded-2xl border shadow-e4 backdrop-blur-2xl"
          style={{
            maxHeight: 'min(90vh, calc(100svh - 32px))',
            backgroundColor: `color-mix(in srgb, ${theme.bgCard} 90%, transparent)`,
            borderColor: theme.border,
          }}
        >
          <header className="flex items-center justify-between border-b border-hairline px-6 py-4">
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setTab('presets')} className="flex size-8 items-center justify-center rounded-lg border border-hairline text-sky-core" aria-label="Abrir directivas" title="Abrir directivas"><ModesIcon size={16} /></button>
              <div>
                <h2 className="font-mono text-[12px] tracking-[0.14em] text-ink-100">LENTES DE ENFOQUE</h2>
                <p className="mt-0.5 font-mono text-[10px] tracking-[0.1em] text-ink-600">Por defecto KIVA gestiona su propio foco · fijar un lente es la excepción, no la norma</p>
              </div>
            </div>

            <button type="button" onClick={onClose} className="flex size-7 items-center justify-center rounded-md text-ink-600 transition-all duration-200 hover:bg-white/[0.06] hover:text-ink-100 active:scale-90" aria-label="Close"><CloseIcon /></button>
          </header>

          {tab === 'presets' ? <div className="flex items-center border-b border-hairline px-6">
            {[
              { id: 'presets' as const, label: 'Directivas', icon: Sparkles, count: presetIds.length },
              { id: 'modes' as const, label: 'Lentes', icon: Radio, count: modes.length },
            ].map((item) => {
              const active = tab === item.id
              const Icon = item.icon

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className="relative flex items-center gap-1.5 px-4 py-3 text-xs"
                  style={{
                    color: active ? theme.primary : theme.textGhost,
                    borderBottom: active ? `2px solid ${theme.primary}` : '2px solid transparent',
                  }}
                >
                  <Icon size={12} style={{ color: active ? theme.primary : theme.textGhost }} />
                  {item.label}
                  <span className="rounded px-1.5 py-0.5 text-[8px]" style={{ backgroundColor: `color-mix(in srgb, ${theme.primary} 7%, transparent)`, color: theme.primary }}>
                    {item.count}
                  </span>
                </button>
              )
            })}
          </div> : null}

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
            {tab === 'modes' ? (
              <ReferenceLensView
                modes={modes}
                activeModeId={activeModeId}
                isAuto={isAuto}
                selectedModeId={selectedModeId}
                isCreatingMode={isCreatingMode}
                modeForm={modeForm}
                saveState={saveState}
                linkedPresetMenuOpen={linkedPresetMenuOpen}
                linkedPresetLabel={linkedPresetLabel}
                presetIds={presetIds}
                onActivateAuto={onActivateAuto}
                onActivateMode={onActivateMode}
                onSelectMode={onSelectMode}
                onStartCreateMode={startCreateMode}
                onUpdateModeForm={(patch) => setModeForm((prev) => ({ ...prev, ...patch }))}
                onSaveMode={saveMode}
                onToggleLinkedPreset={() => setLinkedPresetMenuOpen((value) => !value)}
                onSelectLinkedPreset={(value) => { setModeForm((prev) => ({ ...prev, linkedPreset: value })); setLinkedPresetMenuOpen(false); window.setTimeout(() => saveMode({ ...modeForm, linkedPreset: value }), 0) }}
              />
            ) : showLegacyModesView ? (
              <>
                <aside
                  className="flex w-64 shrink-0 flex-col overflow-y-auto p-3"
                  style={{ borderRight: `1px solid ${theme.borderDim}` }}
                >
                  <div className="flex-1 space-y-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const adaptiveMode = modes.find((mode) => mode.id === activeModeId)
                        if (adaptiveMode) onSelectMode(adaptiveMode)
                      }}
                      className="relative flex w-full items-start gap-2.5 rounded-xl border px-3 py-2 text-left"
                      style={{ backgroundColor: activeModeId === 'general' ? 'rgba(56,189,248,0.10)' : '#ffffff05', borderColor: activeModeId === 'general' ? 'rgba(56,189,248,0.30)' : '#ffffff10' }}
                    >
                      <span className="absolute top-2 bottom-2 left-0 w-0.5 rounded-full" style={{ backgroundColor: activeModeId === 'general' ? theme.primary : 'transparent', boxShadow: activeModeId === 'general' ? `0 0 8px ${theme.primary}` : 'none' }} />
                      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border" style={{ borderColor: `color-mix(in srgb, ${theme.primary} 25%, transparent)`, color: theme.primary }}><AdaptiveGlyph /></span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-[10px]" style={{ color: theme.primary }}>Adaptativo · KIVA decide</span>
                          {activeModeId === 'general' ? <span className="rounded-full px-1.5 py-px font-mono text-[8px] tracking-[0.12em]" style={{ color: theme.primary, backgroundColor: `color-mix(in srgb, ${theme.primary} 12%, transparent)` }}>● ACTIVO</span> : null}
                        </span>
                        <span className="mt-0.5 block truncate font-mono text-[8px] tracking-[0.04em]" style={{ color: theme.textVGhost }}>Razona libre · cualquier tema, no solo los lentes · recomendado</span>
                      </span>
                    </button>
                    <div className="mx-2 my-1 flex items-center gap-2">
                      <span className="font-mono text-[8px] tracking-[0.14em]" style={{ color: theme.textVGhost }}>FORZAR LENTE · OVERRIDE</span>
                      <span className="h-px flex-1" style={{ backgroundColor: theme.borderDim }} />
                    </div>
                    {modes.map((mode) => {
                      const selected = mode.id === selectedModeId && !isCreatingMode
                      const color = accentColor(mode.accent, theme)

                      return (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => onSelectMode(mode)}
                          className="relative w-full rounded-xl border px-3 py-2 text-left"
                          style={{
                            backgroundColor: selected ? `color-mix(in srgb, ${color} 6%, transparent)` : '#ffffff05',
                            borderColor: selected ? `color-mix(in srgb, ${color} 19%, transparent)` : '#ffffff10',
                            opacity: mode.disabled ? 0.55 : 1,
                          }}
                        >
                          <div className="flex items-center gap-2">
                            <span className="flex h-6 w-6 items-center justify-center rounded-md border" style={{ borderColor: `color-mix(in srgb, ${color} 25%, transparent)` }}>
                              <ReferenceModeGlyph id={mode.id} size={11} />
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[10px]" style={{ color: selected ? color : theme.textSec }}>
                                {mode.label}
                              </p>
                              <p className="truncate text-[8px]" style={{ color: theme.textVGhost }}>
                                {mode.subtitle}
                              </p>
                            </div>
                            {mode.badge ? (
                              <span className="rounded px-1 text-[6px]" style={{ backgroundColor: `color-mix(in srgb, ${color} 10%, transparent)`, color }}>
                                {mode.badge}
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-1.5 flex items-center gap-1">
                            <Sparkles size={7} style={{ color: `color-mix(in srgb, ${color} 65%, transparent)` }} />
                            <span className="text-[7px]" style={{ color: `color-mix(in srgb, ${color} 65%, transparent)` }}>
                              {mode.linkedPreset || 'Sin preset vinculado'}
                            </span>
                          </div>
                        </button>
                      )
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={startCreateMode}
                    className="mt-3 flex items-center justify-center gap-1.5 rounded-lg border border-dashed px-2.5 py-2 text-[10px]"
                    style={{ borderColor: '#ffffff1c', color: theme.textGhost }}
                  >
                    <Plus size={11} />
                    Nuevo modo
                  </button>
                </aside>

                <section className="flex min-h-0 flex-1 flex-col overflow-y-auto p-5">
                  {modePlaceholder ? (
                    <div className="flex flex-1 flex-col items-center justify-center text-center">
                      <div className="mb-5 flex h-[62px] w-[62px] items-center justify-center rounded-[20px] border" style={{ borderColor: `color-mix(in srgb, ${theme.primary} 13%, transparent)`, backgroundColor: `color-mix(in srgb, ${theme.primary} 4%, transparent)` }}>
                        <Layers size={20} style={{ color: theme.primary }} />
                      </div>
                      <p className="text-[16px] leading-[22px]" style={{ color: theme.primary, fontWeight: 400 }}>
                        Selecciona o crea un modo
                      </p>
                      <p className="mt-2 max-w-[322px] text-[13px] leading-[18px]" style={{ color: theme.textGhost }}>
                        Los modos definen el contexto y comportamiento de KIVA.
                      </p>
                      <button
                        type="button"
                        onClick={startCreateMode}
                        className="mt-5 flex h-[44px] items-center gap-2 rounded-[14px] border px-5 text-[16px]"
                        style={{ borderColor: `color-mix(in srgb, ${theme.primary} 20%, transparent)`, color: theme.primary, backgroundColor: `color-mix(in srgb, ${theme.primary} 4%, transparent)` }}
                      >
                        <Plus size={16} />
                        Nuevo modo
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="mb-4 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Briefcase size={13} style={{ color: theme.primary }} />
                          <div>
                            <p className="text-[12px] leading-[16px]" style={{ color: theme.textPrimary }}>
                              {isCreatingMode ? 'Nuevo modo' : modeForm.label || 'Modo'}
                            </p>
                            {!isCreatingMode ? (
                              <p className="text-[9px]" style={{ color: theme.textVGhost }}>
                                Modo integrado
                              </p>
                            ) : null}
                          </div>
                        </div>

                        <motion.button
                          whileTap={{ scale: 0.96 }}
                          type="button"
                          onClick={() => saveMode()}
                          className="flex h-7 items-center gap-1.5 rounded-[10px] border px-4 text-[10px]"
                          style={{
                            background:
                              saveState === 'ok'
                                ? `linear-gradient(135deg, color-mix(in srgb, ${theme.success} 13%, transparent), color-mix(in srgb, ${theme.success} 9%, transparent))`
                                : `linear-gradient(135deg, color-mix(in srgb, ${theme.primary} 9%, transparent), color-mix(in srgb, ${theme.primaryDeep} 9%, transparent))`,
                            borderColor: saveState === 'ok' ? `color-mix(in srgb, ${theme.success} 21%, transparent)` : `color-mix(in srgb, ${theme.primary} 21%, transparent)`,
                            color: saveState === 'ok' ? theme.success : theme.primary,
                          }}
                        >
                          {saveState === 'ok' ? <Check size={10} /> : <Save size={10} />}
                          {saveState === 'ok' ? 'Guardado' : 'Guardar'}
                        </motion.button>
                      </div>

                      <div className="space-y-5">
                        <div>
                          <div className="mb-2 flex items-center gap-2">
                            <span className="font-mono text-[10px] tracking-[0.18em]" style={{ color: theme.textVGhost }}>
                              Informacion
                            </span>
                            <div className="h-px flex-1" style={{ backgroundColor: `color-mix(in srgb, ${theme.primary} 7%, transparent)` }} />
                          </div>
                          <div className="space-y-3">
                            <div className="space-y-1">
                              <label className="font-mono text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
                                Nombre del modo
                              </label>
                              <input
                                value={modeForm.label}
                                onChange={(event) => setModeForm((prev) => ({ ...prev, label: event.target.value }))}
                                className="h-[37px] w-full rounded-[10px] border px-3 text-[12px]"
                                style={{ backgroundColor: fieldBg, borderColor: fieldBorder, color: fieldText }}
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="font-mono text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
                                Descripcion
                              </label>
                              <input
                                value={modeForm.subtitle}
                                onChange={(event) => setModeForm((prev) => ({ ...prev, subtitle: event.target.value }))}
                                className="h-[37px] w-full rounded-[10px] border px-3 text-[12px]"
                                style={{ backgroundColor: fieldBg, borderColor: fieldBorder, color: fieldText }}
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="font-mono text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
                                Idioma
                              </label>
                              <div className="inline-flex h-[28px] rounded-[10px] border" style={{ borderColor: fieldBorder }}>
                                {(['ES', 'EN'] as const).map((lang) => (
                                  <button
                                    key={lang}
                                    type="button"
                                    onClick={() => setModeForm((prev) => ({ ...prev, lang }))}
                                    className="h-[27px] rounded-[8px] px-4 text-[10px]"
                                    style={{
                                      backgroundColor: modeForm.lang === lang ? `color-mix(in srgb, ${theme.primary} 9%, transparent)` : 'transparent',
                                      color: modeForm.lang === lang ? theme.primary : theme.textVGhost,
                                    }}
                                  >
                                    {lang}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>

                        <div>
                          <div className="mb-2 flex items-center gap-2">
                            <span className="font-mono text-[10px] tracking-[0.18em]" style={{ color: theme.textVGhost }}>
                              Apariencia
                            </span>
                            <div className="h-px flex-1" style={{ backgroundColor: `color-mix(in srgb, ${theme.primary} 7%, transparent)` }} />
                          </div>
                          <div className="space-y-3">
                            <div className="space-y-1">
                              <label className="font-mono text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
                                Icono
                              </label>
                              <div className="grid grid-cols-5 sm:grid-cols-7 gap-2">
                                {ICONS.map((item) => {
                                  const Icon = item.icon
                                  const active = modeForm.iconKey === item.key
                                  return (
                                    <button
                                      key={item.key}
                                      type="button"
                                      onClick={() => setModeForm((prev) => ({ ...prev, iconKey: item.key }))}
                                      className="flex h-8 w-8 items-center justify-center rounded-md border"
                                      style={{
                                        backgroundColor: active ? `color-mix(in srgb, ${theme.primary} 7%, transparent)` : '#ffffff05',
                                        borderColor: active ? `color-mix(in srgb, ${theme.primary} 19%, transparent)` : theme.borderDim,
                                        color: active ? theme.primary : theme.textGhost,
                                      }}
                                    >
                                      <Icon size={12} />
                                    </button>
                                  )
                                })}
                              </div>
                            </div>

                            <div className="space-y-1">
                              <label className="font-mono text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
                                Color de acento
                              </label>
                              <div className="flex gap-2">
                                {ACCENT_OPTIONS.map((accent) => {
                                  const active = modeForm.accent === accent
                                  const color = accentSwatchColor(accent)

                                  return (
                                    <button
                                      key={accent}
                                      type="button"
                                      onClick={() => setModeForm((prev) => ({ ...prev, accent }))}
                                      className="h-6 w-6 rounded-full border"
                                      style={{
                                        backgroundColor: color,
                                        opacity: active ? 1 : 0.55,
                                        borderColor: 'transparent',
                                        boxShadow: active ? `0 0 0 2px ${theme.bgDeep}, 0 0 0 4px ${color}` : 'none',
                                      }}
                                    />
                                  )
                                })}
                              </div>
                            </div>
                          </div>
                        </div>

                        <div>
                          <div className="mb-2 flex items-center gap-2">
                            <span className="font-mono text-[10px] tracking-[0.18em]" style={{ color: theme.textVGhost }}>
                              Etiqueta
                            </span>
                            <div className="h-px flex-1" style={{ backgroundColor: `color-mix(in srgb, ${theme.primary} 7%, transparent)` }} />
                          </div>
                          <div className="overflow-hidden rounded-[10px] border" style={{ borderColor: theme.borderDim }}>
                            {[
                              { value: '', label: 'Ninguno' },
                              { value: 'New', label: '✦ New' },
                              { value: 'Soon', label: '⏳ Soon' },
                            ].map((option, index) => {
                              const selected = (modeForm.badge || '') === option.value
                              const isNew = option.value === 'New'
                              const isSoon = option.value === 'Soon'

                              return (
                                <button
                                  key={option.label}
                                  type="button"
                                  onClick={() =>
                                    setModeForm((prev) => ({
                                      ...prev,
                                      badge: option.value,
                                      disabled: option.value === 'Soon',
                                    }))
                                  }
                                  className="h-[27px] w-1/3 text-[9px] font-medium"
                                  style={{
                                    borderRight:
                                      index < 2 ? `1px solid ${theme.borderDim}` : 'none',
                                    backgroundColor: selected
                                      ? isNew
                                        ? `color-mix(in srgb, ${theme.success} 8%, transparent)`
                                        : isSoon
                                          ? `color-mix(in srgb, ${theme.warning} 8%, transparent)`
                                          : `color-mix(in srgb, ${theme.primary} 8%, transparent)`
                                      : 'transparent',
                                    color: selected
                                      ? isNew
                                        ? theme.success
                                        : isSoon
                                          ? theme.warning
                                          : theme.primary
                                      : theme.textVGhost,
                                  }}
                                >
                                  {option.label}
                                </button>
                              )
                            })}
                          </div>
                          <div
                            className="mt-2 flex h-[27px] items-center gap-2 rounded-[10px] border px-2.5"
                            style={{ backgroundColor: '#ffffff06', borderColor: theme.borderDim }}
                          >
                            <Sparkles size={9} style={{ color: theme.textVGhost }} />
                            <p className="text-[9px]" style={{ color: `color-mix(in srgb, ${theme.textVGhost} 80%, transparent)` }}>
                              Badge automatico - se elimina solo.
                            </p>
                          </div>
                        </div>

                        <div>
                          <div className="mb-2 flex items-center gap-2">
                            <span className="font-mono text-[10px] tracking-[0.18em]" style={{ color: theme.textVGhost }}>
                              Prompt del sistema
                            </span>
                            <div className="h-px flex-1" style={{ backgroundColor: `color-mix(in srgb, ${theme.primary} 7%, transparent)` }} />
                          </div>
                          <textarea
                            rows={5}
                            value={modeForm.promptOverride}
                            onChange={(event) => setModeForm((prev) => ({ ...prev, promptOverride: event.target.value }))}
                            className="h-[126px] w-full rounded-[10px] border px-3 py-2 text-[11px] outline-none"
                            style={{
                              backgroundColor: fieldBg,
                              borderColor: fieldBorder,
                              color: fieldTextMuted,
                              fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                            }}
                            placeholder="Describe el comportamiento de KIVA para este modo..."
                          />
                          <p className="mt-2 text-[9px]" style={{ color: theme.textVGhost }}>
                            Este prompt se envia como contexto inicial cuando el modo esta activo.
                          </p>
                        </div>

                        <div>
                          <div className="mb-2 flex items-center gap-2">
                            <span className="font-mono text-[10px] tracking-[0.18em]" style={{ color: theme.textVGhost }}>
                              Personalizacion vinculada
                            </span>
                            <div className="h-px flex-1" style={{ backgroundColor: `color-mix(in srgb, ${theme.primary} 7%, transparent)` }} />
                          </div>
                          <div className="relative" data-linked-preset-dropdown>
                            <button
                              type="button"
                              onClick={() => setLinkedPresetMenuOpen((prev) => !prev)}
                              className="flex h-[33px] w-full items-center justify-between rounded-[10px] border px-3 text-left text-[12px]"
                              style={{ backgroundColor: fieldBg, borderColor: fieldBorder, color: fieldText }}
                            >
                              <span className="truncate">{linkedPresetLabel}</span>
                              <ChevronDown
                                size={11}
                                style={{
                                  color: theme.textVGhost,
                                  transform: linkedPresetMenuOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                                  transition: 'transform 120ms ease',
                                }}
                              />
                            </button>
                            {linkedPresetMenuOpen ? (
                              <div
                                className="absolute left-0 right-0 top-[calc(100%+6px)] z-20 overflow-hidden rounded-[10px] border"
                                style={{
                                  backgroundColor: theme.bgDeep,
                                  borderColor: fieldBorder,
                                  boxShadow: '0 18px 40px rgba(0,0,0,0.45)',
                                }}
                              >
                                {[{ value: '', label: 'Sin personalizacion' }, ...presetIds.map((presetId) => ({ value: presetId, label: presetId }))].map((option) => {
                                  const selected = (modeForm.linkedPreset || '') === option.value
                                  return (
                                    <button
                                      key={option.label}
                                      type="button"
                                      onClick={() => {
                                        setModeForm((prev) => ({ ...prev, linkedPreset: option.value }))
                                        setLinkedPresetMenuOpen(false)
                                      }}
                                      className="flex h-[31px] w-full items-center px-3 text-left text-[12px]"
                                      style={{
                                        backgroundColor: selected ? `color-mix(in srgb, ${theme.primary} 14%, transparent)` : 'transparent',
                                        color: selected ? '#ebebff' : `color-mix(in srgb, ${theme.textSec} 80%, transparent)`,
                                      }}
                                    >
                                      {option.label}
                                    </button>
                                  )
                                })}
                              </div>
                            ) : null}
                          </div>
                          <p className="mt-2 text-[9px]" style={{ color: theme.textVGhost }}>
                            Opcional. La lente añadirá una directiva de formato al activar este modo; la identidad y memoria de KIVA permanecen intactas.
                          </p>
                        </div>
                      </div>
                    </>
                  )}
                </section>
              </>
            ) : (
              <>
                <aside
                  className="flex w-64 shrink-0 flex-col overflow-y-auto p-3"
                  style={{ borderRight: `1px solid ${theme.borderDim}` }}
                >
                  <div className="flex-1 space-y-1.5">
                    {presetIds.map((presetId) => {
                      const selected = presetId === selectedPresetId && !isCreatingPreset
                      const profile = normalizePresetProfile(presetId, presetInstructions, presetProfiles)

                      return (
                        <button
                          key={presetId}
                          type="button"
                          onClick={() => onSelectPresetItem(presetId)}
                          className="w-full rounded-xl border px-3 py-2 text-left"
                          style={{
                            backgroundColor: selected ? `color-mix(in srgb, ${theme.primary} 6%, transparent)` : '#ffffff05',
                            borderColor: selected ? `color-mix(in srgb, ${theme.primary} 19%, transparent)` : '#ffffff10',
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="truncate text-[10px]" style={{ color: selected ? theme.primary : theme.textSec }}>
                              {presetId}
                            </p>
                            {presetId === activePresetId ? (
                              <span className="text-[7px]" style={{ color: theme.success }}>
                                ● ACTIVO
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 truncate text-[8px]" style={{ color: theme.textVGhost }}>
                            {profile.aboutModel || 'Sin directiva de enfoque definida'}
                          </p>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {Object.entries(profile.traits)
                              .filter(([, value]) => value !== 'default')
                              .slice(0, 3)
                              .map(([key, value]) => (
                                <span key={key} className="rounded px-1 py-0.5 text-[6px]" style={{ backgroundColor: `color-mix(in srgb, ${theme.primary} 6%, transparent)`, color: `color-mix(in srgb, ${theme.primary} 66%, transparent)` }}>
                                  {key}: {value}
                                </span>
                              ))}
                          </div>
                        </button>
                      )
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={startCreatePreset}
                    className="mt-3 flex items-center justify-center gap-1.5 rounded-lg border border-dashed px-2.5 py-2 text-[10px]"
                    style={{ borderColor: '#ffffff1c', color: theme.textGhost }}
                  >
                    <Plus size={11} />
                    Nuevo preset
                  </button>
                </aside>

                <section className="flex min-h-0 flex-1 flex-col overflow-y-auto p-5">
                  {presetPlaceholder ? (
                    <div className="flex flex-1 flex-col items-center justify-center text-center">
                      <div className="mb-5 flex h-[62px] w-[62px] items-center justify-center rounded-[20px] border" style={{ borderColor: `color-mix(in srgb, ${theme.primary} 13%, transparent)`, backgroundColor: `color-mix(in srgb, ${theme.primary} 4%, transparent)` }}>
                        <Sparkles size={20} style={{ color: theme.primary }} />
                      </div>
                      <p className="text-[16px] leading-[22px]" style={{ color: theme.primary, fontWeight: 400 }}>
                        Selecciona o crea un preset
                      </p>
                      <p className="mt-2 max-w-[322px] text-[13px] leading-[18px]" style={{ color: theme.textGhost }}>
                        Las directivas ajustan el formato de salida; no crean otra personalidad ni alteran la memoria fundacional.
                      </p>
                      <button
                        type="button"
                        onClick={startCreatePreset}
                        className="mt-5 flex h-[44px] items-center gap-2 rounded-[14px] border px-5 text-[16px]"
                        style={{ borderColor: `color-mix(in srgb, ${theme.primary} 20%, transparent)`, color: theme.primary, backgroundColor: `color-mix(in srgb, ${theme.primary} 4%, transparent)` }}
                      >
                        <Plus size={16} />
                        Nuevo preset
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="mb-4 flex items-center justify-between gap-2">
                        <div>
                          <p className="text-[12px] leading-[16px]" style={{ color: theme.textPrimary }}>
                            {isCreatingPreset ? 'Nuevo preset' : selectedPresetId}
                          </p>
                          <p className="text-[9px]" style={{ color: theme.textVGhost }}>
                            Directiva de enfoque
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {!isCreatingPreset ? (
                            <button
                              type="button"
                              onClick={deletePreset}
                              className="flex h-7 items-center gap-1 rounded-[10px] border px-3 text-[10px]"
                              style={{ borderColor: '#ffffff1a', color: theme.textGhost }}
                            >
                              <Trash2 size={10} />
                              Eliminar
                            </button>
                          ) : null}

                          <motion.button
                            whileTap={{ scale: 0.96 }}
                            type="button"
                            onClick={savePreset}
                            className="flex h-7 items-center gap-1.5 rounded-[10px] border px-4 text-[10px]"
                            style={{
                              background:
                                saveState === 'ok'
                                  ? `linear-gradient(135deg, color-mix(in srgb, ${theme.success} 13%, transparent), color-mix(in srgb, ${theme.success} 9%, transparent))`
                                  : `linear-gradient(135deg, color-mix(in srgb, ${theme.primary} 9%, transparent), color-mix(in srgb, ${theme.primaryDeep} 9%, transparent))`,
                              borderColor: saveState === 'ok' ? `color-mix(in srgb, ${theme.success} 21%, transparent)` : `color-mix(in srgb, ${theme.primary} 21%, transparent)`,
                              color: saveState === 'ok' ? theme.success : theme.primary,
                            }}
                          >
                            {saveState === 'ok' ? <Check size={10} /> : <Save size={10} />}
                            {saveState === 'ok' ? 'Guardado' : 'Guardar'}
                          </motion.button>
                        </div>
                      </div>

                      <div className="space-y-5">
                        <div className="space-y-1">
                          <label className="font-mono text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
                            Nombre del preset
                          </label>
                          <input
                            value={presetName}
                            onChange={(event) => setPresetName(event.target.value)}
                            className="h-[37px] w-full rounded-[10px] border px-3 text-[12px]"
                            style={{ backgroundColor: fieldBg, borderColor: fieldBorder, color: fieldText }}
                            placeholder="Ej: Interview Mode"
                          />
                        </div>

                        <div>
                          <div className="mb-2 flex items-center gap-2">
                            <span className="font-mono text-[10px] tracking-[0.18em]" style={{ color: theme.textVGhost }}>
                              Contexto opcional
                            </span>
                            <div className="h-px flex-1" style={{ backgroundColor: `color-mix(in srgb, ${theme.primary} 7%, transparent)` }} />
                          </div>
                          <div className="grid grid-cols-1 gap-3">
                            <div className="space-y-1">
                              <label className="font-mono text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
                                Identificador del operador
                              </label>
                              <input
                                value={presetForm.userName}
                                onChange={(event) => setPresetForm((prev) => ({ ...prev, userName: event.target.value }))}
                                className="h-[37px] w-full rounded-[10px] border px-3 text-[12px]"
                                style={{ backgroundColor: fieldBg, borderColor: fieldBorder, color: fieldText }}
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="font-mono text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
                                Contexto de trabajo
                              </label>
                              <input
                                value={presetForm.roleUser}
                                onChange={(event) => setPresetForm((prev) => ({ ...prev, roleUser: event.target.value }))}
                                className="h-[37px] w-full rounded-[10px] border px-3 text-[12px]"
                                style={{ backgroundColor: fieldBg, borderColor: fieldBorder, color: fieldText }}
                              />
                            </div>
                          </div>
                        </div>

                        <div>
                          <div className="mb-2 flex items-center gap-2">
                            <span className="font-mono text-[10px] tracking-[0.18em]" style={{ color: theme.textVGhost }}>
                              Contexto
                            </span>
                            <div className="h-px flex-1" style={{ backgroundColor: `color-mix(in srgb, ${theme.primary} 7%, transparent)` }} />
                          </div>
                          <div className="space-y-3">
                            <div className="space-y-1">
                              <label className="font-mono text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
                                Contexto para esta directiva
                              </label>
                              <textarea
                                rows={3}
                                value={presetForm.aboutUser}
                                onChange={(event) => setPresetForm((prev) => ({ ...prev, aboutUser: event.target.value }))}
                                className="w-full rounded-[10px] border px-3 py-2 text-[12px] outline-none"
                                style={{ backgroundColor: fieldBg, borderColor: fieldBorder, color: fieldTextMuted }}
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="font-mono text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
                                Directiva de formato para KIVA
                              </label>
                              <textarea
                                rows={3}
                                value={presetForm.aboutModel}
                                onChange={(event) => setPresetForm((prev) => ({ ...prev, aboutModel: event.target.value }))}
                                className="w-full rounded-[10px] border px-3 py-2 text-[12px] outline-none"
                                style={{ backgroundColor: fieldBg, borderColor: fieldBorder, color: fieldTextMuted }}
                              />
                            </div>
                          </div>
                        </div>

                        <div className="border-l pl-3" style={{ borderColor: `color-mix(in srgb, ${theme.primary} 21%, transparent)` }}>
                          <div className="font-mono text-[10px] tracking-[0.14em]" style={{ color: theme.primary }}>
                            KIVA IDENTITY KERNEL // LOCKED
                          </div>
                          <p className="mt-2 text-[10px] leading-5" style={{ color: theme.textGhost }}>
                            Los controles de personalidad, calidez, emojis y traits externos están deshabilitados. Este panel solo conserva directivas de enfoque compatibles con HOCMA.
                          </p>
                        </div>

                        <div className="overflow-hidden rounded-[14px] border" style={{ borderColor: fieldBorder }}>
                          <button
                            type="button"
                            onClick={() => setShowPayloadPreview((prev) => !prev)}
                            className="flex h-[35px] w-full items-center justify-between px-3 text-left"
                            style={{ backgroundColor: theme.bgHover }}
                          >
                            <span className="flex items-center gap-2">
                              <Eye size={10} style={{ color: 'rgba(129,140,248,0.5)' }} />
                              <span className="text-[10px]" style={{ color: 'rgba(129,140,248,0.5)' }}>
                                Preview del payload API
                              </span>
                            </span>
                            <ChevronDown
                              size={11}
                              style={{
                                color: theme.textVGhost,
                                transform: showPayloadPreview ? 'rotate(180deg)' : 'rotate(0deg)',
                                transition: 'transform 120ms ease',
                              }}
                            />
                          </button>
                          {showPayloadPreview ? (
                            <div
                              className="relative border-t px-4 py-4"
                              style={{
                                borderColor: fieldBorder,
                                backgroundColor: '#101428',
                              }}
                            >
                              <button
                                type="button"
                                onClick={copyPayload}
                                className="absolute right-4 top-4 flex h-[34px] items-center gap-2 rounded-[10px] border px-3 text-[10px]"
                                style={{
                                  borderColor: fieldBorder,
                                  backgroundColor: '#0a0e1d',
                                  color: payloadCopied ? theme.success : theme.textVGhost,
                                }}
                              >
                                <Copy size={11} />
                                {payloadCopied ? 'Copiado' : 'Copiar'}
                              </button>
                              <pre
                                className="max-h-[420px] overflow-auto pr-2 text-[11px] leading-[1.75]"
                                style={{
                                  color: 'rgba(129,140,248,0.45)',
                                  fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                                }}
                              >
                                {payloadPreview}
                              </pre>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </>
                  )}
                </section>
              </>
            )}
          </div>
        </motion.div>
      </div>
    </motion.div>
  )
}
