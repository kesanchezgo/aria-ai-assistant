import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  Briefcase,

  Database,


  Globe,
  Hash,

  MessageSquare,
  Mic,
  Monitor,
  Volume2,
  Network,
  Play,
  RadioTower,
  Settings,
  Sparkles,
  Terminal,
  type LucideIcon,
} from 'lucide-react'

import { useTheme } from '../ThemeContext'
import {
  type AriaApiClient,
  type ConversationItem,
} from '../../lib/ariaApi'
import { resolveDynamicIdentifier } from '../../lib/turnStream'
import { useTurnStream } from '../hooks/useTurnStream'
import {
  DEFAULT_AUDIO_RUNTIME_OPTIONS,
  DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS,
  DEFAULT_VOICE_RUNTIME_OPTIONS,
  loadRuntimeConfig,
  probeRuntimeChat,
  synthesizeVoiceReply,
  transcribeWaveBytes,
  transcribeWaveBytesWithBridge,
  type AudioRuntimeOptions,
  type RuntimeConfigResult,
  type TranscriptionRuntimeOptions,
  type VoiceRuntimeOptions,
} from '../../lib/runtimeBridge'
import {
  checkBackendSessionHealth,
  ensureBackendSession,
  formatBackendStatus,
  getCachedBackendSession,
  resetCachedBackendSession,
} from '../../lib/backendSession'
import {
  buildFallbackReply,
  buildFocusDirective,
  setSharedPromptMode,
  type FocusId,
} from '../../lib/promptPolicy'
import {
  ensureModeConversation,
  conversationVisibleToOperator,
} from '../../lib/modeConversations'
import { composeMurmurs, recordMurmur, configureProactiveTenant } from '../../lib/proactive'
import { configureChatHistoryOperator } from '../../lib/chatProvider'
import { StreamingSTT } from '../../lib/streamingSTT'
import { SentenceTTSScheduler } from '../../lib/sentenceTTS'
import { buildBargeInLatencyReport } from '../../lib/bargeIn'
import { useProactiveLog } from '../../lib/proactive'
import { LiveAssist } from './LiveAssist'
import { normalizeTranscript } from '../../lib/transcriptNormalizer'
import { useAudioCapture, decodeBlobToWaveBytes } from '../hooks/useAudioCapture'
import { useWorkspaceSessions } from '../hooks/useWorkspaceSessions'
import ModePresetManagerModal from './ModePresetManagerModal'
import { OwnerPinDialog } from './OwnerPinDialog'
import { useSessionAutoRecover } from '../../lib/sessionAutoRecover'
import { ConsentDialog } from './ConsentDialog'
import { Toaster } from './Toaster'
import { AmbientMurmur } from './AmbientMurmur'
import { useAmbientFlag, useAmbientNumber } from './AmbientSettings'
import { BootSequence } from './BootSequence'
import { Welcome } from './Welcome'
import { CoachMarks } from './CoachMarks'
import { ProactiveLog } from './ProactiveLog'
import { SystemAlert, type Fault } from './SystemAlert'
import { ThinkingCue, CUE_REASON } from './ThinkingCue'
import { play, startReactor, stopReactor, setReactorLevel, setReactorVolume, toggleSoundCues } from '../../lib/sound'
import { setVoiceEngine } from '../../lib/runtimeBridge'
import { areSoundCuesEnabled } from '../../lib/notificationSound'
import { FOCUS_PLACEHOLDER } from '../../lib/promptPolicy'
import { detectDomain } from '../../lib/promptPolicy'

import { toast } from '../../lib/toast'

import SettingsPanel from './SettingsPanel'
import type { CognitiveCoreState } from './CognitiveCore'

import ConsoleAmbientField from './ConsoleAmbientField'
import ConversationFeed from './ConversationFeed'
import TacticalOmnibar from './TacticalOmnibar'
import SessionDrawer from './SessionDrawer'
import { MemoryInspectorModal } from './MemoryInspectorModal'
import CommandPalette, { type KivaCommand } from './CommandPalette'
import ReferenceStatusBar, { FOCUS_ACCENTS, OPERATOR_META } from './ReferenceStatusBar'
import { LENS_META } from '../lensMeta'
import type { StreamMessage, TurnFocus } from './MessageStreamItem'

interface MainWindowProps {
  onSwitchToOverlay: () => void
}

type ModeId =
  | 'interview'
  | 'english'
  | 'meeting'
  | 'code'
  | 'debug'
  | 'writing'
  | 'general'
type PresetId = string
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

const MODE_STORAGE_KEY = 'aria-main-active-mode'
const FOCUS_STORAGE_KEY = 'aria-main-focus-lens-v1'
/* Nivel de "spun up" del reactor por estado cognitivo (0..1). */
const REACTOR_LEVEL: Record<string, number> = { idle: 0.12, listening: 0.4, thinking: 0.72, speaking: 0.9 }
const PRESET_STORAGE_KEY = 'aria-main-preset'
const PRESET_IDS_STORAGE_KEY = 'aria-main-preset-ids'
const MODE_OVERRIDES_STORAGE_KEY = 'aria-main-mode-overrides'
const PRESET_INSTRUCTIONS_STORAGE_KEY = 'aria-main-preset-instructions'
const PRESET_PROFILES_STORAGE_KEY = 'aria-main-preset-profiles'

const FOCUS_OPTIONS: Array<{ id: FocusId; label: string }> = [
  { id: 'auto', label: 'AUTO' },
  { id: 'interview', label: 'INTERVIEW' },
  { id: 'english', label: 'ENGLISH' },
  { id: 'meeting', label: 'MEETING' },
  { id: 'code', label: 'CODE' },
  { id: 'debug', label: 'DEBUG' },
  { id: 'writing', label: 'WRITING' },
]

// Web-preview only (no `window.ariaDesktop` bridge): sample chapter that keeps
// the empty-state resume card visible so the console matches the reference
// design even before any backend session exists. Never used inside Electron.
const isWebPreviewRuntime = () =>
  typeof window !== 'undefined' && !(window as { ariaDesktop?: unknown }).ariaDesktop

const webPreviewLastConversation = (): ConversationItem => {
  const stamp = new Date()
  stamp.setHours(14, 2, 0, 0)
  return {
    id: 'web-preview-last-chapter',
    title: 'Aislamiento dual-tenant: grafo causal',
    update_time: stamp.toISOString(),
    is_archived: false,
    turns: 12,
  }
}

type ApiConnectionState = 'connecting' | 'online' | 'offline'

type ChatMessage = StreamMessage

interface ModeInfo {
  id: ModeId
  label: string
  iconKey: ModeIconKey
  icon: LucideIcon
  accent: ModeAccent
  lang: 'ES' | 'EN'
  badge?: string
  disabled?: boolean
  subtitle: string
  promptOverride?: string
  linkedPreset?: PresetId
}

type ModeUiOverrides = Partial<
  Record<
    ModeId,
    {
      label?: string
      subtitle?: string
      lang?: 'ES' | 'EN'
      badge?: string
      disabled?: boolean
      promptOverride?: string
      iconKey?: ModeIconKey
      accent?: ModeAccent
      linkedPreset?: PresetId
    }
  >
>

type PresetInstructionOverrides = Record<string, string>

type ManagerTab = 'modes' | 'presets'

type PresetInstructions = Record<PresetId, string>

type TraitLevel = 'more' | 'default' | 'less'

interface PresetProfile {
  userName: string
  roleUser: string
  aboutUser: string
  aboutModel: string
  personalityType: string
  traits: {
    warm: TraitLevel
    enthusiastic: TraitLevel
    scannable: TraitLevel
    emoji: TraitLevel
  }
}

type PresetProfiles = Record<PresetId, PresetProfile>

const MODE_INFOS: ModeInfo[] = [
  {
    id: 'interview',
    label: 'Interview Assistant',
    iconKey: 'briefcase',
    icon: Briefcase,
    accent: 'primary',
    lang: 'ES',
    subtitle: 'Respuestas tecnicas en real-time',
    linkedPreset: 'Interview Mode',
  },
  {
    id: 'english',
    label: 'English Practice',
    iconKey: 'globe',
    icon: Globe,
    accent: 'secondary',
    lang: 'EN',
    subtitle: 'Fluency y grammar coaching',
    linkedPreset: 'English Coach',
  },
  {
    id: 'meeting',
    label: 'Meeting Notes',
    iconKey: 'message',
    icon: MessageSquare,
    accent: 'success',
    lang: 'ES',
    subtitle: 'Resumen y action items',
    linkedPreset: 'Meeting Mode',
  },
  {
    id: 'code',
    label: 'Code Review',
    iconKey: 'network',
    icon: Network,
    accent: 'warning',
    lang: 'EN',
    subtitle: 'Bugs, riesgos y mejoras',
    linkedPreset: 'Code Mode',
  },
  {
    id: 'debug',
    label: 'Debug Hunter',
    iconKey: 'terminal',
    icon: Terminal,
    accent: 'danger',
    lang: 'EN',
    subtitle: 'Causa raiz y fix minimo',
    linkedPreset: 'Debug Mode',
  },
  {
    id: 'writing',
    label: 'Writing Assistant',
    iconKey: 'sparkles',
    icon: Sparkles,
    accent: 'secondary',
    lang: 'ES',
    subtitle: 'Mejora textos sin perder tu voz',
    linkedPreset: 'Writing Mode',
  },
  {
    id: 'general',
    label: 'General Assistant',
    iconKey: 'monitor',
    icon: Monitor,
    accent: 'primary',
    lang: 'ES',
    subtitle: 'Respuestas claras y directas',
    linkedPreset: 'General Mode',
  },
]

const DEFAULT_PRESET_IDS: PresetId[] = [
  'Interview Mode',
  'English Coach',
  'Meeting Mode',
  'Code Mode',
  'Debug Mode',
  'Writing Mode',
  'General Mode',
]

const MODE_ICON_MAP: Record<ModeIconKey, LucideIcon> = {
  briefcase: Briefcase,
  globe: Globe,
  message: MessageSquare,
  network: Network,
  terminal: Terminal,
  code: Hash,
  mic: Mic,
  monitor: Monitor,
  radio: RadioTower,
  database: Database,
  sparkles: Sparkles,
  settings: Settings,
  play: Play,
  volume: Volume2,
}

const MODE_ACCENTS: ModeAccent[] = [
  'primary',
  'secondary',
  'success',
  'warning',
  'danger',
]

const PRESET_PROMPT_INSTRUCTIONS: PresetInstructions = {
  'Interview Mode': 'Actua como entrevistador tecnico senior y ajusta la profundidad segun la respuesta.',
  'English Coach': 'Corrige ingles de forma breve, natural y orientada a mejorar fluidez conversacional.',
  'Meeting Mode': 'Resume reuniones en decisiones, riesgos y action items accionables.',
  'Code Mode': 'Revisa codigo reportando bugs primero, luego riesgos y mejoras.',
  'Debug Mode': 'Encuentra la causa raiz del error y entrega el fix minimo verificable.',
  'Writing Mode': 'Mejora textos manteniendo la voz del autor y explicando los cambios.',
  'General Mode': 'Responde de forma clara, util y breve adaptandote al idioma del usuario.',
}

const DEFAULT_PRESET_PROFILES: PresetProfiles = {
  'Interview Mode': {
    userName: 'Kiva',
    roleUser: 'Candidato Backend Java Spring Boot',
    aboutUser: 'Estoy preparandome para entrevistas tecnicas...',
    aboutModel: PRESET_PROMPT_INSTRUCTIONS['Interview Mode'],
    personalityType: 'Entrevistador tecnico',
    traits: {
      warm: 'default',
      enthusiastic: 'less',
      scannable: 'more',
      emoji: 'less',
    },
  },
  'English Coach': {
    userName: 'Kiva',
    roleUser: 'English learner',
    aboutUser: 'Estoy mejorando mi ingles para entrevistas y conversaciones de trabajo.',
    aboutModel: PRESET_PROMPT_INSTRUCTIONS['English Coach'],
    personalityType: 'Coach conversacional',
    traits: {
      warm: 'more',
      enthusiastic: 'more',
      scannable: 'default',
      emoji: 'default',
    },
  },
  'Meeting Mode': {
    userName: 'Kiva',
    roleUser: 'Participante de reunion',
    aboutUser: 'Necesito resumenes ejecutivos con decisiones y responsables claros.',
    aboutModel: PRESET_PROMPT_INSTRUCTIONS['Meeting Mode'],
    personalityType: 'Professional',
    traits: {
      warm: 'default',
      enthusiastic: 'less',
      scannable: 'more',
      emoji: 'less',
    },
  },
  'Code Mode': {
    userName: 'Kiva',
    roleUser: 'Backend developer',
    aboutUser: 'Trabajo con Java y Spring Boot; busco revisiones exigentes y concretas.',
    aboutModel: PRESET_PROMPT_INSTRUCTIONS['Code Mode'],
    personalityType: 'Professional',
    traits: {
      warm: 'less',
      enthusiastic: 'less',
      scannable: 'more',
      emoji: 'less',
    },
  },
  'Debug Mode': {
    userName: 'Kiva',
    roleUser: 'Backend developer',
    aboutUser: 'Necesito separar sintomas de causa raiz y obtener fixes verificables.',
    aboutModel: PRESET_PROMPT_INSTRUCTIONS['Debug Mode'],
    personalityType: 'Professional',
    traits: {
      warm: 'less',
      enthusiastic: 'less',
      scannable: 'more',
      emoji: 'less',
    },
  },
  'Writing Mode': {
    userName: 'Kiva',
    roleUser: 'Autor',
    aboutUser: 'Escribo documentos y correos; quiero claridad sin perder mi estilo.',
    aboutModel: PRESET_PROMPT_INSTRUCTIONS['Writing Mode'],
    personalityType: 'Listener',
    traits: {
      warm: 'more',
      enthusiastic: 'default',
      scannable: 'default',
      emoji: 'less',
    },
  },
  'General Mode': {
    userName: 'Kiva',
    roleUser: 'Usuario general',
    aboutUser: 'Consultas varias del dia a dia.',
    aboutModel: PRESET_PROMPT_INSTRUCTIONS['General Mode'],
    personalityType: 'Default',
    traits: {
      warm: 'default',
      enthusiastic: 'default',
      scannable: 'default',
      emoji: 'default',
    },
  },
}

const FALLBACK_PRESET_PROFILE: PresetProfile = {
  userName: 'Kiva',
  roleUser: 'Perfil personalizado',
  aboutUser: 'Sin contexto adicional.',
  aboutModel: '',
  personalityType: 'General',
  traits: {
    warm: 'default',
    enthusiastic: 'default',
    scannable: 'default',
    emoji: 'default',
  },
}

const readStoredFocus = (): FocusId => {
  if (typeof window === 'undefined') return 'auto'
  try {
    const stored = window.localStorage.getItem(FOCUS_STORAGE_KEY)?.trim().toLowerCase()
    if (stored === 'auto' || MODE_INFOS.some((mode) => mode.id === stored)) return stored as FocusId
  } catch {
    // Ignore localStorage read errors in restricted runtimes.
  }
  return 'auto'
}


const readStoredPresetIds = (): PresetId[] => {
  if (typeof window === 'undefined') {
    return DEFAULT_PRESET_IDS
  }

  try {
    const raw = window.localStorage.getItem(PRESET_IDS_STORAGE_KEY)
    if (!raw) {
      return DEFAULT_PRESET_IDS
    }

    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return DEFAULT_PRESET_IDS
    }

    const ids = parsed
      .filter((value): value is string => typeof value === 'string')
      .map((value) => value.trim())
      .filter(Boolean)

    if (ids.length === 0) {
      return DEFAULT_PRESET_IDS
    }

    return Array.from(new Set(ids))
  } catch {
    return DEFAULT_PRESET_IDS
  }
}

const readStoredPreset = (presetIds: PresetId[]): PresetId => {
  if (typeof window === 'undefined') {
    return presetIds[0] ?? DEFAULT_PRESET_IDS[0]
  }

  try {
    const stored = window.localStorage.getItem(PRESET_STORAGE_KEY)
    if (stored && presetIds.includes(stored)) {
      return stored as PresetId
    }
  } catch {
    // Ignore localStorage read errors in restricted runtimes.
  }

  return presetIds[0] ?? DEFAULT_PRESET_IDS[0]
}

const readStoredModeOverrides = (): ModeUiOverrides => {
  if (typeof window === 'undefined') {
    return {}
  }

  try {
    const raw = window.localStorage.getItem(MODE_OVERRIDES_STORAGE_KEY)
    if (!raw) {
      return {}
    }

    const parsed = JSON.parse(raw) as Record<string, unknown>
    const validModeIds = new Set(MODE_INFOS.map((mode) => mode.id))
    const next: ModeUiOverrides = {}

    for (const [key, value] of Object.entries(parsed)) {
      if (!validModeIds.has(key as ModeId) || !value || typeof value !== 'object') {
        continue
      }

      const candidate = value as Record<string, unknown>
      next[key as ModeId] = {
        label: typeof candidate.label === 'string' ? candidate.label : undefined,
        subtitle: typeof candidate.subtitle === 'string' ? candidate.subtitle : undefined,
        lang:
          candidate.lang === 'EN' || candidate.lang === 'ES'
            ? candidate.lang
            : undefined,
        badge: typeof candidate.badge === 'string' ? candidate.badge : undefined,
        disabled:
          typeof candidate.disabled === 'boolean'
            ? candidate.disabled
            : undefined,
        promptOverride:
          typeof candidate.promptOverride === 'string'
            ? candidate.promptOverride
            : undefined,
        iconKey:
          typeof candidate.iconKey === 'string' && candidate.iconKey in MODE_ICON_MAP
            ? (candidate.iconKey as ModeIconKey)
            : undefined,
        accent:
          typeof candidate.accent === 'string' && MODE_ACCENTS.includes(candidate.accent as ModeAccent)
            ? (candidate.accent as ModeAccent)
            : undefined,
        linkedPreset:
          typeof candidate.linkedPreset === 'string'
            ? candidate.linkedPreset
            : undefined,
      }
    }

    return next
  } catch {
    return {}
  }
}

const readStoredPresetInstructionOverrides = (): PresetInstructionOverrides => {
  if (typeof window === 'undefined') {
    return {}
  }

  try {
    const raw = window.localStorage.getItem(PRESET_INSTRUCTIONS_STORAGE_KEY)
    if (!raw) {
      return {}
    }

    const parsed = JSON.parse(raw) as Record<string, unknown>
    const next: PresetInstructionOverrides = {}

    for (const [presetId, value] of Object.entries(parsed)) {
      if (typeof value === 'string') {
        next[presetId] = value
      }
    }

    return next
  } catch {
    return {}
  }
}

const readStoredPresetProfiles = (): PresetProfiles => {
  if (typeof window === 'undefined') {
    return DEFAULT_PRESET_PROFILES
  }

  try {
    const raw = window.localStorage.getItem(PRESET_PROFILES_STORAGE_KEY)
    if (!raw) {
      return DEFAULT_PRESET_PROFILES
    }

    const parsed = JSON.parse(raw) as Record<string, unknown>
    const next: PresetProfiles = { ...DEFAULT_PRESET_PROFILES }

    const sanitizeTrait = (trait: unknown, fallback: TraitLevel): TraitLevel => {
      if (trait === 'more' || trait === 'default' || trait === 'less') {
        return trait
      }

      return fallback
    }

    for (const [presetId, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object') {
        continue
      }

      const candidate = value as Record<string, unknown>
      const traitsValue =
        candidate.traits && typeof candidate.traits === 'object'
          ? (candidate.traits as Record<string, unknown>)
          : {}
      const fallback = next[presetId] ?? FALLBACK_PRESET_PROFILE

      next[presetId] = {
        userName:
          typeof candidate.userName === 'string'
            ? candidate.userName
            : fallback.userName,
        roleUser:
          typeof candidate.roleUser === 'string'
            ? candidate.roleUser
            : fallback.roleUser,
        aboutUser:
          typeof candidate.aboutUser === 'string'
            ? candidate.aboutUser
            : fallback.aboutUser,
        aboutModel:
          typeof candidate.aboutModel === 'string'
            ? candidate.aboutModel
            : fallback.aboutModel,
        personalityType:
          typeof candidate.personalityType === 'string'
            ? candidate.personalityType
            : fallback.personalityType,
        traits: {
          warm: sanitizeTrait(
            traitsValue.warm,
            fallback.traits.warm,
          ),
          enthusiastic: sanitizeTrait(
            traitsValue.enthusiastic,
            fallback.traits.enthusiastic,
          ),
          scannable: sanitizeTrait(
            traitsValue.scannable,
            fallback.traits.scannable,
          ),
          emoji: sanitizeTrait(
            traitsValue.emoji,
            fallback.traits.emoji,
          ),
        },
      }
    }

    return next
  } catch {
    return DEFAULT_PRESET_PROFILES
  }
}

const mergePresetInstructions = (
  overrides: PresetInstructionOverrides,
): PresetInstructions => {
  return {
    ...PRESET_PROMPT_INSTRUCTIONS,
    ...overrides,
  }
}

const applyPromptPreset = (
  prompt: string,
  preset: PresetId,
  presetInstructions: PresetInstructions,
) => {
  const cleanPrompt = prompt.trim()
  if (!cleanPrompt) {
    return ''
  }

  const instruction = presetInstructions[preset]?.trim()
  if (!instruction) {
    return cleanPrompt
  }

  return [
    cleanPrompt,
    '',
    'Ajustes de preset de respuesta:',
    `- ${instruction}`,
  ].join('\n')
}


const nowClock = () => {
  return new Date().toLocaleTimeString('en', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}


const buildFastManualPrompt = (
  mode: ModeInfo,
  input: string,
  preset: PresetId,
  presetInstructions: PresetInstructions,
  focus: FocusId = 'auto',
) => {
  const clean = input.trim()
  if (!clean) {
    return ''
  }

  let prompt = ''
  const customPrompt = mode.promptOverride?.trim() || ''

  if (customPrompt) {
    prompt = buildFocusDirective(focus, [
      `Directiva de formato: ${customPrompt}`,
      'Entrada:',
      clean,
    ].join('\n'))
  } else if (mode.id === 'meeting' && focus !== 'auto') {
    prompt = [
      'Modo: Meeting Notes.',
      'Objetivo: Resume en maximo 2 bullets accionables.',
      'Entrada:',
      clean,
    ].join('\n')
  } else {
    prompt = focus === 'auto'
      ? buildFocusDirective('auto', clean)
      : buildFocusDirective(focus, clean)
  }

  return focus === 'auto' ? prompt : applyPromptPreset(prompt, preset, presetInstructions)
}

const downloadTextFile = (fileName: string, content: string, mimeType: string) => {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

const toCsvCell = (value: string) => `"${value.replace(/"/g, '""')}"`


/** El main publica el requestId del stream en `window`; limpiarlo forma
 *  parte del contrato de abort (se llama desde handlers, nunca en render). */
function clearActiveChatStreamId() {
  ;(window as unknown as Record<string, unknown>).__activeChatStreamId = undefined
}

export default function MainWindow({ onSwitchToOverlay }: MainWindowProps) {
  const initialBackendSession = getCachedBackendSession()
  const initialMicEnabled =
    initialBackendSession?.runtime.audio.targetSource === 'Microphone'

  const { theme, setThemeId } = useTheme()
  const [focusId, setFocusId] = useState<FocusId>(readStoredFocus)
  const [activeMode, setActiveMode] = useState<ModeId>(() => {
    const focus = readStoredFocus()
    return focus === 'auto' ? 'general' : focus
  })
  const [listening, setListening] = useState(false)
  const [thinking, setThinking] = useState(false)
  const [audioAmplitude, setAudioAmplitude] = useState(0)

  const [operatorLabel, setOperatorLabel] = useState(
    initialBackendSession?.runtime.memory?.active_operator || 'owner',
  )
  const [micOn, setMicOn] = useState(initialMicEnabled)
  const [sysAudio, setSysAudio] = useState(!initialMicEnabled)
  const [presetIds, setPresetIds] = useState<PresetId[]>(readStoredPresetIds)
  const [preset, setPreset] = useState<PresetId>(() => readStoredPreset(readStoredPresetIds()))
  const [inputText, setInputText] = useState('')
  // L0 es una sola línea temporal. Las lentes no fragmentan ni ocultan la
  // conversación visible; la separación de memoria sigue siendo del backend.
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [showSettings, setShowSettings] = useState(false)
  const [showMemoryInspector, setShowMemoryInspector] = useState(false)
  const [showCommandPalette, setShowCommandPalette] = useState(false)
  // Preferencias ambientales VIVAS: los hooks se re-sincronizan con el StorageEvent
  // que emite AmbientSettings, así el reactor/intensidad/murmurs aplican en vivo.
  const ambientReactorOn = useAmbientFlag('reactor')
  const ambientReactorVolume = useAmbientNumber('reactorVolume', 0.6)
  const ambientFieldIntensity = useAmbientNumber('fieldIntensity', 1)
  const ambientMurmursOn = useAmbientFlag('murmurs')
  const [booting, setBooting] = useState(() => {
    try {
      const ambient = (JSON.parse(window.localStorage.getItem('kiva-settings') || '{}')?.ambient ?? {}) as { bootOnLaunch?: boolean }
      if (ambient.bootOnLaunch === false) return false
    } catch {
      // Sin storage, el boot decide por sessionStorage.
    }
    try {
      return window.sessionStorage.getItem('kiva-booted') !== '1'
    } catch {
      return false
    }
  })
  const [welcomed, setWelcomed] = useState(() => {
    try {
      return window.localStorage.getItem('kiva-welcomed') === '1'
    } catch {
      return false
    }
  })
  const proactiveEntries = useProactiveLog()
  const [fault, setFault] = useState<Fault | null>(null)
  const [faultRecovering, setFaultRecovering] = useState(false)
  const [proactiveOpen, setProactiveOpen] = useState(false)
  // El HUD en la ventana overlay pide abrir el centro proactivo aquí (IPC).
  useEffect(() => {
    const unsubscribe = window.ariaDesktop?.onOpenProactiveRequest?.(() => setProactiveOpen(true))
    return () => unsubscribe?.()
  }, [])

  // Planificador: recordatorios de compromisos de L2 → log proactivo.
  useEffect(() => {
    const unsub = window.ariaDesktop?.onPlannerReminder?.((ev) => {
      recordMurmur({ id: `planner-${Date.now()}`, text: ev.text, seed: ev.seed })
    })
    return () => unsub?.()
  }, [])
  const [soundOn, setSoundOn] = useState(areSoundCuesEnabled())
  const [lastEffectiveMode, setLastEffectiveMode] = useState<string>('general')
  // Sello de enfoque por turno (mock FocusSeal): cómo KIVA abordó la respuesta.
  const lastDetectedModeRef = useRef<string>('general')
  const turnFocusRef = useRef<TurnFocus | null>(null)
  // Timer de escucha en el composer + lente efectivo para el pill del omnibar.
  // Fiabilidad de sesión MEDIDA: % de turnos que terminaron en respuesta real.
  // Alimenta COH en la telemetría ambiental (nunca un número inventado).
  const [turnStats, setTurnStats] = useState({ ok: 0, total: 0 })
  const sessionCoherence = turnStats.total > 0
    ? `${Math.round((turnStats.ok / turnStats.total) * 1000) / 10}%`
    : null
  const [listeningSince, setListeningSince] = useState<number | null>(null)
  // Latencia de voz: pipeline completo mic→primer audio (mock: <1.2s objetivo).
  const voiceLatencyRef = useRef<{ micClose: number; sttDone: number; firstToken: number; firstAudio: number } | null>(null)

  const omniLensKey = (focusId !== 'auto' ? focusId : lastEffectiveMode) as keyof typeof LENS_META
  const omniLens = LENS_META[omniLensKey] ?? LENS_META.general

  // El botón del composer es send/stop: mientras piensa, aborta el stream.
  // Visión: captura pantalla → envía al modelo de visión → respuesta en chat.
  // Formato: Chat Completions (text + image_url). No soporta Responses API.
  // ── Captura adjunta con consentimiento (auditoría FASE 2.4) ──
  // Sustituye al envío ciego de runVisionCapture: la imagen se captura tras
  // el consentimiento explícito, se muestra como tira revisable y viaja SOLO
  // en el próximo turno enviado desde el composer (unificado por turnStream).
  const [capture, setCapture] = useState<string | null>(null)
  const [captureConsentOpen, setCaptureConsentOpen] = useState(false)
  const [captureBusy, setCaptureBusy] = useState(false)
  const [captureConsentError, setCaptureConsentError] = useState<string | null>(null)

  const handleAttachCapture = async () => {
    setCaptureBusy(true)
    setCaptureConsentError(null)
    try {
      // Verificación en el diálogo: provider + endpoint chat/completions
      // (input_image no funciona con Responses API).
      const rt = await loadRuntimeConfig()
      if (rt.chat.provider !== 'OpenAiCompatible' || !/chat\/completions/i.test(rt.chat.endpoint)) {
        setCaptureConsentError('La captura requiere el proveedor OpenAiCompatible con endpoint chat/completions. Ajusta el endpoint en Settings.')
        return
      }
      await window.ariaDesktop?.armDisplayCapture?.()
      const shot = await window.ariaDesktop?.visionCapture?.()
      if (!shot?.ok || !shot.imageBase64) {
        setCaptureConsentError(shot?.error || 'No se pudo capturar la pantalla.')
        return
      }
      setCapture(shot.imageBase64)
      setCaptureConsentOpen(false)
      // Compositor vacío: prellenar la intención SIN enviar automáticamente.
      setInputText((prev) => (prev.trim() ? prev : 'Analiza esta captura y dime qué observas.'))
      toast('Captura adjunta · solo para el próximo turno', { accent: '#38bdf8' })
    } catch (error) {
      setCaptureConsentError(error instanceof Error ? error.message : String(error))
    } finally {
      setCaptureBusy(false)
    }
  }

  const handleOmniSubmit = () => {
    if (thinking) {
      abortRef.current?.abort()
      abortRef.current = null
      sentenceTTSRef.current?.stop()
      // cancelar también la síntesis TTS en vuelo del main: si no, el clip
      // sigue generándose (CPU) y bloquea la siguiente respuesta de voz
      void window.ariaDesktop?.voiceStop?.()
      // cancelar el fetch en el proceso principal (streaming chat)
      const lastStreamId = (window as unknown as Record<string, unknown>).__activeChatStreamId as string | undefined
      if (lastStreamId) {
        window.ariaDesktop?.chatStreamAbort?.(lastStreamId)
        // El main publica este id en `window`; limpiarlo es parte del
        // contrato de abort. Helper de módulo: válido en 7.0.1 y 7.1.1.
        clearActiveChatStreamId()
      }
      return
    }
    sendManualMessage()
  }
  const sentenceTTSRef = useRef<SentenceTTSScheduler | null>(null)
  const streamingSTTRef = useRef<StreamingSTT | null>(null)
  const [partialTranscript, setPartialTranscript] = useState('')
  const [coached, setCoached] = useState(() => {
    try {
      return window.localStorage.getItem('kiva-coached') === '1'
    } catch {
      return false
    }
  })
  const [showModePresetManager, setShowModePresetManager] = useState(false)
  const [managerTab, setManagerTab] = useState<ManagerTab>('modes')
  const [, setPresetPushStatus] = useState<'idle' | 'pushing' | 'pushed'>('idle')
  const [modeOverrides, setModeOverrides] = useState<ModeUiOverrides>(
    readStoredModeOverrides,
  )
  const [presetInstructionOverrides, setPresetInstructionOverrides] =
    useState<PresetInstructionOverrides>(readStoredPresetInstructionOverrides)
  const [presetProfiles, setPresetProfiles] = useState<PresetProfiles>(
    readStoredPresetProfiles,
  )
  const [, setStats] = useState({ stt: 0, api: 0, p95: 0, tokens: 0, words: 0 })
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null)
  const [liveThroughput, setLiveThroughput] = useState<number | null>(null)
  const [speakingMessageId, setSpeakingMessageId] = useState<number | null>(null)
  // El umbral se calibra contra el ruido ambiente (3× la media móvil reciente).
  const bargeInRef = useRef({ armed: false, threshold: 0.08, lastCheck: 0 })
  const voicePlayerRef = useRef<HTMLAudioElement | null>(null)
  const voiceAudioContextRef = useRef<AudioContext | null>(null)
  const voiceMessageIdRef = useRef<number | null>(null)
  const [audioRuntime, setAudioRuntime] = useState<AudioRuntimeOptions>(
    initialBackendSession?.runtime.audio ?? DEFAULT_AUDIO_RUNTIME_OPTIONS,
  )
  const [transcriptionRuntime, setTranscriptionRuntime] =
    useState<TranscriptionRuntimeOptions>(
      initialBackendSession?.runtime.transcription ??
        DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS,
    )
  const [, setVoiceRuntime] = useState<VoiceRuntimeOptions>(
    (initialBackendSession?.runtime as { voice?: VoiceRuntimeOptions } | undefined)?.voice
      ?? DEFAULT_VOICE_RUNTIME_OPTIONS,
  )
  const [apiConnection, setApiConnection] = useState<ApiConnectionState>(
    initialBackendSession ? 'online' : 'connecting',
  )
  const [apiStatusText, setApiStatusText] = useState(() =>
    initialBackendSession
      ? formatBackendStatus(
          initialBackendSession.sessionId,
          initialBackendSession.conversationId,
        )
      : 'Conectando con API...',
  )
  const [backendSessionId, setBackendSessionId] = useState(
    initialBackendSession?.sessionId || '',
  )
  const [conversationId, setConversationId] = useState(
    initialBackendSession?.conversationId || '',
  )
  const [sessionsOpen, setSessionsOpen] = useState(false)
  const [lastConversation, setLastConversation] = useState<ConversationItem | null>(null)

  const endRef = useRef<HTMLDivElement | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const apiClientRef = useRef<AriaApiClient | null>(
    initialBackendSession?.client ?? null,
  )
  // Espejo reactivo del cliente para props (SessionDrawer): leer el ref en
  // render está prohibido por react-hooks/refs. El ref sigue siendo la
  // fuente para callbacks asíncronos que necesitan el valor más reciente.
  const [apiClient, setApiClient] = useState<AriaApiClient | null>(
    initialBackendSession?.client ?? null,
  )
  const sessionIdRef = useRef(initialBackendSession?.sessionId || '')
  const conversationIdRef = useRef(initialBackendSession?.conversationId || '')

  // Sesiones de trabajo (paquete 2): sincronización, apertura y nueva sesión
  const { syncSessionState, handleOpenConversation, handleNewSession } = useWorkspaceSessions({
    apiClientRef,
    sessionIdRef,
    conversationIdRef,
    setConversationId,
    setBackendSessionId,
    setMessages,
    setApiConnection,
    setApiStatusText,
    operatorLabel,
    activeMode: activeMode as never,
    resolveDynamicIdentifier,
  })
  const turnProcessingQueueRef = useRef(Promise.resolve())
  const presetPushTimersRef = useRef<number[]>([])

  const presetInstructions = useMemo(
    () => mergePresetInstructions(presetInstructionOverrides),
    [presetInstructionOverrides],
  )

  const effectivePresetInstructions = useMemo(() => {
    const next: PresetInstructions = { ...presetInstructions }

    for (const presetId of presetIds) {
      const profileInstruction = presetProfiles[presetId]?.aboutModel?.trim()
      if (profileInstruction) {
        next[presetId] = profileInstruction
      }
    }

    return next
  }, [presetInstructions, presetProfiles, presetIds])

  const modeInfos = useMemo(
    () =>
      MODE_INFOS.map((mode) => {
        const override = modeOverrides[mode.id]
        if (!override) {
          return mode
        }

        const resolvedIconKey = override.iconKey || mode.iconKey
        const resolvedIcon = MODE_ICON_MAP[resolvedIconKey] || mode.icon

        return {
          ...mode,
          ...override,
          iconKey: resolvedIconKey,
          icon: resolvedIcon,
          label: override.label || mode.label,
          subtitle: override.subtitle || mode.subtitle,
          lang: override.lang || mode.lang,
          badge: typeof override.badge === 'string' ? override.badge : mode.badge,
          accent: override.accent || mode.accent,
          disabled:
            typeof override.disabled === 'boolean'
              ? override.disabled
              : mode.disabled,
          promptOverride: override.promptOverride || '',
          linkedPreset: override.linkedPreset || mode.linkedPreset,
        }
      }),
    [modeOverrides],
  )

  const activeModeInfo = useMemo(
    () => modeInfos.find((m) => m.id === activeMode) ?? modeInfos[0],
    [activeMode, modeInfos],
  )

  useEffect(() => {
    setSharedPromptMode(activeMode)
  }, [activeMode])

  // Ajuste de estado DURANTE el render (patrón oficial de React): el lente
  // elegido fija el modo efectivo sin un effect→setState en cascada.
  const [lastFocusId, setLastFocusId] = useState(focusId)
  if (lastFocusId !== focusId) {
    setLastFocusId(focusId)
    setActiveMode(focusId === 'auto' ? 'general' : focusId)
  }

  useEffect(() => {
    try {
      window.localStorage.setItem(FOCUS_STORAGE_KEY, focusId)
    } catch {
      // Ignore localStorage write errors in restricted runtimes.
    }
  }, [focusId])

  useEffect(() => {
    const syncModeFromOverlay = (event: StorageEvent) => {
      if (
        event.key === MODE_STORAGE_KEY
        && event.newValue
        && MODE_INFOS.some((mode) => mode.id === event.newValue)
      ) {
        setActiveMode(event.newValue as ModeId)
      }

      // El HUD (otra ventana) también fija el FOCUS: adoptarlo aquí evita la
      // guerra de escrituras — si no, el focusId local ('auto') recalcula
      // activeMode='general' y pisa el lente que el operador eligió en el HUD.
      if (event.key === FOCUS_STORAGE_KEY && event.newValue) {
        const next = event.newValue.trim().toLowerCase()
        if (next === 'auto' || MODE_INFOS.some((mode) => mode.id === next)) {
          setFocusId(next as FocusId)
        }
      }
    }

    window.addEventListener('storage', syncModeFromOverlay)
    return () => window.removeEventListener('storage', syncModeFromOverlay)
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }

    try {
      window.localStorage.setItem(MODE_STORAGE_KEY, activeMode)
    } catch {
      // Ignore localStorage write errors in restricted runtimes.
    }
  }, [activeMode])

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }

    try {
      window.localStorage.setItem(PRESET_IDS_STORAGE_KEY, JSON.stringify(presetIds))
    } catch {
      // Ignore localStorage write errors in restricted runtimes.
    }
  }, [presetIds])

  // Misma técnica: si un preset deja de existir, se corrige al renderizar.
  const [lastPresetCheck, setLastPresetCheck] = useState({ preset, presetIds })
  if (lastPresetCheck.preset !== preset || lastPresetCheck.presetIds !== presetIds) {
    setLastPresetCheck({ preset, presetIds })
    if (!presetIds.includes(preset)) {
      setPreset(presetIds[0] ?? DEFAULT_PRESET_IDS[0])
    }
  }

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }

    try {
      window.localStorage.setItem(PRESET_STORAGE_KEY, preset)
    } catch {
      // Ignore localStorage write errors in restricted runtimes.
    }
  }, [preset])

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }

    try {
      window.localStorage.setItem(
        MODE_OVERRIDES_STORAGE_KEY,
        JSON.stringify(modeOverrides),
      )
    } catch {
      // Ignore localStorage write errors in restricted runtimes.
    }
  }, [modeOverrides])

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }

    try {
      window.localStorage.setItem(
        PRESET_INSTRUCTIONS_STORAGE_KEY,
        JSON.stringify(presetInstructionOverrides),
      )
    } catch {
      // Ignore localStorage write errors in restricted runtimes.
    }
  }, [presetInstructionOverrides])

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }

    try {
      window.localStorage.setItem(
        PRESET_PROFILES_STORAGE_KEY,
        JSON.stringify(presetProfiles),
      )
    } catch {
      // Ignore localStorage write errors in restricted runtimes.
    }
  }, [presetProfiles])


  const connectionLabel =
    apiConnection === 'online'
      ? 'ONLINE'
      : apiConnection === 'connecting'
        ? 'CONNECTING'
        : 'OFFLINE'

  const cognitiveState: CognitiveCoreState = listening
    ? 'listening'
    : speakingMessageId !== null
      ? 'speaking'
      : thinking
        ? 'thinking'
        : 'idle'
  const activeFocusAccent = activeModeInfo.accent === 'secondary'
    ? theme.secondary
    : activeModeInfo.accent === 'success'
      ? theme.success
      : activeModeInfo.accent === 'warning'
        ? theme.warning
        : activeModeInfo.accent === 'danger'
          ? theme.danger
          : theme.primary
  const clearPresetPushTimers = useCallback(() => {
    for (const timer of presetPushTimersRef.current) {
      window.clearTimeout(timer)
    }

    presetPushTimersRef.current = []
  }, [])

  const applyPresetSelection = useCallback((nextPresetId: string) => {
    if (!presetIds.includes(nextPresetId)) {
      return
    }

    const nextPreset = nextPresetId

    setPreset((currentPreset) => {
      if (currentPreset === nextPreset) {
        return currentPreset
      }

      clearPresetPushTimers()
      setPresetPushStatus('pushing')

      const pushedTimer = window.setTimeout(() => {
        setPresetPushStatus('pushed')
      }, 550)

      const idleTimer = window.setTimeout(() => {
        setPresetPushStatus('idle')
      }, 2350)

      presetPushTimersRef.current = [pushedTimer, idleTimer]
      return nextPreset
    })
  }, [clearPresetPushTimers, presetIds])

  useEffect(() => {
    return () => {
      clearPresetPushTimers()
    }
  }, [clearPresetPushTimers])


  const activateMode = useCallback(
    (nextModeId: ModeId) => {
      setFocusId(nextModeId)
      setActiveMode(nextModeId)

      const linkedPreset = modeInfos.find((mode) => mode.id === nextModeId)?.linkedPreset
      if (linkedPreset) {
        applyPresetSelection(linkedPreset)
      }
    },
    [applyPresetSelection, modeInfos],
  )

  const selectFocus = (nextFocus: FocusId) => {
    if (nextFocus === 'auto') {
      setFocusId('auto')
      setActiveMode('general')
      toast('Enfoque adaptativo · KIVA elige el registro', { accent: '#38bdf8' })
      return
    }

    activateMode(nextFocus)
    const lensLabel = FOCUS_OPTIONS.find((option) => option.id === nextFocus)?.label ?? nextFocus
    toast(`Lente fijada · ${lensLabel}`, { accent: FOCUS_ACCENTS[nextFocus] })
  }

  const liveAssistSource = sysAudio && micOn ? 'SYS + MIC' : sysAudio ? 'SYS' : micOn ? 'MIC' : '—'
  const liveAssistHeard = [...messages].reverse().find((m) => m.role === 'audio')?.content ?? ''
  const liveAssistNotes = proactiveEntries
    .filter((e) => !e.acted)
    .slice(-3)
    .map((e) => ({ text: e.murmur.text, kind: 'note' as const }))
  const showLiveAssist = (listening || thinking) && !showCommandPalette && !sessionsOpen && !showSettings && !showMemoryInspector
  const voiceStatus = speakingMessageId !== null
    ? 'SPEAKING'
    : listening
      ? 'LISTENING'
      : 'STANDBY'

  useEffect(() => {
    const handleCommandShortcut = (event: globalThis.KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setShowCommandPalette((open) => !open)
      }
    }

    window.addEventListener('keydown', handleCommandShortcut)
    return () => window.removeEventListener('keydown', handleCommandShortcut)
  }, [])

  // Seguimiento inteligente del fondo: solo cuando el usuario está cerca del
  // final (<96px). Lejos del fondo, un turno nuevo no roba el scroll.
  const nearFeedBottomRef = useRef(true)
  useEffect(() => {
    const scroller = endRef.current?.parentElement
    if (!scroller) return
    const onScroll = () => {
      nearFeedBottomRef.current =
        scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 96
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    onScroll()
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    if (!nearFeedBottomRef.current) return
    requestAnimationFrame(() => {
      endRef.current?.scrollIntoView({ behavior: 'instant' as ScrollBehavior, block: 'end' })
    })
  }, [messages])

  // Ambient reactor — the console's power-on hum, spun up by the core's state.
  useEffect(() => {
    if (soundOn && !booting && ambientReactorOn) startReactor()
    else stopReactor()
    return () => stopReactor()
  }, [soundOn, booting, ambientReactorOn])

  useEffect(() => {
    setReactorLevel(REACTOR_LEVEL[cognitiveState] ?? 0.12)
    setReactorVolume(ambientReactorVolume)
  }, [cognitiveState, ambientReactorVolume])

  // Panel open/close cues — one effect watching every surface.
  const anyPanel = sessionsOpen || showSettings || showMemoryInspector || showModePresetManager || proactiveOpen
  const prevAnyPanel = useRef(anyPanel)
  useEffect(() => {
    if (prevAnyPanel.current === anyPanel) return
    prevAnyPanel.current = anyPanel
    play(anyPanel ? 'open' : 'close')
  }, [anyPanel])


  // Captura de audio real (paquete 2): runtime de mic/SYS/analyser vive en el
  // hook; el pipeline STT→prompt queda aquí vía onTurnCaptured.
  const { startRealAudioListening, releaseCaptureRuntime } = useAudioCapture({
    micOn,
    sysAudio,
    setMicOn,
    setSysAudio,
    audioRuntime,
    setApiStatusText,
    setAudioAmplitude,
    isKivaSpeaking: () => speakingMessageId !== null,
    onVoiceBargeIn: (flankAt: number) => {
      // Barge-in: cortar TTS (activo + pendientes + síntesis en vuelo) y
      // pasar el CognitiveCore a LISTENING al instante.
      const stopStartedAt = performance.now()
      sentenceTTSRef.current?.stop()
      setSpeakingMessageId(null)
      setListening(true)
      // Latencia real de barge-in: el claim <100ms queda medido (tick de
      // 90ms de detección + ejecución del stop), no solo de diseño.
      const report = buildBargeInLatencyReport(flankAt, performance.now(), performance.now() - stopStartedAt, 90)
      console.info('[kiva:barge-in]', JSON.stringify(report))
    },
    onTurnCaptured: (turnBlob, signal) => {
  turnProcessingQueueRef.current = turnProcessingQueueRef.current
    .then(async () => {
      if (!transcriptionRuntime.enabled) {
        setApiStatusText('Transcripcion deshabilitada en configuracion.')
        return
      }

      const sttStartedAt = performance.now()
      const waveBytes = await decodeBlobToWaveBytes(turnBlob, 16000)

      if (transcriptionRuntime.engine === 'BridgeSession') {
        const client = apiClientRef.current
        const sessionId = sessionIdRef.current
        if (!client || !sessionId) {
          throw new Error('No hay sesion activa para voz mediante el puente.')
        }

        const modeConversationId = await ensureModeConversation(
          client,
          sessionId,
          activeMode,
          operatorLabel,
        )
        if (modeConversationId && modeConversationId !== conversationIdRef.current) {
          conversationIdRef.current = modeConversationId
          setConversationId(modeConversationId)
        }
      }

      // BridgeSession usa la sesion capturada: es el camino rapido.
      // Si no esta disponible, cae al motor configurado (Whisper/API).
      const bridged =
        transcriptionRuntime.engine === 'BridgeSession'
          ? await transcribeWaveBytesWithBridge(waveBytes, sessionIdRef.current)
          : null

      const rawTranscript = bridged?.text || (await transcribeWaveBytes(waveBytes))
      const sttMs = Math.max(1, Math.round(performance.now() - sttStartedAt))

      setStats((prev) => ({
        ...prev,
        stt: sttMs,
      }))

      const transcript = normalizeTranscript(rawTranscript)
  if (voiceLatencyRef.current) voiceLatencyRef.current.sttDone = Date.now()
      if (!transcript) {
        return
      }

      addMessage({ role: 'audio', content: transcript, time: nowClock() })

      const bridgeReply = normalizeTranscript(bridged?.reply ?? '')
      if (bridgeReply) {
        addMessage({ role: 'ai', content: bridgeReply, time: nowClock(), focus: turnFocusRef.current ?? undefined })
        play('seal')
        setStats((prev) => ({
          ...prev,
          api: sttMs,
          tokens: prev.tokens + Math.max(1, Math.ceil(bridgeReply.length / 4)),
          words: prev.words + bridgeReply.trim().split(/\s+/).filter(Boolean).length,
        }))
        return
      }

      const promptPayload = buildFastManualPrompt(
        activeModeInfo,
        transcript,
        preset,
        effectivePresetInstructions,
        focusId,
      )
      if (!promptPayload) {
        return
      }

      await sendPromptWithBackend(
        promptPayload,
        buildFallbackReply(activeMode, transcript),
        signal,
      )
    })
    .catch((error) => {
      console.error(error)
    })

    },
  })

  // Función estable (useCallback): los handlers de escucha/barge-in la
  // invocan directamente, sin un ref que haya que publicar en un effect.
  const stopKivaVoice = useCallback(() => {
    const player = voicePlayerRef.current
    const audioContext = voiceAudioContextRef.current
    voicePlayerRef.current = null
    voiceAudioContextRef.current = null
    voiceMessageIdRef.current = null
    setSpeakingMessageId(null)
    // liberar la síntesis en vuelo del main (si la hay)
    void window.ariaDesktop?.voiceStop?.()

    if (audioContext) {
      void audioContext.close().catch(() => undefined)
    }

    if (!player) {
      return
    }

    try {
      player.pause()
    } catch {
      // Ignorar errores de pausa en reproductores ya cerrados.
    }

    try {
      URL.revokeObjectURL(player.src)
    } catch {
      // Ignorar.
    }
  }, [])

  const stopListening = () => {
    stopKivaVoice()
    abortRef.current?.abort()
    abortRef.current = null
    void releaseCaptureRuntime()
    setListening(false)
    setListeningSince(null)
    play('listen-off')
    streamingSTTRef.current?.stop('stopped')
    streamingSTTRef.current = null
    setPartialTranscript('')
  }

  const addMessage = (msg: Omit<ChatMessage, 'id'>) => {
    const id = Date.now() + Math.floor(Math.random() * 999)
    setMessages((prev) => [...prev, { ...msg, id }])
    return id
  }

  // Latencia real de la respuesta, visible en el inspector cognitivo del turno.
  const attachReplyMeta = (id: number | null, apiMs: number) => {
    if (!id) {
      return
    }
    setMessages((prev) =>
      prev.map((entry) =>
        entry.id === id && entry.role === 'ai'
          ? { ...entry, footprint: { ...entry.footprint, latencySeconds: apiMs / 1000 } }
          : entry,
      ),
    )
  }

  // Huella de memoria REAL del turno: tras consolidar, el estado del motor
  // (episódicos en L2) + la confianza REAL del interlocutor alimentan el
  // inspector cognitivo. Nada decorativo: son los números del gate.
  const attachMemoryFootprint = (id: number | null) => {
    if (!id) {
      return
    }
    void (async () => {
      try {
        const status = await window.ariaDesktop?.memoryStatus?.()
        const trust = OPERATOR_META[operatorLabel]?.trust
        setMessages((prev) =>
          prev.map((entry) =>
            entry.id === id && entry.role === 'ai'
              ? {
                  ...entry,
                  footprint: {
                    ...entry.footprint,
                    l2Count: status?.ok && status.data ? status.data.episodicActive : undefined,
                    l1Active: true,
                    trustScore: typeof trust === 'number' ? trust : undefined,
                  },
                }
              : entry,
          ),
        )
      } catch {
        // La memoria nunca rompe el chat.
      }
    })()
  }

  const appendMessageDelta = (id: number, delta: string) => {
    setMessages((prev) =>
      prev.map((entry) =>
        entry.id === id
          ? {
              ...entry,
              content: `${entry.content}${delta}`,
            }
          : entry,
      ),
    )
  }

  const replaceMessageContent = (id: number, content: string) => {
    setMessages((prev) =>
      prev.map((entry) =>
        entry.id === id
          ? {
              ...entry,
              content,
            }
          : entry,
      ),
    )
  }

  // Error de voz visible en la burbuja: una linea al final, sin tapar el texto.
  const appendVoiceError = useCallback((id: number, error: string) => {
    setMessages((prev) =>
      prev.map((entry) =>
        entry.id === id && !entry.content.includes('🔇')
          ? { ...entry, content: `${entry.content}\n\n🔇 Voz no disponible: ${error}` }
          : entry,
      ),
    )
  }, [setMessages])

  // Declarada antes de initializeBackend: ambos consumen la misma config.
  const [sessionAutoRecoverCfg, setSessionAutoRecoverCfg] = useState({ enabled: false, intervalSeconds: 30 })

  const initializeBackend = useCallback(async (forceRefresh = false) => {
    // Con OpenAiCompatible el puente 8010 es irrelevante: no bloquear el
    // indicador ni el chat esperando una sesion capturada que puede no existir.
    try {
      const runtime = await loadRuntimeConfig()
      setOperatorLabel(runtime.memory.active_operator)
      configureProactiveTenant(runtime.memory.active_operator)
      configureChatHistoryOperator(runtime.memory.active_operator)
      setSessionAutoRecoverCfg({
        enabled: runtime.sessionHealth?.autoRecover === true,
        intervalSeconds: runtime.sessionHealth?.checkIntervalSeconds ?? 30,
      })
      if (runtime.chat.provider === 'OpenAiCompatible') {
        const probe = await probeRuntimeChat()
        setApiConnection(probe.ok ? 'online' : 'offline')
        setApiStatusText(
          probe.ok
            ? `Chat · ${runtime.chat.model}`
            : `Chat no disponible: ${probe.error ?? 'sin respuesta'}`,
        )
        return probe.ok
      }
    } catch {
      // Si falla la lectura de runtime, seguir al flujo de puente.
    }

    const cached = getCachedBackendSession()

    if (!cached || forceRefresh) {
      setApiConnection('connecting')
      setApiStatusText('Conectando con API...')
    }

    try {
      const backend = await ensureBackendSession(forceRefresh)
      apiClientRef.current = backend.client
      setApiClient(backend.client)

      setAudioRuntime(backend.runtime.audio)
      setVoiceEngine(backend.runtime.voice?.engine ?? 'F5')
      setTranscriptionRuntime(backend.runtime.transcription)
      setOperatorLabel(backend.runtime.memory.active_operator)
      configureProactiveTenant(backend.runtime.memory.active_operator)
      configureChatHistoryOperator(backend.runtime.memory.active_operator)

      const targetMic = backend.runtime.audio.targetSource === 'Microphone'
      setSysAudio(!targetMic)
      setMicOn(targetMic)

      syncSessionState(backend.sessionId, backend.conversationId)
      setApiConnection('online')
      setApiStatusText(
        formatBackendStatus(backend.sessionId, backend.conversationId),
      )
      return true
    } catch {
      // El indicador debe reflejar el proveedor de chat ACTIVO: con
      // OpenAiCompatible el puente puede estar muerto y el chat sano.
      try {
        const runtime = await loadRuntimeConfig()
        if (runtime.chat.provider === 'OpenAiCompatible') {
          const probe = await probeRuntimeChat()
          setApiConnection(probe.ok ? 'online' : 'offline')
          setApiStatusText(
            probe.ok
              ? `Chat · ${runtime.chat.model}`
              : `Chat no disponible: ${probe.error ?? 'sin respuesta'}`,
          )
          return false
        }
      } catch {
        // seguimos con el estado de puente abajo
      }
      setApiConnection('offline')
      setApiStatusText('Backend no disponible. Fallback activo.')
      return false
    }
  }, [setAudioRuntime, setSessionAutoRecoverCfg, setTranscriptionRuntime, syncSessionState])

  useEffect(() => {
    // El arranque es trabajo asíncrono de I/O, no un setState sincrónico del
    // effect: se programa desde una tarea async y el efecto solo se suscribe.
    void (async () => {
      void initializeBackend()
    })()
  }, [initializeBackend])

  useEffect(() => {
    const client = apiClientRef.current
    if (!client || !backendSessionId) {
      // Pure web preview (no desktop bridge, no backend): mirror the reference
      // empty-state chrome with the sample chapter so the resume card renders.
      // The Electron runtime always has the bridge, so this never ships there.
      setLastConversation(isWebPreviewRuntime() ? webPreviewLastConversation() : null)
      return
    }

    let cancelled = false
    void client.listConversations(backendSessionId, {
      limit: 100,
      offset: 0,
      includeArchived: false,
      autoRecover: true,
    }).then((response) => {
      if (cancelled) return
      const recent = (response.items ?? [])
        .filter((item) => item.id !== conversationId)
        .filter((item) => conversationVisibleToOperator(item.id, operatorLabel))
        .sort((left, right) => {
          const leftTime = left.update_time ? Date.parse(left.update_time) : 0
          const rightTime = right.update_time ? Date.parse(right.update_time) : 0
          return rightTime - leftTime
        })[0]
      setLastConversation(recent ?? (isWebPreviewRuntime() ? webPreviewLastConversation() : null))
    }).catch(() => {
      if (!cancelled) setLastConversation(isWebPreviewRuntime() ? webPreviewLastConversation() : null)
    })

    return () => {
      cancelled = true
    }
  }, [backendSessionId, conversationId, operatorLabel])

  const recoverConversationAfterDeletion = async (
    client: AriaApiClient,
    sessionId: string,
  ) => {
    try {
      await client.recoverSession(sessionId, {
        require_backend_api: false,
      })
    } catch (error) {
      console.warn('[MainWindow] recoverSession fallo durante remediation conversation_deleted', error)
    }

    const created = await client.startNewConversation(sessionId, true)
    const recoveredConversationId =
      resolveDynamicIdentifier(created, ['conversation_id', 'conversationId', 'id'])
      || ''

    if (recoveredConversationId) {
      syncSessionState(sessionId, recoveredConversationId)
    }

    return true
  }

  const startListening = () => {
    if (listening) {
      stopListening()
      return
    }

    setListening(true)
    setListeningSince(Date.now())
    play('listen-on')

    // Streaming STT preview — VAD-chunked Whisper in the renderer for
    // real-time partial transcription in LiveAssist. The main pipeline
    // (turn-based Whisper, full quality) continues unchanged.
    const sttPreview = new StreamingSTT(
      async (wavBytes) => {
        try {
          const bridged = await transcribeWaveBytesWithBridge(wavBytes, sessionIdRef.current)
          if (bridged?.text) return normalizeTranscript(bridged.text)
        } catch { /* bridge not available */ }
        try {
          return normalizeTranscript(await transcribeWaveBytes(wavBytes))
        } catch { return '' }
      },
      {
        onPartial: (text) => setPartialTranscript(text),
        onEnd: () => setPartialTranscript(''),
      },
    )
    streamingSTTRef.current = sttPreview
    void sttPreview.start()

    const controller = new AbortController()
    abortRef.current = controller

    void (async () => {
      try {
        const started = await startRealAudioListening(controller.signal)
        if (!started) {
          setListening(false)
          setListeningSince(null)
          return
        }
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          console.error(error)
        }
      } finally {
        await releaseCaptureRuntime()

        if (abortRef.current === controller) {
          abortRef.current = null
          setListening(false)
          setListeningSince(null)
        }
      }
    })()
  }

  const handleOmnibarMicToggle = () => {
    const nextMicOn = !micOn
    setMicOn(nextMicOn)
    if (nextMicOn && !listening) {
      startListening()
    } else if (!nextMicOn && !sysAudio && listening) {
      stopListening()
    }
  }

  // Deliberadamente NO memoizado: un useCallback congelaría abortRef antes de
  // las escrituras de los handlers de escucha (react-hooks/immutability).
  // La suscripción única recibe el handler vigente vía ref publicada en effect.
  // Aplica SOLO operadores confirmados por main (autoridad de sesión). Se
  // llama desde el resultado de setOperator y desde el evento
  // aria:operator-changed que main difunde a consola y HUD.
  const lastConfirmedOperatorRef = useRef(operatorLabel)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const applyConfirmedOperator = (confirmed: string) => {
    if (lastConfirmedOperatorRef.current === confirmed) return
    lastConfirmedOperatorRef.current = confirmed
    // Operaciones en vuelo del operador saliente: stream, TTS y escucha se
    // abortan ANTES de mostrar el contexto del nuevo interlocutor.
    const activeStreamId = (window as unknown as Record<string, unknown>).__activeChatStreamId as string | undefined
    if (activeStreamId) void window.ariaDesktop?.chatStreamAbort?.(activeStreamId)
    abortRef.current?.abort()
    abortRef.current = null
    sentenceTTSRef.current?.stop()
    stopKivaVoice()
    void window.ariaDesktop?.voiceStop?.()
    stopListening()
    // L0 nunca cruza tenants. L1 se conserva por operador en backend; la
    // nueva sesión visible empieza limpia para evitar fugas en la UI.
    setMessages([])
    conversationIdRef.current = ''
    setConversationId('')
    setThinking(false)
    setLiveThroughput(null)
    setSpeakingMessageId(null)
    setOperatorLabel(confirmed)
    setCapture(null)
    // El log proactivo también es por-tenant: los murmullos y recordatorios
    // del planner del operador saliente no cruzan al nuevo.
    configureProactiveTenant(confirmed)
    // El historial L0 del proveedor también es por-operador (revisión A4).
    configureChatHistoryOperator(confirmed)
    play('toggle')
    toast(
      `Interlocutor · ${confirmed === 'owner' ? 'OWNER' : confirmed === 'mateo' ? 'FAMILY · MATEO' : 'STRANGER'}`,
      { accent: confirmed === 'owner' ? '#38bdf8' : confirmed === 'mateo' ? '#10b981' : '#f59e0b' },
    )
  }

  // Limpieza al desmontar: se registra DESPUÉS de todas las escrituras de
  // abortRef para que el compilador no congele el ref antes de esas escrituras.
  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      void releaseCaptureRuntime()
    }
  }, [releaseCaptureRuntime])

  // Verificación real del dueño: main responde needsOwnerAuth (elevación con
  // PIN existente) o needsOwnerSetup (el dueño sale de owner sin PIN definido:
  // define el PIN y el cambio solicitado se completa solo, pendingOperator).
  const [ownerAuth, setOwnerAuth] = useState<{ open: boolean; setup: boolean; busy: boolean; error: string | null; pendingOperator: string | null }>({
    open: false,
    setup: false,
    busy: false,
    error: null,
    pendingOperator: null,
  })

  const submitOwnerPin = (pin: string) => {
    setOwnerAuth((prev) => ({ ...prev, busy: true, error: null }))
    void (async () => {
      const result = await window.ariaDesktop?.ownerVerify?.({ pin, setup: ownerAuth.setup })
      if (result?.ok && result.operator) {
        applyConfirmedOperator(result.operator)
        // El dueño definió su PIN para abandonar owner: completar el cambio
        // que pidió originalmente (revisión PASO 0, sin fricción).
        const pending = ownerAuth.pendingOperator
        if (pending && pending !== 'owner') {
          const retry = await window.ariaDesktop?.setOperator?.(pending)
          if (retry?.ok && retry.operator) {
            setOwnerAuth({ open: false, setup: false, busy: false, error: null, pendingOperator: null })
            applyConfirmedOperator(retry.operator)
            return
          }
          setOwnerAuth({ open: false, setup: false, busy: false, error: null, pendingOperator: null })
          toast(retry?.error || 'PIN definido; repite el cambio de operador.', { tone: 'warn', accent: '#f59e0b' })
          return
        }
        setOwnerAuth({ open: false, setup: false, busy: false, error: null, pendingOperator: null })
        return
      }
      // SIN rama que ofrezca setup desde un operador secundario: main lo
      // rechazaría siempre (revisión PASO 0) — se muestra el error tal cual.
      setOwnerAuth((prev) => ({ ...prev, busy: false, error: result?.error || 'PIN incorrecto.' }))
    })().catch(() => {
      setOwnerAuth((prev) => ({ ...prev, busy: false, error: 'No se pudo verificar con el proceso principal.' }))
    })
  }

  const handleOperatorChange = (operator: string) => {
    const nextOperator = operator.trim() || 'owner'
    // La UI JAMÁS cambia el operador antes de la confirmación de main: si el
    // dueño cancela el PIN, label, L0 y permisos quedan intactos.
    void (async () => {
      const result = await window.ariaDesktop?.setOperator?.(nextOperator)
      if (!result?.ok) {
        if (result?.needsOwnerAuth) {
          // Elevación con credencial existente: verificar.
          setOwnerAuth({ open: true, setup: false, busy: false, error: null, pendingOperator: null })
          return
        }
        if (result?.needsOwnerSetup) {
          // El dueño sale de owner sin PIN: definirlo AHORA y completar el
          // cambio automáticamente (pendingOperator).
          setOwnerAuth({ open: true, setup: true, busy: false, error: null, pendingOperator: nextOperator })
          return
        }
        toast(result?.error || 'No se pudo cambiar el operador.', { tone: 'warn', accent: '#f59e0b' })
        return
      }
      if (result.operator) applyConfirmedOperator(result.operator)
    })().catch(() => {
      toast('No se pudo guardar el operador en runtime.', { tone: 'warn', accent: '#f59e0b' })
    })
  }

  // Sincronía con la autoridad de sesión: main difunde el operador
  // confirmado a TODAS las ventanas (consola y HUD).
  // Suscripción única: el handler más reciente se publica en un ref desde un
  // effect (nunca durante render), evitando re-suscribir en cada render.
  const applyConfirmedOperatorRef = useRef(applyConfirmedOperator)
  useEffect(() => {
    applyConfirmedOperatorRef.current = applyConfirmedOperator
  }, [applyConfirmedOperator])

  useEffect(() => {
    const unsubscribe = window.ariaDesktop?.onOperatorChanged?.((ev) => {
      applyConfirmedOperatorRef.current(ev.operator)
    })
    return () => unsubscribe?.()
  }, [])

  const sendManualMessage = () => {
    const clean = inputText.trim()
    if (!clean) {
      return
    }

    addMessage({ role: 'audio', content: clean, time: nowClock() })
    setInputText('')
    play('send')

    // AUTO: detecta el dominio del texto y enruta al lente correspondiente.
    // El pill FOCUS ya muestra el lente detectado (display-only); aquí el
    // detectado afecta el prompt real, igual que en el mock.
    const effectiveMode = focusId === 'auto' && inputText.trim()
      ? detectDomain(clean)
      : activeMode
    const effectiveModeInfo = modeInfos.find((m) => m.id === effectiveMode) ?? activeModeInfo
    // Snapshot del sello de enfoque para la respuesta de este turno.
    turnFocusRef.current = {
      modeId: effectiveMode as TurnFocus['modeId'],
      auto: focusId === 'auto',
      shifted: focusId === 'auto' && effectiveMode !== lastDetectedModeRef.current,
    }
    lastDetectedModeRef.current = effectiveMode
    setLastEffectiveMode(effectiveMode)
    const promptPayload = buildFastManualPrompt(
      effectiveModeInfo,
      clean,
      preset,
      effectivePresetInstructions,
      focusId,
    )
    if (!promptPayload) {
      return
    }

    const fallback = buildFallbackReply(effectiveMode, clean)
    // La captura adjunta viaja SOLO en este turno y se retira al enviarlo.
    void sendPromptWithBackend(promptPayload, fallback, undefined, true, capture ?? undefined)
    setCapture(null)
  }


  const exportConversation = (format: 'JSON' | 'CSV' | 'TXT') => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const baseName = `kiva-conversation-${stamp}`

    if (format === 'JSON') {
      downloadTextFile(
        `${baseName}.json`,
        JSON.stringify({
          exportedAt: new Date().toISOString(),
          sessionId: sessionIdRef.current || backendSessionId,
          conversationId: conversationIdRef.current || conversationId,
          mode: activeMode,
          operator: operatorLabel,
          messages,
        }, null, 2),
        'application/json;charset=utf-8',
      )
      return
    }

    if (format === 'CSV') {
      const rows = [
        ['id', 'role', 'time', 'content'],
        ...messages.map((msg) => [String(msg.id), msg.role, msg.time, msg.content]),
      ]
      downloadTextFile(
        `${baseName}.csv`,
        rows.map((row) => row.map(toCsvCell).join('\n')).join('\n'),
        'text/csv;charset=utf-8',
      )
      return
    }

    downloadTextFile(
      `${baseName}.txt`,
      messages.map((msg) => `[${msg.time}] ${msg.role.toUpperCase()}: ${msg.content}`).join('\n\n'),
      'text/plain;charset=utf-8',
    )
  }


  // Fallo REAL del enlace: apiConnection offline enciende la banda de alerta de
  // la consola (la misma señal que ya consume el HUD). Sin inyección demo.
  const [lastConnection, setLastConnection] = useState({
    connection: apiConnection,
    statusText: apiStatusText,
  })
  const [errorCueToken, setErrorCueToken] = useState(0)
  if (lastConnection.connection !== apiConnection || lastConnection.statusText !== apiStatusText) {
    const wasOffline = lastConnection.connection === 'offline'
    setLastConnection({ connection: apiConnection, statusText: apiStatusText })
    if (apiConnection === 'offline' && !wasOffline) {
      setFault({ kind: 'uplink', severity: 'down', message: apiStatusText, action: '' })
      setErrorCueToken((token) => token + 1)
    } else if (apiConnection === 'online') {
      setFault(null)
      setFaultRecovering(false)
    }
  }
  // La señal sonora sigue siendo un efecto (nunca se reproduce en render).
  useEffect(() => {
    if (errorCueToken > 0) play('error')
  }, [errorCueToken])

  // Recuperación REAL: re-inicializa el puente/backend y reporta el resultado.
  const recoverFault = () => {
    if (faultRecovering) return
    setFaultRecovering(true)
    void initializeBackend(true)
      .then((ready) => {
        setFaultRecovering(false)
        if (ready) {
          setFault(null)
          toast('Enlace restablecido', { tone: 'ok' })
        } else {
          toast('El enlace sigue caído', { tone: 'warn' })
        }
      })
      .catch(() => {
        setFaultRecovering(false)
        toast('No se pudo restablecer el enlace', { tone: 'warn' })
      })
  }

  // Recuperación AUTOMÁTICA de sesión (FASE 2.6): con fault activo y
  // sessionAutoRecover habilitado en Settings › SESSION HEALTH, dispara
  // recoverFault tras el intervalo configurado.
  useSessionAutoRecover({
    fault,
    autoRecover: sessionAutoRecoverCfg.enabled,
    intervalSeconds: sessionAutoRecoverCfg.intervalSeconds,
    recovering: faultRecovering,
    onRecover: recoverFault,
  })

  // Barge-in: si el usuario habla mientras KIVA reproduce audio, detener el TTS.
  useEffect(() => {
    if (!speakingMessageId || !audioAmplitude) return
    if (audioAmplitude > bargeInRef.current.threshold) {
      stopKivaVoice()
      sentenceTTSRef.current?.stop()
      // el barge-in también libera la síntesis en vuelo del main
      void window.ariaDesktop?.voiceStop?.()
    }
  }, [audioAmplitude, listening, speakingMessageId, stopKivaVoice])

  const speakWithKivaVoice = useCallback(async (text: string, messageId?: number) => {
    try {
      const runtime = await loadRuntimeConfig()
      if (!runtime.voice.enabled) {
        return
      }

      stopKivaVoice()

      const result = await synthesizeVoiceReply({ text })
      if (!result.ok || !result.audioBase64) {
        // Error visible en la burbuja en vez de silencio: el usuario sabe que
        // la voz fallo y por que (timeout, cola, servicio caido).
        if (messageId !== undefined && result.error) {
          appendVoiceError(messageId, result.error)
        }
        return
      }

      const binary = atob(result.audioBase64)
      const bytes = new Uint8Array(binary.length)
      for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index)
      }

      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' })
      const url = URL.createObjectURL(blob)
      const player = new Audio(url)
      const requestedVolume = Math.min(2, Math.max(0.1, runtime.voice.volume || 1.0))
      // HTMLAudioElement.volume solo admite 0..1. Para conservar el rango de
      // Settings hasta 2.0 usamos GainNode cuando se solicita amplificación,
      // con fallback seguro a volumen 1 si Web Audio no está disponible.
      player.volume = Math.min(1, requestedVolume)
      if (requestedVolume > 1 && typeof AudioContext !== 'undefined') {
        try {
          const audioContext = new AudioContext()
          const source = audioContext.createMediaElementSource(player)
          const gain = audioContext.createGain()
          gain.gain.value = requestedVolume
          source.connect(gain)
          gain.connect(audioContext.destination)
          voiceAudioContextRef.current = audioContext
          await audioContext.resume()
        } catch {
          voiceAudioContextRef.current = null
          player.volume = 1
        }
      }
      voicePlayerRef.current = player
      voiceMessageIdRef.current = messageId ?? null
      setSpeakingMessageId(messageId ?? null)
      player.onended = () => {
        if (voicePlayerRef.current === player) {
          voicePlayerRef.current = null
          voiceMessageIdRef.current = null
          setSpeakingMessageId(null)
        }

        const audioContext = voiceAudioContextRef.current
        voiceAudioContextRef.current = null
        if (audioContext) void audioContext.close().catch(() => undefined)
        URL.revokeObjectURL(url)
      }
      if (voiceLatencyRef.current && !voiceLatencyRef.current.firstAudio) {
        voiceLatencyRef.current.firstAudio = Date.now()
      }
      player.onerror = () => {
        if (voicePlayerRef.current === player) {
          voicePlayerRef.current = null
          voiceMessageIdRef.current = null
          setSpeakingMessageId(null)
        }

        const audioContext = voiceAudioContextRef.current
        voiceAudioContextRef.current = null
        if (audioContext) void audioContext.close().catch(() => undefined)
        URL.revokeObjectURL(url)
      }
      await player.play()
    } catch (error) {
      stopKivaVoice()
      // La voz nunca rompe el chat; los errores de reproducción sí quedan
      // visibles en el turno para poder diagnosticar autoplay o dispositivo.
      if (messageId !== undefined) {
        appendVoiceError(messageId, error instanceof Error ? error.message : String(error))
      }
    }
  }, [appendVoiceError, stopKivaVoice])

  // Ciclo del turno extraído a lib/turnStream.ts (contrato en
  // docs/turn-stream-contract.md): la lógica es framework-agnostic y
  // testeada; este hook SOLO cablea el estado del componente.
  const { sendPromptWithBackend } = useTurnStream({
    loadRuntimeConfig,
    activeMode,
    operatorLabel,
    turnFocus: () => turnFocusRef.current ?? undefined,
    addMessage,
    appendMessageDelta,
    replaceMessageContent,
    attachReplyMeta,
    attachMemoryFootprint,
    setThinking,
    setLiveThroughput,
    setLastLatencyMs,
    setStats,
    setTurnStats,
    setApiConnection,
    setApiStatusText,
    setSpeakingMessageId,
    setConversationId,
    conversationIdRef,
    sentenceTTSRef,
    synthesizeVoiceReply,
    speakWithKivaVoice,
    apiClientRef,
    sessionIdRef,
    initializeBackend,
    checkBackendSessionHealth,
    recoverConversationAfterDeletion,
  })

  const handleRuntimeSaved = useCallback((runtime: RuntimeConfigResult) => {
    resetCachedBackendSession()

    // S4: el auto-recover sigue la config GUARDADA, no solo la de arranque.
    setSessionAutoRecoverCfg({
      enabled: runtime.sessionHealth?.autoRecover === true,
      intervalSeconds: runtime.sessionHealth?.checkIntervalSeconds ?? 30,
    })

    setAudioRuntime(runtime.audio)
    setTranscriptionRuntime(runtime.transcription)
    setVoiceRuntime(runtime.voice)

    const targetMic = runtime.audio.targetSource === 'Microphone'
    setSysAudio(!targetMic)
    setMicOn(targetMic)

    void initializeBackend(true)
  }, [initializeBackend, setAudioRuntime, setSessionAutoRecoverCfg, setTranscriptionRuntime, setVoiceRuntime])

  const handleModeOverrideSave = useCallback(
    (
      modeId: string,
      payload: {
        label: string
        subtitle: string
        lang: 'ES' | 'EN'
        badge?: string
        disabled: boolean
        promptOverride: string
        iconKey: ModeIconKey
        accent: ModeAccent
        linkedPreset?: PresetId
      },
    ) => {
      if (!MODE_INFOS.some((mode) => mode.id === modeId)) {
        return
      }

      const typedModeId = modeId as ModeId
      setModeOverrides((prev) => ({
        ...prev,
        [typedModeId]: {
          ...(prev[typedModeId] || {}),
          label: payload.label,
          subtitle: payload.subtitle,
          lang: payload.lang,
          badge: payload.badge,
          disabled: payload.disabled,
          promptOverride: payload.promptOverride,
          iconKey: payload.iconKey,
          accent: payload.accent,
          linkedPreset: payload.linkedPreset,
        },
      }))

      if (payload.disabled && activeMode === typedModeId) {
        activateMode('interview')
      }
    },
    [activeMode, activateMode, setModeOverrides],
  )

  const handlePresetInstructionSave = useCallback((presetId: string, instructions: string) => {
    if (!presetIds.includes(presetId)) {
      return
    }

    setPresetInstructionOverrides((prev) => ({
      ...prev,
      [presetId]: instructions,
    }))
    setPresetProfiles((prev) => ({
      ...prev,
      [presetId]: {
        ...(prev[presetId] ?? FALLBACK_PRESET_PROFILE),
        aboutModel: instructions,
      },
    }))
  }, [presetIds, setPresetInstructionOverrides, setPresetProfiles])

  const handlePresetProfileSave = useCallback(
    (
      presetId: string,
      payload: {
        userName: string
        roleUser: string
        aboutUser: string
        aboutModel: string
        personalityType: string
        traits: {
          warm: TraitLevel
          enthusiastic: TraitLevel
          scannable: TraitLevel
          emoji: TraitLevel
        }
      },
    ) => {
      if (!presetIds.includes(presetId)) {
        return
      }

      setPresetProfiles((prev) => ({
        ...prev,
        [presetId]: {
          ...(prev[presetId] ?? FALLBACK_PRESET_PROFILE),
          userName: payload.userName,
          roleUser: payload.roleUser,
          aboutUser: payload.aboutUser,
          aboutModel: payload.aboutModel,
          personalityType: payload.personalityType,
          traits: payload.traits,
        },
      }))

      setPresetInstructionOverrides((prev) => ({
        ...prev,
        [presetId]: payload.aboutModel,
      }))
    },
    [presetIds, setPresetInstructionOverrides, setPresetProfiles],
  )

  const handlePresetCreate = useCallback(
    (presetId: string, profile: PresetProfile) => {
      const cleanId = presetId.trim()
      if (!cleanId) {
        return
      }

      setPresetIds((prev) => {
        if (prev.includes(cleanId)) {
          return prev
        }

        return [...prev, cleanId]
      })

      setPresetProfiles((prev) => ({
        ...prev,
        [cleanId]: profile,
      }))

      setPresetInstructionOverrides((prev) => ({
        ...prev,
        [cleanId]: profile.aboutModel,
      }))

      setPreset(cleanId)
      window.localStorage.setItem(PRESET_STORAGE_KEY, cleanId)
    },
    [setPresetInstructionOverrides, setPresetProfiles],
  )

  const handlePresetDelete = useCallback(
    (presetId: string) => {
      if (!presetIds.includes(presetId) || presetIds.length <= 1) {
        return
      }

      const nextPresetIds = presetIds.filter((id) => id !== presetId)
      setPresetIds(nextPresetIds)

      setPresetProfiles((prev) => {
        const next = { ...prev }
        delete next[presetId]
        return next
      })

      setPresetInstructionOverrides((prev) => {
        const next = { ...prev }
        delete next[presetId]
        return next
      })

      if (preset === presetId) {
        applyPresetSelection(nextPresetIds[0])
      }
    },
    [applyPresetSelection, preset, presetIds, setPresetInstructionOverrides, setPresetProfiles],
  )

  const commandPaletteCommands: KivaCommand[] = (() => {
    const focusCommands: KivaCommand[] = FOCUS_OPTIONS.map((option) => ({
      id: `focus-${option.id}`,
      label: `Lente: ${option.label}`,
      group: 'Enfoque',
      keywords: 'focus directiva registro',
      active: focusId === option.id,
      run: () => selectFocus(option.id),
    }))

    return [
      { id: 'nav-sessions', label: 'Abrir sesiones', group: 'Navegación', keywords: 'timeline historial drawer', run: () => setSessionsOpen(true) },
      { id: 'nav-memory', label: 'Inspeccionar memoria HOCMA', group: 'Navegación', keywords: 'l2 l1 ledger retrieval', run: () => setShowMemoryInspector(true) },
      { id: 'nav-settings', label: 'Abrir configuración del sistema', group: 'Navegación', keywords: 'runtime voz audio tema', run: () => setShowSettings(true) },
      { id: 'nav-focus-manager', label: 'Gestionar lentes de enfoque', group: 'Navegación', keywords: 'presets focus directives', run: () => { setManagerTab('modes'); setShowModePresetManager(true) } },
      { id: 'export-json', label: 'Exportar conversación · JSON', group: 'Sistema', keywords: 'exportar descargar json', run: () => exportConversation('JSON') },
      { id: 'export-csv', label: 'Exportar conversación · CSV', group: 'Sistema', keywords: 'exportar descargar csv', run: () => exportConversation('CSV') },
      { id: 'export-txt', label: 'Exportar conversación · TXT', group: 'Sistema', keywords: 'exportar descargar txt', run: () => exportConversation('TXT') },
      ...focusCommands,
      { id: 'session-new', label: 'Nueva sesión', group: 'Sesión', keywords: 'limpiar l0 l1 timeline', run: () => { void handleNewSession() } },
      { id: 'nav-proactive', label: 'Centro proactivo de KIVA', group: 'Navegación', keywords: 'murmullos observaciones radar log historial', run: () => setProactiveOpen(true) },
      { id: 'session-listen', label: listening ? 'Detener escucha' : 'Iniciar escucha', group: 'Sesión', keywords: 'stt microphone audio', active: listening, run: startListening },
      { id: 'session-composer', label: 'Enfocar omnibar', group: 'Sesión', keywords: 'prompt escribir', hint: 'Enter', run: () => window.setTimeout(() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Directriz para KIVA"]')?.focus(), 0) },
      { id: 'operator-owner', label: 'Operador: owner', group: 'Interlocutor', keywords: 'creator tenant', active: operatorLabel === 'owner', run: () => handleOperatorChange('owner') },
      { id: 'operator-mateo', label: 'Operador: family: Mateo', group: 'Interlocutor', keywords: 'familia tenant', active: operatorLabel === 'mateo', run: () => handleOperatorChange('mateo') },
      { id: 'operator-stranger', label: 'Operador: stranger', group: 'Interlocutor', keywords: 'externo tenant', active: operatorLabel === 'stranger', run: () => handleOperatorChange('stranger') },
      { id: 'vision-capture', label: 'Ver mi pantalla (visión)', group: 'Diagnóstico', keywords: 'pantalla vision screenshot ver capture', accent: '#38bdf8', run: () => setCaptureConsentOpen(true) },
      { id: 'diag-recover', label: 'Restablecer subsistema en fallo', group: 'Diagnóstico', keywords: 'recuperar reconectar reintentar recover enlace', accent: '#10b981', run: recoverFault },
      { id: 'overlay', label: 'Abrir vista overlay', group: 'Sistema', keywords: 'hud flotante', run: onSwitchToOverlay },
    ]
  })()

  return (
    <div
      data-testid="kiva-console"
      className="relative flex h-full min-h-0 flex-col overflow-hidden"
      style={{ backgroundColor: theme.bgDeep }}
    >
      <div className="app-ground pointer-events-none fixed inset-0" />
      <ConsoleAmbientField
        state={cognitiveState}
        active={messages.length > 0}
        latencyMs={lastLatencyMs}
        throughput={liveThroughput}
        fault={fault}
        intensity={ambientFieldIntensity}
        coherence={sessionCoherence}
      />
      <ReferenceStatusBar
        focusId={focusId}
        focusLabel={focusId === 'auto' ? (inputText.trim() && detectDomain(inputText) !== 'general' ? activeModeInfo.label : 'Libre') : activeModeInfo.label}
        effectiveModeId={lastEffectiveMode}
        focusOptions={FOCUS_OPTIONS.map((option) => option.id === 'auto' ? { ...option, label: 'AUTO-DETECT' } : option)}
        onFocusChange={(value) => selectFocus(value as FocusId)}
        operatorLabel={operatorLabel}
        onOperatorChange={handleOperatorChange}
        voiceStatus={voiceStatus}
        connectionLabel={connectionLabel}
        connectionTitle={apiStatusText}
        onToggleTheme={() => {
          const nextDark = theme.id === 'core-obsidian'
          setThemeId(nextDark ? 'porcelain' : 'core-obsidian')
          toast(nextDark ? 'Tema Daylight' : 'Tema Obsidian')
        }}
        onOpenSessions={() => setSessionsOpen(true)}
        onOpenModes={() => {
          setManagerTab('modes')
          setShowModePresetManager(true)
        }}
        onOpenSettings={() => setShowSettings(true)}
        onOpenOverlay={onSwitchToOverlay}
        onOpenProactive={() => setProactiveOpen(true)}

        soundOn={soundOn}
        onToggleSound={() => setSoundOn(toggleSoundCues())}
        pendingCount={proactiveEntries.filter((entry) => !entry.acted).length}
        compactCore={messages.length > 0}
      />

      {/* Left-edge tactical handle — discoverable grip that reveals the session drawer */}
      <button
        onClick={() => setSessionsOpen(true)}
        onMouseEnter={() => setSessionsOpen(true)}
        className="group fixed top-1/2 left-0 z-20 flex h-24 w-3 -translate-y-1/2 items-center justify-center"
        aria-label="Open sessions"
        title="Sessions — hover or click"
      >
        <span className="h-10 w-[3px] rounded-full bg-hairline-strong transition-all duration-300 group-hover:h-16 group-hover:bg-sky-core/70" />
      </button>

      <main className="relative min-h-0 flex-1 overflow-hidden">
        <ConversationFeed
          messages={messages}
          focusId={focusId}
          lastConversation={lastConversation
            ? {
                id: lastConversation.id,
                title: lastConversation.title,
                updateTime: lastConversation.update_time,
                turns: lastConversation.turns,
              }
            : null}
          onOpenConversation={lastConversation?.id === 'web-preview-last-chapter'
            ? undefined
            : (nextConversationId) => { void handleOpenConversation(nextConversationId) }}
          onSeedPrompt={(prompt) => {
            setInputText(prompt)
            window.setTimeout(() => {
              document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Directriz para KIVA"]')?.focus()
            }, 0)
          }}
          onStartListening={startListening}
          thinking={thinking}
          listening={listening}
          speaking={speakingMessageId !== null}
          amplitude={audioAmplitude}
          operatorLabel={operatorLabel}
          effectiveModeId={lastEffectiveMode}
          copilotLive={showLiveAssist}
          sysAudio={sysAudio}
          micOn={micOn}
          endRef={endRef}
        />
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-30 flex justify-center px-4">
          <div className="pointer-events-auto relative w-full max-w-2xl">
            <TacticalOmnibar
              value={inputText}
              onChange={setInputText}
              onSubmit={handleOmniSubmit}
              processing={thinking}
              listening={listening}
              speaking={speakingMessageId !== null}
              listeningSince={listeningSince}
              amplitude={audioAmplitude}
              sysAudio={sysAudio}
              micOn={micOn}
              onToggleSystemAudio={() => setSysAudio((prev) => !prev)}
              onToggleMic={handleOmnibarMicToggle}
              onToggleListening={startListening}
              onSetSource={(nextSysAudio, nextMicOn) => {
                setSysAudio(nextSysAudio)
                setMicOn(nextMicOn)
              }}
              onOpenPalette={() => setShowCommandPalette(true)}
              capturePreview={capture}
              onAttachCapture={() => setCaptureConsentOpen(true)}
              onRemoveCapture={() => setCapture(null)}
              operatorLabel={operatorLabel}
              onOperatorChange={handleOperatorChange}
              focusLabel={omniLens.label}
              focusAccent={omniLens.accent}
              isAuto={focusId === 'auto'}
              placeholder={FOCUS_PLACEHOLDER[focusId === 'auto' ? 'auto' : focusId] ?? 'Consulta al gemelo cognitivo…'}
            />
          </div>
        </div>
      </main>

      {booting ? (
        <BootSequence
          lines={[
            { t: 'INIT', label: 'Cognitive core', ok: 'ONLINE' },
            { t: 'MOUNT', label: 'HOCMA · memoria', ok: backendSessionId ? 'ACTIVE' : 'OFFLINE' },
            { t: 'GATE', label: 'Aislamiento dual-tenant', ok: operatorLabel === 'owner' ? 'SEALED' : operatorLabel.toUpperCase() },
            { t: 'VOICE', label: 'TTS / STT', ok: areSoundCuesEnabled() ? 'LOCAL' : 'MUTED' },
            { t: 'GRAPH', label: 'Backend', ok: apiConnection === 'online' ? 'ONLINE' : apiConnection === 'connecting' ? '...' : 'OFFLINE' },
          ]}
          onDone={() => {
            setBooting(false)
            try {
              window.sessionStorage.setItem('kiva-booted', '1')
            } catch {
              /* storage unavailable */
            }
          }}
        />
      ) : null}
      {!booting && !welcomed ? (
        <Welcome
          onClose={() => {
            setWelcomed(true)
            try {
              window.localStorage.setItem('kiva-welcomed', '1')
            } catch {
              /* storage unavailable */
            }
          }}
        />
      ) : null}
      {welcomed && !booting && !coached ? (
        <CoachMarks
          onDone={() => {
            setCoached(true)
            try {
              window.localStorage.setItem('kiva-coached', '1')
            } catch {
              /* storage unavailable */
            }
          }}
        />
      ) : null}
      <AmbientMurmur
        active={!booting && welcomed && !listening && !thinking && messages.length === 0 && ambientMurmursOn && !fault && operatorLabel === 'owner'}
        murmurs={composeMurmurs({
          hasLastConversation: !!lastConversation,
          lastConversationTitle: lastConversation?.title,
          operatorLabel,
          apiConnection,
          backendSessionId,
          proactiveCount: 0,
        })}
        onSeed={(text) => {
          setInputText(text)
          window.setTimeout(() => {
            document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Directriz para KIVA"]')?.focus()
          }, 0)
        }}
      />
      {showLiveAssist ? (
        <LiveAssist
          listening={listening}
          thinking={thinking}
          lensAccent={omniLens.accent}
          lensLabel={omniLens.label}
          lensListen={omniLens.listen}
          source={liveAssistSource}
          heard={partialTranscript || liveAssistHeard}
          notes={liveAssistNotes}
          onUse={(text) => {
            setInputText(text)
            window.setTimeout(() => {
              document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Directriz para KIVA"]')?.focus()
            }, 0)
          }}
          onDismiss={stopListening}
        />
      ) : null}
      <Toaster />
      {fault ? (
        <SystemAlert
          fault={fault}
          recovering={faultRecovering}
          onRecover={recoverFault}
          onDismiss={() => setFault(null)}
        />
      ) : null}
      {thinking && !listening ? (
        <ThinkingCue
          reason={focusId === 'auto' ? CUE_REASON[lastEffectiveMode] ?? CUE_REASON.general : `aplico el lente «${activeModeInfo.label}» desde mi ADN`}
          accent={activeFocusAccent}
        />
      ) : null}
      <ProactiveLog
        open={proactiveOpen}
        onClose={() => setProactiveOpen(false)}
        onSeed={(text) => {
          setProactiveOpen(false)
          setInputText(text)
          window.setTimeout(() => {
            document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Directriz para KIVA"]')?.focus()
          }, 0)
        }}
      />
      <SessionDrawer
        open={sessionsOpen}
        onClose={() => setSessionsOpen(false)}
        client={apiClient}
        sessionId={backendSessionId}
        operatorLabel={operatorLabel}
        activeConversationId={conversationId}
        onOpenConversation={handleOpenConversation}
        onNewSession={handleNewSession}
      />

      <ConsentDialog
        open={captureConsentOpen}
        kind="capture"
        title="Adjuntar captura de pantalla"
        message="KIVA capturará tu pantalla una vez. La imagen se adjunta solo al próximo turno que envíes y puedes retirarla antes de enviarla desde la tira del compositor. Nada se procesa fuera de ese turno."
        confirmLabel="CAPTURAR Y ADJUNTAR"
        busy={captureBusy}
        error={captureConsentError}
        onClose={() => {
          if (!captureBusy) setCaptureConsentOpen(false)
        }}
        onConfirm={() => void handleAttachCapture()}
      />
      <OwnerPinDialog
        open={ownerAuth.open}
        setup={ownerAuth.setup}
        busy={ownerAuth.busy}
        error={ownerAuth.error}
        onClose={() => setOwnerAuth({ open: false, setup: false, busy: false, error: null, pendingOperator: null })}
        onSubmit={submitOwnerPin}
      />
      <ModePresetManagerModal
        key={`${managerTab}-${showModePresetManager ? 'open' : 'closed'}`}
        open={showModePresetManager}
        initialTab={managerTab}
        modes={modeInfos.map((mode) => ({
          id: mode.id,
          label: mode.label,
          subtitle: mode.subtitle,
          lang: mode.lang,
          badge: mode.badge,
          disabled: mode.disabled,
          promptOverride: mode.promptOverride,
          iconKey: mode.iconKey,
          accent: mode.accent,
          linkedPreset: mode.linkedPreset,
        }))}
        presetIds={presetIds}
        presetInstructions={effectivePresetInstructions}
        presetProfiles={presetProfiles}
        activePresetId={preset}
        activeModeId={activeMode}
        isAuto={focusId === 'auto'}
        onActivateAuto={() => {
          selectFocus('auto')
          setShowModePresetManager(false)
        }}
        onActivateMode={(modeId) => {
          selectFocus(modeId as ModeId)
          setShowModePresetManager(false)
        }}
        onSelectPreset={applyPresetSelection}
        onClose={() => setShowModePresetManager(false)}
        onSaveMode={handleModeOverrideSave}
        onSavePreset={handlePresetInstructionSave}
        onSavePresetProfile={handlePresetProfileSave}
        onCreatePreset={handlePresetCreate}
        onDeletePreset={handlePresetDelete}
      />

      <SettingsPanel
        open={showSettings}
        onClose={() => setShowSettings(false)}
        onOpenMemory={() => setShowMemoryInspector(true)}
        onRuntimeSaved={handleRuntimeSaved}
        statusText={apiStatusText}
        onOperatorChange={handleOperatorChange}
        operatorLabel={operatorLabel}
      />

      <MemoryInspectorModal
        open={showMemoryInspector}
        onClose={() => setShowMemoryInspector(false)}
        operatorLabel={operatorLabel}
      />

      <CommandPalette
        key={showCommandPalette ? 'command-open' : 'command-closed'}
        open={showCommandPalette}
        onClose={() => setShowCommandPalette(false)}
        commands={commandPaletteCommands}
      />
    </div>
  )
}
