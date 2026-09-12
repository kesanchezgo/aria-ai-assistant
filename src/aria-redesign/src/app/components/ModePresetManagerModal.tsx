import { useEffect, useMemo, useState } from 'react'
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
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Trash2,
  Volume2,
  X,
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

const TRAITS: Array<{ key: keyof PresetTraits; label: string }> = [
  { key: 'warm', label: 'Calidez' },
  { key: 'enthusiastic', label: 'Entusiasmo' },
  { key: 'scannable', label: 'Legibilidad' },
  { key: 'emoji', label: 'Emojis' },
]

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
    return '#34d399'
  }

  if (accent === 'warning') {
    return '#fbbf24'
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
  onSelectPreset,
  onClose,
  onSaveMode,
  onSavePreset,
  onSavePresetProfile,
  onCreatePreset,
  onDeletePreset,
}: ModePresetManagerModalProps) {
  const { theme } = useTheme()
  const fieldBg = 'rgba(255,255,255,0.03)'
  const fieldBorder = 'rgba(129,140,248,0.06)'
  const fieldText = 'rgba(196,200,255,0.92)'
  const fieldTextMuted = 'rgba(196,200,255,0.85)'

  const [tab, setTab] = useState<ManagerTab>(initialTab)
  const [saveState, setSaveState] = useState<'idle' | 'ok'>('idle')

  const [selectedModeId, setSelectedModeId] = useState('')
  const [isCreatingMode, setIsCreatingMode] = useState(false)
  const [modeForm, setModeForm] = useState<ModeSavePayload>(DEFAULT_MODE_FORM)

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

    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
      }
    }

    window.addEventListener('keydown', onWindowKeyDown)
    return () => {
      window.removeEventListener('keydown', onWindowKeyDown)
    }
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

  const saveMode = () => {
    if (!selectedModeId) {
      return
    }

    onSaveMode(selectedModeId, {
      ...modeForm,
      label: modeForm.label.trim(),
      subtitle: modeForm.subtitle.trim(),
      badge: modeForm.badge?.trim() || undefined,
      promptOverride: modeForm.promptOverride.trim(),
      linkedPreset: modeForm.linkedPreset?.trim() || undefined,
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
      className="aria-soft-scrollbar absolute inset-0 z-50 overflow-y-auto p-4"
      style={{ backgroundColor: `${theme.bgDeep}ee`, backdropFilter: 'blur(14px)' }}
      onClick={onClose}
    >
      <div className="flex min-h-full w-full items-center justify-center">
        <motion.div
          initial={{ opacity: 0, scale: 0.97, y: 14 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.97 }}
          transition={{ duration: 0.2, ease: HUD_EASE }}
          onClick={(event) => event.stopPropagation()}
          className="relative my-auto flex w-full max-w-[920px] flex-col overflow-hidden rounded-2xl border"
          style={{
            maxHeight: 'min(90vh, calc(100svh - 32px))',
            backgroundColor: theme.bg,
            borderColor: theme.border,
            boxShadow: `0 32px 80px #000000b3, 0 0 0 1px ${theme.primary}10`,
          }}
        >
          <header className="flex items-start justify-between px-6 py-5" style={{ borderBottom: `1px solid ${theme.borderDim}` }}>
            <div>
              <div className="mb-1 flex items-center gap-2">
                <div
                  className="flex h-6 w-6 items-center justify-center rounded-md"
                  style={{ background: `linear-gradient(135deg, ${theme.primary}, ${theme.primaryDeep})` }}
                >
                  <SlidersHorizontal size={12} color="#ffffff" />
                </div>
                <h2 className="text-sm" style={{ color: theme.textPrimary }}>
                  Modos & Personalizaciones
                </h2>
              </div>
              <p className="text-[11px]" style={{ color: theme.textGhost }}>
                Crea presets de personalidad y vinculos a modos de KIVA.
              </p>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg"
              style={{ backgroundColor: '#ffffff0a', color: theme.textGhost }}
            >
              <X size={15} />
            </button>
          </header>

          <div className="flex items-center px-6" style={{ borderBottom: `1px solid ${theme.borderDim}` }}>
            {[
              { id: 'presets' as const, label: 'Personalizaciones', icon: Sparkles, count: presetIds.length },
              { id: 'modes' as const, label: 'Modos', icon: Radio, count: modes.length },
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
                  <span className="rounded px-1.5 py-0.5 text-[8px]" style={{ backgroundColor: `${theme.primary}12`, color: theme.primary }}>
                    {item.count}
                  </span>
                </button>
              )
            })}
          </div>

          <div className="flex min-h-0 flex-1 overflow-hidden">
            {tab === 'modes' ? (
              <>
                <aside
                  className="aria-soft-scrollbar flex w-64 shrink-0 flex-col overflow-y-auto p-3"
                  style={{ borderRight: `1px solid ${theme.borderDim}` }}
                >
                  <div className="flex-1 space-y-1.5">
                    {modes.map((mode) => {
                      const selected = mode.id === selectedModeId && !isCreatingMode
                      const Icon = ICONS.find((item) => item.key === mode.iconKey)?.icon || Briefcase
                      const color = accentColor(mode.accent, theme)

                      return (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => onSelectMode(mode)}
                          className="relative w-full rounded-xl border px-3 py-2 text-left"
                          style={{
                            backgroundColor: selected ? `${color}0f` : '#ffffff05',
                            borderColor: selected ? `${color}30` : '#ffffff10',
                            opacity: mode.disabled ? 0.55 : 1,
                          }}
                        >
                          <div className="flex items-center gap-2">
                            <span className="flex h-6 w-6 items-center justify-center rounded-md border" style={{ borderColor: `${color}40` }}>
                              <Icon size={11} style={{ color }} />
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
                              <span className="rounded px-1 text-[6px]" style={{ backgroundColor: `${color}1a`, color }}>
                                {mode.badge}
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-1.5 flex items-center gap-1">
                            <Sparkles size={7} style={{ color: `${color}a5` }} />
                            <span className="text-[7px]" style={{ color: `${color}a5` }}>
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

                <section className="aria-soft-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto p-5">
                  {modePlaceholder ? (
                    <div className="flex flex-1 flex-col items-center justify-center text-center">
                      <div className="mb-5 flex h-[62px] w-[62px] items-center justify-center rounded-[20px] border" style={{ borderColor: `${theme.primary}22`, backgroundColor: `${theme.primary}0a` }}>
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
                        style={{ borderColor: `${theme.primary}33`, color: theme.primary, backgroundColor: `${theme.primary}0a` }}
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
                          onClick={saveMode}
                          className="flex h-7 items-center gap-1.5 rounded-[10px] border px-4 text-[10px]"
                          style={{
                            background:
                              saveState === 'ok'
                                ? `linear-gradient(135deg, ${theme.success}22, ${theme.success}16)`
                                : `linear-gradient(135deg, ${theme.primary}18, ${theme.primaryDeep}18)`,
                            borderColor: saveState === 'ok' ? `${theme.success}35` : `${theme.primary}35`,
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
                            <span className="orbitron text-[10px] tracking-[0.18em]" style={{ color: theme.textVGhost }}>
                              Informacion
                            </span>
                            <div className="h-px flex-1" style={{ backgroundColor: `${theme.primary}12` }} />
                          </div>
                          <div className="space-y-3">
                            <div className="space-y-1">
                              <label className="orbitron text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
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
                              <label className="orbitron text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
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
                              <label className="orbitron text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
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
                                      backgroundColor: modeForm.lang === lang ? `${theme.primary}16` : 'transparent',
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
                            <span className="orbitron text-[10px] tracking-[0.18em]" style={{ color: theme.textVGhost }}>
                              Apariencia
                            </span>
                            <div className="h-px flex-1" style={{ backgroundColor: `${theme.primary}12` }} />
                          </div>
                          <div className="space-y-3">
                            <div className="space-y-1">
                              <label className="orbitron text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
                                Icono
                              </label>
                              <div className="grid grid-cols-7 gap-2">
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
                                        backgroundColor: active ? `${theme.primary}12` : '#ffffff05',
                                        borderColor: active ? `${theme.primary}30` : theme.borderDim,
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
                              <label className="orbitron text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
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
                                        boxShadow: active ? `0 0 0 2px #151722, 0 0 0 4px ${color}` : 'none',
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
                            <span className="orbitron text-[10px] tracking-[0.18em]" style={{ color: theme.textVGhost }}>
                              Etiqueta
                            </span>
                            <div className="h-px flex-1" style={{ backgroundColor: `${theme.primary}12` }} />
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
                                        ? `${theme.success}14`
                                        : isSoon
                                          ? `${theme.warning}14`
                                          : `${theme.primary}14`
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
                            <p className="text-[9px]" style={{ color: `${theme.textVGhost}cc` }}>
                              Badge automatico - se elimina solo.
                            </p>
                          </div>
                        </div>

                        <div>
                          <div className="mb-2 flex items-center gap-2">
                            <span className="orbitron text-[10px] tracking-[0.18em]" style={{ color: theme.textVGhost }}>
                              Prompt del sistema
                            </span>
                            <div className="h-px flex-1" style={{ backgroundColor: `${theme.primary}12` }} />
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
                            placeholder="Describe el comportamiento de ARIA para este modo..."
                          />
                          <p className="mt-2 text-[9px]" style={{ color: theme.textVGhost }}>
                            Este prompt se envia como contexto inicial cuando el modo esta activo.
                          </p>
                        </div>

                        <div>
                          <div className="mb-2 flex items-center gap-2">
                            <span className="orbitron text-[10px] tracking-[0.18em]" style={{ color: theme.textVGhost }}>
                              Personalizacion vinculada
                            </span>
                            <div className="h-px flex-1" style={{ backgroundColor: `${theme.primary}12` }} />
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
                                  backgroundColor: '#151722',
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
                                        backgroundColor: selected ? `${theme.primary}24` : 'transparent',
                                        color: selected ? '#ebebff' : `${theme.textSec}cc`,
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
                            Opcional. Al vincular un preset, KIVA ajustara su personalidad cada vez que actives este modo.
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
                  className="aria-soft-scrollbar flex w-64 shrink-0 flex-col overflow-y-auto p-3"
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
                            backgroundColor: selected ? `${theme.primary}10` : '#ffffff05',
                            borderColor: selected ? `${theme.primary}30` : '#ffffff10',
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
                            {profile.roleUser || 'Sin rol definido'}
                          </p>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {Object.entries(profile.traits)
                              .filter(([, value]) => value !== 'default')
                              .slice(0, 3)
                              .map(([key, value]) => (
                                <span key={key} className="rounded px-1 py-0.5 text-[6px]" style={{ backgroundColor: `${theme.primary}0f`, color: `${theme.primary}a8` }}>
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

                <section className="aria-soft-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto p-5">
                  {presetPlaceholder ? (
                    <div className="flex flex-1 flex-col items-center justify-center text-center">
                      <div className="mb-5 flex h-[62px] w-[62px] items-center justify-center rounded-[20px] border" style={{ borderColor: `${theme.primary}22`, backgroundColor: `${theme.primary}0a` }}>
                        <Sparkles size={20} style={{ color: theme.primary }} />
                      </div>
                      <p className="text-[16px] leading-[22px]" style={{ color: theme.primary, fontWeight: 400 }}>
                        Selecciona o crea un preset
                      </p>
                      <p className="mt-2 max-w-[322px] text-[13px] leading-[18px]" style={{ color: theme.textGhost }}>
                        Los presets definen la personalidad de KIVA.
                      </p>
                      <button
                        type="button"
                        onClick={startCreatePreset}
                        className="mt-5 flex h-[44px] items-center gap-2 rounded-[14px] border px-5 text-[16px]"
                        style={{ borderColor: `${theme.primary}33`, color: theme.primary, backgroundColor: `${theme.primary}0a` }}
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
                            Personalizacion de perfil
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
                                  ? `linear-gradient(135deg, ${theme.success}22, ${theme.success}16)`
                                  : `linear-gradient(135deg, ${theme.primary}18, ${theme.primaryDeep}18)`,
                              borderColor: saveState === 'ok' ? `${theme.success}35` : `${theme.primary}35`,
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
                          <label className="orbitron text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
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
                            <span className="orbitron text-[10px] tracking-[0.18em]" style={{ color: theme.textVGhost }}>
                              Identidad del usuario
                            </span>
                            <div className="h-px flex-1" style={{ backgroundColor: `${theme.primary}12` }} />
                          </div>
                          <div className="grid grid-cols-1 gap-3">
                            <div className="space-y-1">
                              <label className="orbitron text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
                                Tu nombre
                              </label>
                              <input
                                value={presetForm.userName}
                                onChange={(event) => setPresetForm((prev) => ({ ...prev, userName: event.target.value }))}
                                className="h-[37px] w-full rounded-[10px] border px-3 text-[12px]"
                                style={{ backgroundColor: fieldBg, borderColor: fieldBorder, color: fieldText }}
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="orbitron text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
                                Tu rol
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
                            <span className="orbitron text-[10px] tracking-[0.18em]" style={{ color: theme.textVGhost }}>
                              Contexto
                            </span>
                            <div className="h-px flex-1" style={{ backgroundColor: `${theme.primary}12` }} />
                          </div>
                          <div className="space-y-3">
                            <div className="space-y-1">
                              <label className="orbitron text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
                                Sobre ti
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
                              <label className="orbitron text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
                                Instrucciones para KIVA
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

                        <div>
                          <div className="mb-2 flex items-center gap-2">
                            <span className="orbitron text-[10px] tracking-[0.18em]" style={{ color: theme.textVGhost }}>
                              Personalidad
                            </span>
                            <div className="h-px flex-1" style={{ backgroundColor: `${theme.primary}12` }} />
                          </div>

                          <div className="space-y-3">
                            <div className="space-y-1">
                              <label className="orbitron text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
                                Tipo de personalidad
                              </label>
                              <input
                                value={presetForm.personalityType}
                                onChange={(event) => setPresetForm((prev) => ({ ...prev, personalityType: event.target.value }))}
                                className="h-[33px] w-full rounded-[10px] border px-3 text-[12px]"
                                style={{ backgroundColor: fieldBg, borderColor: fieldBorder, color: fieldText }}
                              />
                            </div>

                            <div>
                              <label className="orbitron text-[9px] tracking-[0.16em]" style={{ color: theme.textVGhost }}>
                                Rasgos de respuesta
                              </label>
                              <div className="mt-2 space-y-[7px]">
                                {TRAITS.map((trait) => (
                                  <div key={trait.key} className="flex items-center justify-between gap-3">
                                    <span className="text-[10px]" style={{ color: 'rgba(129,140,248,0.5)' }}>
                                      {trait.label}
                                    </span>
                                    <div className="flex h-[23px] w-[178px] overflow-hidden rounded-[10px] border" style={{ borderColor: fieldBorder }}>
                                      {([
                                        { value: 'less', label: '- Menos', width: '62px' },
                                        { value: 'default', label: '● Default', width: '64px' },
                                        { value: 'more', label: '+ Mas', width: '52px' },
                                      ] as const).map((item, index) => {
                                        const selected = presetForm.traits[trait.key] === item.value
                                        return (
                                          <button
                                            key={item.value}
                                            type="button"
                                            onClick={() =>
                                              setPresetForm((prev) => ({
                                                ...prev,
                                                traits: {
                                                  ...prev.traits,
                                                  [trait.key]: item.value,
                                                },
                                              }))
                                            }
                                            className="h-[22px] text-[9px]"
                                            style={{
                                              width: item.width,
                                              borderRight: index < 2 ? `1px solid ${fieldBorder}` : 'none',
                                              backgroundColor: selected ? `${theme.primary}14` : 'transparent',
                                              color: selected ? theme.primary : theme.textVGhost,
                                            }}
                                          >
                                            {item.label}
                                          </button>
                                        )
                                      })}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>

                        <div className="overflow-hidden rounded-[14px] border" style={{ borderColor: fieldBorder }}>
                          <button
                            type="button"
                            onClick={() => setShowPayloadPreview((prev) => !prev)}
                            className="flex h-[35px] w-full items-center justify-between px-3 text-left"
                            style={{ backgroundColor: 'rgba(255,255,255,0.02)' }}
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
                                className="aria-soft-scrollbar max-h-[420px] overflow-auto pr-2 text-[11px] leading-[1.75]"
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
