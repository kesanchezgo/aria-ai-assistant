import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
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
  ApiRequestError,
  resolveDynamicString,
  type AriaApiClient,
  type ConversationItem,
} from '../../lib/ariaApi'
import {
  DEFAULT_AUDIO_RUNTIME_OPTIONS,
  DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS,
  DEFAULT_VOICE_RUNTIME_OPTIONS,
  loadRuntimeConfig,
  probeRuntimeChat,
  saveRuntimeConfig,
  clearTaskContext,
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
  bindConversationIdToMode,
  clearStoredModeConversations,
  ensureModeConversation,
  rememberConversationTenant,
  conversationVisibleToOperator,
  setStoredModeConversation,
} from '../../lib/modeConversations'
import { composeMurmurs, recordMurmur } from '../../lib/proactive'
import { StreamingSTT } from '../../lib/streamingSTT'
import { SentenceTTSScheduler } from '../../lib/sentenceTTS'
import { useProactiveLog } from '../../lib/proactive'
import { LiveAssist } from './LiveAssist'
import { normalizeTranscript } from '../../lib/transcriptNormalizer'
import { sendWithOpenAiProviderStreaming } from '../../lib/chatProvider'
import { consolidateTurn } from '../../lib/memoryBridge'
import ModePresetManagerModal from './ModePresetManagerModal'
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
import { StyleGuide } from './StyleGuide'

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

interface ActiveCaptureRuntime {
  streams: MediaStream[]
  audioContext: AudioContext
  analyser: AnalyserNode
  destination: MediaStreamAudioDestinationNode
  monitorTimer: number | null
  recorder: MediaRecorder | null
  chunks: Blob[]
  speaking: boolean
  lastSpeechAt: number
  turnStartedAt: number
}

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


const dbToAmplitude = (dbThreshold: number) => Math.pow(10, dbThreshold / 20)

const chooseRecorderMimeType = () => {
  if (typeof MediaRecorder === 'undefined') {
    return ''
  }

  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']
  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate)) {
      return candidate
    }
  }

  return ''
}

const mixToMono = (buffer: AudioBuffer) => {
  if (buffer.numberOfChannels === 1) {
    return buffer.getChannelData(0)
  }

  const channelData = Array.from({ length: buffer.numberOfChannels }, (_, index) =>
    buffer.getChannelData(index),
  )

  const mono = new Float32Array(buffer.length)
  for (let sample = 0; sample < buffer.length; sample += 1) {
    let acc = 0
    for (const channel of channelData) {
      acc += channel[sample]
    }

    mono[sample] = acc / channelData.length
  }

  return mono
}

const resampleLinear = (source: Float32Array, sourceRate: number, targetRate: number) => {
  if (sourceRate === targetRate) {
    return source
  }

  const ratio = sourceRate / targetRate
  const outputLength = Math.max(1, Math.floor(source.length / ratio))
  const output = new Float32Array(outputLength)

  for (let index = 0; index < outputLength; index += 1) {
    const position = index * ratio
    const leftIndex = Math.floor(position)
    const rightIndex = Math.min(leftIndex + 1, source.length - 1)
    const weight = position - leftIndex
    output[index] = source[leftIndex] * (1 - weight) + source[rightIndex] * weight
  }

  return output
}

const encodeWavePcm16 = (samples: Float32Array, sampleRate: number) => {
  const bytesPerSample = 2
  const dataLength = samples.length * bytesPerSample
  const buffer = new ArrayBuffer(44 + dataLength)
  const view = new DataView(buffer)

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i))
    }
  }

  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + dataLength, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * bytesPerSample, true)
  view.setUint16(32, bytesPerSample, true)
  view.setUint16(34, 16, true)
  writeAscii(36, 'data')
  view.setUint32(40, dataLength, true)

  let offset = 44
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]))
    const value = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff
    view.setInt16(offset, Math.round(value), true)
    offset += 2
  }

  return new Uint8Array(buffer)
}

const decodeBlobToWaveBytes = async (blob: Blob, targetSampleRate = 16000) => {
  const arrayBuffer = await blob.arrayBuffer()
  const AudioContextCtor = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext

  if (!AudioContextCtor) {
    throw new Error('AudioContext no disponible en este runtime.')
  }

  const context = new AudioContextCtor()
  try {
    const decoded = await context.decodeAudioData(arrayBuffer.slice(0))
    const mono = mixToMono(decoded)
    const resampled = resampleLinear(mono, decoded.sampleRate, targetSampleRate)
    return encodeWavePcm16(resampled, targetSampleRate)
  } finally {
    await context.close()
  }
}

const messageWords = (value: string) => {
  return value.trim().split(/\s+/).filter(Boolean).length
}

const messageTokens = (value: string) => {
  return Math.max(1, Math.ceil(value.length / 4))
}

const looksLikeMissingSession = (error: unknown) => {
  if (error instanceof ApiRequestError) {
    if (error.statusCode === 404) {
      return true
    }

    return /session\s*not\s*found/i.test(error.body)
  }

  if (error instanceof Error) {
    return /session\s*not\s*found/i.test(error.message)
  }

  return false
}

const findFirstByKeys = (
  value: unknown,
  candidateKeys: readonly string[],
  depth: number,
): unknown => {
  if (depth > 10 || !value || typeof value !== 'object') {
    return undefined
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const nested = findFirstByKeys(item, candidateKeys, depth + 1)
      if (typeof nested !== 'undefined') {
        return nested
      }
    }

    return undefined
  }

  const objectValue = value as Record<string, unknown>

  for (const key of candidateKeys) {
    const matchingEntry = Object.entries(objectValue).find(([entryKey]) =>
      entryKey.localeCompare(key, undefined, { sensitivity: 'accent' }) === 0,
    )

    if (matchingEntry) {
      return matchingEntry[1]
    }
  }

  for (const nestedValue of Object.values(objectValue)) {
    const nested = findFirstByKeys(nestedValue, candidateKeys, depth + 1)
    if (typeof nested !== 'undefined') {
      return nested
    }
  }

  return undefined
}

const resolveDynamicIdentifier = (
  payload: unknown,
  candidateKeys: readonly string[],
) => {
  const value = findFirstByKeys(payload, candidateKeys, 0)
  if (typeof value !== 'string') {
    return ''
  }

  return value.trim()
}

const parseMessagePayloadMeta = (payload: unknown) => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      ok: null as boolean | null,
      replyText: '',
      errorText: '',
      conversationDeleted: false,
    }
  }

  const objectPayload = payload as Record<string, unknown>
  const ok = typeof objectPayload.ok === 'boolean' ? objectPayload.ok : null
  const replyText =
    resolveDynamicString(objectPayload, [
      'reply',
      'assistant_text',
      'answer',
      'output_text',
      'response',
      'text',
      'message',
      'content',
    ]) || ''
  const errorText =
    resolveDynamicString(objectPayload, ['error'])
    || resolveDynamicString(objectPayload, ['detail'])
    || ''

  return {
    ok,
    replyText,
    errorText,
    conversationDeleted:
      /conversation[_\s-]*deleted/i.test(errorText)
      || /conversation\s+has\s+been\s+deleted/i.test(errorText),
  }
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
  const [styleGuideOpen, setStyleGuideOpen] = useState(false)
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
  const runVisionCapture = async () => {
    // Visión requiere endpoint Chat Completions (input_image no funciona
    // con Responses API). Verificar antes de capturar.
    const rt = await loadRuntimeConfig()
    if (!/chat\/completions/i.test(rt.chat.endpoint)) {
      toast('Visión requiere endpoint Chat Completions. Cambia el endpoint en Settings.', { accent: '#f59e0b' })
      return
    }
    await window.ariaDesktop?.armDisplayCapture?.()
    const capture = await window.ariaDesktop?.visionCapture?.()
    if (!capture?.ok || !capture.imageBase64) {
      toast(capture?.error || 'No se pudo capturar la pantalla.', { accent: '#f59e0b' })
      return
    }
    addMessage({ role: 'audio', content: '📹 Ver mi pantalla', time: nowClock() })
    play('send')
    setThinking(true)
    const createdId = addMessage({ role: 'ai', content: '', time: nowClock(), focus: turnFocusRef.current ?? undefined })
    const requestId = `vision-${Date.now()}`
    let fullText = ''
    let done = false
    const unsub = window.ariaDesktop?.onChatStreamEvent?.((ev) => {
      if (ev.requestId !== requestId) return
      if (ev.type === 'chunk' && ev.chunk) { fullText += ev.chunk; appendMessageDelta(createdId, ev.chunk) }
      else if (ev.type === 'done') done = true
    })
    try {
      await window.ariaDesktop?.chatResponseStream?.({
        requestId,
        input: [{ role: 'user', content: [
          { type: 'text', text: 'Describe lo que ves en esta pantalla y señala algo relevante.' },
          { type: 'image_url', image_url: { url: `data:image/png;base64,${capture.imageBase64}` } },
        ] as unknown as string }],
      })
      const t0 = Date.now()
      while (!done && Date.now() - t0 < 90_000) { await new Promise((r) => setTimeout(r, 100)) }
      if (fullText.trim()) {
        play('seal')
        void consolidateTurn('Describe la pantalla', fullText).then(() => attachMemoryFootprint(createdId))
        setTurnStats((prev) => ({ ok: prev.ok + 1, total: prev.total + 1 }))
      }
    } catch (error) {
      addMessage({ role: 'ai', content: `Error de visión: ${error instanceof Error ? error.message : String(error)}`, time: nowClock() })
    } finally { unsub?.(); setThinking(false) }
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
        ;(window as unknown as Record<string, unknown>).__activeChatStreamId = undefined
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
  // Barge-in: si el usuario habla mientras KIVA reproduce audio, detener el TTS.
  // Barge-in + métrica de voz — después de que los estados de audio existen.
  useEffect(() => {
    if (!speakingMessageId || !audioAmplitude) return
    if (audioAmplitude > bargeInRef.current.threshold) {
      stopKivaVoiceRef.current()
      sentenceTTSRef.current?.stop()
      // el barge-in también libera la síntesis en vuelo del main
      void window.ariaDesktop?.voiceStop?.()
    }
  }, [audioAmplitude, speakingMessageId, listening])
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
  const sessionIdRef = useRef(initialBackendSession?.sessionId || '')
  const conversationIdRef = useRef(initialBackendSession?.conversationId || '')
  const captureRuntimeRef = useRef<ActiveCaptureRuntime | null>(null)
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

  useEffect(() => {
    const nextMode = focusId === 'auto' ? 'general' : focusId
    if (activeMode !== nextMode) setActiveMode(nextMode)
    try {
      window.localStorage.setItem(FOCUS_STORAGE_KEY, focusId)
    } catch {
      // Ignore localStorage write errors in restricted runtimes.
    }
  }, [activeMode, focusId])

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

  useEffect(() => {
    if (!presetIds.includes(preset)) {
      setPreset(presetIds[0] ?? DEFAULT_PRESET_IDS[0])
    }
  }, [preset, presetIds])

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

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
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


  const releaseCaptureRuntime = useCallback(async () => {
    const runtime = captureRuntimeRef.current
    if (!runtime) {
      return
    }

    captureRuntimeRef.current = null
    setAudioAmplitude(0)

    if (runtime.monitorTimer !== null) {
      window.clearInterval(runtime.monitorTimer)
      runtime.monitorTimer = null
    }

    if (runtime.recorder && runtime.recorder.state !== 'inactive') {
      try {
        runtime.recorder.stop()
      } catch {
        // no-op
      }
    }

    for (const stream of runtime.streams) {
      for (const track of stream.getTracks()) {
        track.stop()
      }
    }

    try {
      await runtime.audioContext.close()
    } catch {
      // no-op
    }
  }, [])

  const waitUntilAbort = (signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      if (signal.aborted) {
        resolve()
        return
      }

      signal.addEventListener('abort', () => resolve(), { once: true })
    })

  const stopListening = useCallback(() => {
    stopKivaVoiceRef.current()
    abortRef.current?.abort()
    abortRef.current = null
    void releaseCaptureRuntime()
    setListening(false)
    setListeningSince(null)
    play('listen-off')
    streamingSTTRef.current?.stop('stopped')
    streamingSTTRef.current = null
    setPartialTranscript('')
  }, [releaseCaptureRuntime])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      void releaseCaptureRuntime()
    }
  }, [releaseCaptureRuntime])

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

  const syncSessionState = useCallback((sessionId: string, currentConversationId: string) => {
    sessionIdRef.current = sessionId
    conversationIdRef.current = currentConversationId
    setBackendSessionId(sessionId)
    setConversationId(currentConversationId)
  }, [])

  const initializeBackend = useCallback(async (forceRefresh = false) => {
    // Con OpenAiCompatible el puente 8010 es irrelevante: no bloquear el
    // indicador ni el chat esperando una sesion capturada que puede no existir.
    try {
      const runtime = await loadRuntimeConfig()
      setOperatorLabel(runtime.memory.active_operator)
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

      setAudioRuntime(backend.runtime.audio)
      setVoiceEngine(backend.runtime.voice?.engine ?? 'F5')
      setTranscriptionRuntime(backend.runtime.transcription)
      setOperatorLabel(backend.runtime.memory.active_operator)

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
  }, [syncSessionState])

  useEffect(() => {
    void initializeBackend()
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

  const sendPromptWithBackend = async (
    prompt: string,
    fallbackText: string,
    signal?: AbortSignal,
    allowRecovery = true,
  ) => {
    const startedAt = performance.now()
    const voiceSynth = async (text: string) => synthesizeVoiceReply({ text })
    setThinking(true)
    setLiveThroughput(null)

    try {
      const runtime = await loadRuntimeConfig()
      if (runtime.chat.provider === 'OpenAiCompatible') {
        // Streaming: primer token ~1-2s, sentenceTTS suena mientras llega el resto.
        // El scheduler ES la voz: speakWithKivaVoice NO se llama (evita doble audio).
        const createdId = addMessage({ role: 'ai', content: '', time: nowClock(), focus: turnFocusRef.current ?? undefined })
        sentenceTTSRef.current?.stop()
        const voiceRuntime = (await loadRuntimeConfig()).voice
        let finalText = ''
        if (voiceRuntime.enabled) {
          sentenceTTSRef.current = new SentenceTTSScheduler(
            voiceSynth,
            Math.min(1, Math.max(0.1, voiceRuntime.volume || 1.0)),
            (state) => {
              if (state === 'speaking') setSpeakingMessageId(createdId)
              else setSpeakingMessageId(null)
            },
          )
          let streamedText = ''
          finalText = await sendWithOpenAiProviderStreaming(activeMode, prompt, (delta) => {
            streamedText += delta
            appendMessageDelta(createdId, delta)
            sentenceTTSRef.current?.feed(delta)
          }, signal, createdId)
          sentenceTTSRef.current?.flush(finalText.slice(streamedText.length))
        } else {
          finalText = await sendWithOpenAiProviderStreaming(activeMode, prompt, (delta) => {
            appendMessageDelta(createdId, delta)
          }, signal, createdId)
        }
        play('seal')
        const apiMs = Math.max(1, Math.round(performance.now() - startedAt))
        setLastLatencyMs(apiMs)
        attachReplyMeta(createdId, apiMs)
        // Consolidación del turno también en la ruta OpenAiCompatible (antes
        // solo ocurría en el puente: los turnos no llegaban a L2).
        void consolidateTurn(prompt, finalText).then(() => attachMemoryFootprint(createdId))
        setLiveThroughput(Math.round(messageTokens(finalText) / Math.max(apiMs / 1000, 0.001)))
        setStats((prev) => ({
          ...prev,
          api: apiMs,
          p95: Math.max(prev.p95, apiMs),
          tokens: prev.tokens + messageTokens(finalText),
          words: prev.words + messageWords(finalText),
        }))
        setTurnStats((prev) => ({ ok: prev.ok + 1, total: prev.total + 1 }))
        setApiConnection('online')
        setApiStatusText(`Chat · ${runtime.chat.model}`)
        return
      }
      if (!apiClientRef.current || !sessionIdRef.current) {
        const ready = await initializeBackend()
        if (!ready) {
          throw new Error('No hay sesion activa en backend')
        }
      }

      const client = apiClientRef.current
      const activeSessionId = sessionIdRef.current
      if (!client || !activeSessionId) {
        throw new Error('No hay cliente API activo')
      }

      // Un chat remoto por modo: evita mezclar dominios en el contexto.
      // Si no se puede preparar, no enviamos al chat anterior por accidente.
      const modeConversationId = await ensureModeConversation(
        client,
        activeSessionId,
        activeMode,
        operatorLabel,
      )
      if (modeConversationId && modeConversationId !== conversationIdRef.current) {
        conversationIdRef.current = modeConversationId
        setConversationId(modeConversationId)
      }

      // El watchdog ya corre en loop global; aqui lo hacemos no-bloqueante
      // para no sumar latencia extra antes de /message.
      void checkBackendSessionHealth()
        .then((health) => {
          if (!health.healthy) {
            setApiStatusText(health.message)
          }
        })
        .catch(() => {
          // No bloqueamos el envio por watchdog temporal.
        })

      let streamMessageId: number | null = null
      let streamedText = ''
      let streamStartedAt: number | null = null

      // Sentence-level TTS — genera audio por oración durante el streaming.
      // La primera oración suena mientras el resto del texto sigue llegando.
      // Solo con la voz HABILITADA: sin gate, el scheduler pedía síntesis
      // aunque la voz estuviera apagada.
      sentenceTTSRef.current?.stop()
      if (runtime.voice?.enabled) {
        sentenceTTSRef.current = new SentenceTTSScheduler(
          voiceSynth,
          Math.min(1, Math.max(0.1, runtime.voice?.volume || 1.0)),
          (state) => {
            if (state === 'speaking') setSpeakingMessageId(streamMessageId ?? -1)
            else setSpeakingMessageId(null)
          },
        )
      } else {
        sentenceTTSRef.current = null
      }
      const sentenceTTS = sentenceTTSRef.current

      const response = await client.sendMessageStreaming(
        activeSessionId,
        {
          text: prompt,
          auto_recover: false,
        },
        {
          onTextDelta: (deltaText) => {
            if (!deltaText) {
              return
            }

            if (streamStartedAt === null) {
              streamStartedAt = performance.now()
            }
            if (!streamMessageId) {
              streamMessageId = addMessage({ role: 'ai', content: '', time: nowClock(), focus: turnFocusRef.current ?? undefined })
              play('seal')
            }

            streamedText += deltaText
            appendMessageDelta(streamMessageId, deltaText)
            sentenceTTS?.feed(deltaText)
            const elapsedSeconds = Math.max((performance.now() - streamStartedAt) / 1000, 0.001)
            setLiveThroughput(Math.round(messageTokens(streamedText) / elapsedSeconds))
          },
        },
        signal,
      )

      const payloadMeta = parseMessagePayloadMeta(response.response)

      // conversation/init no da id: se asigna en el primer /message.
      // Bindeamos aca el id real al modo que iniciamos el chat.
      const boundConversationId = resolveDynamicIdentifier(response.response, [
        'conversation_id',
        'conversationId',
      ])

      if (boundConversationId) {
        const boundMode = bindConversationIdToMode(
          boundConversationId,
          client,
          activeSessionId,
          activeMode as import('../../lib/promptPolicy').PromptMode,
          operatorLabel,
        )

        if (boundConversationId !== conversationIdRef.current) {
          conversationIdRef.current = boundConversationId
          setConversationId(boundConversationId)
        }

        if (boundMode) {
          setApiStatusText(`Chat de modo listo: ${boundMode}`)
        }
      }

      if (allowRecovery && payloadMeta.conversationDeleted) {
        console.warn(
          `[MainWindow] /message respondio conversation_deleted. Reintentando una vez con sesion refrescada. error=${payloadMeta.errorText}`,
        )

        setApiStatusText('Conversacion eliminada detectada. Recuperando y reintentando...')
        const recovered = await recoverConversationAfterDeletion(client, activeSessionId)
        if (recovered) {
          await sendPromptWithBackend(prompt, fallbackText, signal, false)
          return
        }
      }

      const backendText = response.text || payloadMeta.replyText || ''
      if (!backendText) {
        const reason = payloadMeta.errorText || 'respuesta vacia del backend'

        if (allowRecovery) {
          console.warn(
            `[MainWindow] /message sin texto util. Reintentando una vez tras refresh de sesion. reason=${reason}`,
          )

          setApiStatusText('API devolvio respuesta vacia. Reintentando una vez...')
          setApiConnection('connecting')

          const recovered = await initializeBackend(true)
          if (recovered) {
            await sendPromptWithBackend(prompt, fallbackText, signal, false)
            return
          }
        }

        throw new Error(`API sin respuesta util: ${reason}`)
      }

      const finalText = backendText
      sentenceTTSRef.current?.flush(finalText.slice(streamedText.length))
      if (!streamMessageId) {
        const createdId = addMessage({ role: 'ai', content: finalText, time: nowClock(), focus: turnFocusRef.current ?? undefined })
        play('seal')
        if (runtime.voice?.enabled) {
          void speakWithKivaVoice(finalText, createdId)
        }
      } else if (!streamedText) {
        replaceMessageContent(streamMessageId, finalText)
      } else if (finalText.startsWith(streamedText) && finalText.length > streamedText.length) {
        appendMessageDelta(streamMessageId, finalText.slice(streamedText.length))
      } else if (finalText !== streamedText) {
        replaceMessageContent(streamMessageId, finalText)
      }

      // El gemelo recuerda: consolidacion episodica del turno (puente) y
      // huella de memoria real para el inspector del turno.
      void consolidateTurn(prompt, finalText).then(() => attachMemoryFootprint(streamMessageId))

      if (!response.text && payloadMeta.ok === false && payloadMeta.errorText) {
        console.warn(
          `[MainWindow] /message devolvio ok=false sin texto util. error=${payloadMeta.errorText}`,
        )
      }

      const apiMs = Math.max(1, Math.round(performance.now() - startedAt))
      setLastLatencyMs(apiMs)
      attachReplyMeta(streamMessageId, apiMs)
      if (!streamMessageId) {
        setLiveThroughput(Math.round(messageTokens(finalText) / Math.max(apiMs / 1000, 0.001)))
      }
      setStats((prev) => ({
        ...prev,
        api: apiMs,
        p95: Math.max(prev.p95, apiMs),
        tokens: prev.tokens + messageTokens(finalText),
        words: prev.words + messageWords(finalText),
      }))

      setTurnStats((prev) => ({ ok: prev.ok + 1, total: prev.total + 1 }))
      setApiConnection('online')
      setApiStatusText(
        formatBackendStatus(activeSessionId, conversationIdRef.current),
      )
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return
      }

      if (allowRecovery && looksLikeMissingSession(error)) {
        const recovered = await initializeBackend(true)
        if (recovered) {
          await sendPromptWithBackend(prompt, fallbackText, signal, false)
          return
        }
      }

      // Con OpenAiCompatible NO hay fallback silencioso: mostrar el error real
      // para diagnosticar (401/404/modelo/timeout) en vez de un mock generico.
      const runtimeNow = await loadRuntimeConfig().catch(() => null)
      if (runtimeNow?.chat.provider === 'OpenAiCompatible') {
        const detail = error instanceof Error ? error.message : String(error)
        setTurnStats((prev) => ({ ok: prev.ok, total: prev.total + 1 }))
        addMessage({ role: 'ai', content: `No pude responder con ${runtimeNow.chat.model}: ${detail}`, time: nowClock() })
        setApiConnection('offline')
        setApiStatusText(`Chat no disponible: ${detail}`)
        return
      }

      setTurnStats((prev) => ({ ok: prev.ok, total: prev.total + 1 }))
      addMessage({ role: 'ai', content: fallbackText, time: nowClock(), focus: turnFocusRef.current ?? undefined })
      play('seal')
      setLiveThroughput(null)
      setStats((prev) => ({
        ...prev,
        tokens: prev.tokens + messageTokens(fallbackText),
        words: prev.words + messageWords(fallbackText),
      }))
      setApiConnection('offline')
      setApiStatusText(
        `Error de API: ${error instanceof Error ? error.message : String(error)}. Fallback temporal.`,
      )
    } finally {
      setThinking(false)
    }
  }

  const startRealAudioListening = async (signal: AbortSignal) => {
    if (!sysAudio && !micOn) {
      setApiStatusText('Activa Sistema o Mic para iniciar escucha real.')
      return false
    }

    const streams: MediaStream[] = []
    let systemCaptureFailed = false

    if (sysAudio) {
      try {
        await window.ariaDesktop?.armDisplayCapture?.()
        const systemStream = await navigator.mediaDevices.getDisplayMedia({
          audio: true,
          video: true,
        })

        if (systemStream.getAudioTracks().length === 0) {
          systemCaptureFailed = true
          for (const track of systemStream.getTracks()) {
            track.stop()
          }
          setApiStatusText(
            'La captura del sistema no trajo audio. Intentando respaldo por microfono...',
          )
        } else {
          streams.push(systemStream)
        }
      } catch {
        systemCaptureFailed = true
        setApiStatusText(
          'No se pudo capturar audio del sistema. Intentando respaldo por microfono...',
        )
      }
    }

    if (micOn || (systemCaptureFailed && !micOn)) {
      try {
        const micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
          video: false,
        })

        streams.push(micStream)

        if (systemCaptureFailed && !micOn) {
          setMicOn(true)
          setSysAudio(false)
          setApiStatusText('SYS no disponible. Se activo MIC como respaldo.')
        }
      } catch {
        if (systemCaptureFailed && !micOn) {
          setApiStatusText(
            'No se pudo capturar SYS ni MIC. Revisa permisos del sistema.',
          )
        } else {
          setApiStatusText(
            'No se pudo capturar microfono. Revisa permisos del dispositivo.',
          )
        }
      }
    }

    if (streams.length === 0) {
      return false
    }

    const AudioContextCtor =
      window.AudioContext ||
      (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext

    if (!AudioContextCtor) {
      setApiStatusText('AudioContext no disponible para captura real.')
      return false
    }

    const audioContext = new AudioContextCtor()
    const analyser = audioContext.createAnalyser()
    analyser.fftSize = 2048
    analyser.smoothingTimeConstant = 0.72

    const destination = audioContext.createMediaStreamDestination()

    for (const stream of streams) {
      const source = audioContext.createMediaStreamSource(stream)
      const gain = audioContext.createGain()
      gain.gain.value = 1
      source.connect(gain)
      gain.connect(analyser)
      gain.connect(destination)
    }

    const runtime: ActiveCaptureRuntime = {
      streams,
      audioContext,
      analyser,
      destination,
      monitorTimer: null,
      recorder: null,
      chunks: [],
      speaking: false,
      lastSpeechAt: 0,
      turnStartedAt: 0,
    }

    captureRuntimeRef.current = runtime

    const thresholdAmplitude = dbToAmplitude(audioRuntime.speechDbThreshold)
    const silenceToCloseMs = audioRuntime.silenceToCloseMs
    const minTurnDurationMs = audioRuntime.minTurnDurationMs
    const maxTurnDurationMs = audioRuntime.maxTurnSeconds * 1000
    const mimeType = chooseRecorderMimeType()
    const levelBuffer = new Float32Array(analyser.fftSize)

    const beginTurnCapture = () => {
      if (runtime.recorder && runtime.recorder.state !== 'inactive') {
        return
      }

      const recorder = new MediaRecorder(
        runtime.destination.stream,
        mimeType ? { mimeType } : undefined,
      )

      runtime.recorder = recorder
      runtime.chunks = []
      runtime.speaking = true
      runtime.turnStartedAt = performance.now()
      runtime.lastSpeechAt = runtime.turnStartedAt

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          runtime.chunks.push(event.data)
        }
      }

      recorder.onstop = () => {
        const turnDurationMs = performance.now() - runtime.turnStartedAt
        const turnBlob = new Blob(runtime.chunks, { type: recorder.mimeType || 'audio/webm' })

        runtime.recorder = null
        runtime.chunks = []
        runtime.speaking = false

        if (turnDurationMs < minTurnDurationMs || turnBlob.size < 1024) {
          return
        }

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
      }

      recorder.start(220)
    }

    runtime.monitorTimer = window.setInterval(() => {
      if (signal.aborted) {
        return
      }

      runtime.analyser.getFloatTimeDomainData(levelBuffer)

      let energy = 0
      for (let index = 0; index < levelBuffer.length; index += 1) {
        const sample = levelBuffer[index]
        energy += sample * sample
      }

      const rms = Math.sqrt(energy / levelBuffer.length)
      setAudioAmplitude(Math.min(1, rms * 6))
      const now = performance.now()

      if (rms >= thresholdAmplitude) {
        if (!runtime.speaking) {
          beginTurnCapture()
        }

        runtime.lastSpeechAt = now
        return
      }

      if (!runtime.speaking || !runtime.recorder) {
        return
      }

      const silenceElapsed = now - runtime.lastSpeechAt
      const turnElapsed = now - runtime.turnStartedAt

      if (turnElapsed >= maxTurnDurationMs || (silenceElapsed >= silenceToCloseMs && turnElapsed >= minTurnDurationMs)) {
        try {
          runtime.recorder.stop()
        } catch {
          runtime.speaking = false
          runtime.recorder = null
        }
      }
    }, 90)

    setApiStatusText(
      `Escuchando audio real (${sysAudio ? 'SYS' : ''}${sysAudio && micOn ? '+' : ''}${micOn ? 'MIC' : ''})`,
    )

    await waitUntilAbort(signal)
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

  const handleOperatorChange = (operator: string) => {
    const nextOperator = operator.trim() || 'owner'
    setOperatorLabel(nextOperator)
    // L0 nunca cruza tenants. L1 se conserva por operador en backend; la
    // nueva sesión visible empieza limpia para evitar fugas en la UI.
    setMessages([])
    conversationIdRef.current = ''
    setConversationId('')
    play('toggle')
    toast(
      `Interlocutor · ${nextOperator === 'owner' ? 'OWNER' : nextOperator === 'mateo' ? 'FAMILY · MATEO' : 'STRANGER'}`,
      { accent: nextOperator === 'owner' ? '#38bdf8' : nextOperator === 'mateo' ? '#10b981' : '#f59e0b' },
    )
    void saveRuntimeConfig({ memory: { activeOperator: nextOperator } }).then((result) => {
      if (!result.ok) {
        setApiStatusText(`Operador solo local: ${result.error ?? 'no se pudo guardar'}`)
      }
    }).catch(() => {
      setApiStatusText('Operador solo local: no se pudo guardar en runtime.')
    })
  }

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
    void sendPromptWithBackend(promptPayload, fallback)
  }

  const onInputKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      sendManualMessage()
    }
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


  const handleOpenConversation = async (nextConversationId: string) => {
    const client = apiClientRef.current
    const sessionId = sessionIdRef.current
    if (!client || !sessionId || !nextConversationId.trim()) {
      return
    }

    try {
      await client.switchConversation(sessionId, nextConversationId, true)
      rememberConversationTenant(nextConversationId, operatorLabel)
      setStoredModeConversation(
        sessionId,
        activeMode as import('../../lib/promptPolicy').PromptMode,
        nextConversationId,
        operatorLabel,
      )
      conversationIdRef.current = nextConversationId
      setConversationId(nextConversationId)
      setMessages([])
      setApiConnection('online')
      setApiStatusText(formatBackendStatus(sessionId, nextConversationId))
    } catch (error) {
      setApiStatusText(`No se pudo abrir la sesión: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // Fallo REAL del enlace: apiConnection offline enciende la banda de alerta de
  // la consola (la misma señal que ya consume el HUD). Sin inyección demo.
  const prevConnectionRef = useRef(apiConnection)
  useEffect(() => {
    const prev = prevConnectionRef.current
    prevConnectionRef.current = apiConnection
    if (apiConnection === 'offline' && prev !== 'offline') {
      setFault({ kind: 'uplink', severity: 'down', message: apiStatusText, action: '' })
      play('error')
    } else if (apiConnection === 'online') {
      setFault(null)
      setFaultRecovering(false)
    }
  }, [apiConnection, apiStatusText])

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

  const handleNewSession = async () => {
    toast('Nueva línea de tiempo', { tone: 'ok' })
    const client = apiClientRef.current
    const sessionId = sessionIdRef.current
    if (!client || !sessionId) {
      setMessages([])
      return
    }

    try {
      const created = await client.startNewConversation(sessionId, true)
      const nextConversationId = resolveDynamicIdentifier(created, [
        'conversation_id',
        'conversationId',
        'id',
      ])

      clearStoredModeConversations(sessionId, operatorLabel)
      if (nextConversationId) {
        rememberConversationTenant(nextConversationId, operatorLabel)
        setStoredModeConversation(
          sessionId,
          activeMode as import('../../lib/promptPolicy').PromptMode,
          nextConversationId,
          operatorLabel,
        )
        conversationIdRef.current = nextConversationId
        setConversationId(nextConversationId)
      } else {
        conversationIdRef.current = ''
        setConversationId('')
      }

      setMessages([])
      await clearTaskContext({ operatorId: operatorLabel })
      setApiStatusText(nextConversationId
        ? formatBackendStatus(sessionId, nextConversationId)
        : 'Nueva sesión local lista · L1 limpiado')
    } catch (error) {
      setApiStatusText(`No se pudo crear la sesión: ${error instanceof Error ? error.message : String(error)}`)
    }
  }


  // Hoisted arriba de stopListening para que el toggle de escucha tambien
  // detenga la reproduccion de voz en curso.
  const stopKivaVoiceRef = useRef<() => void>(() => undefined)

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

  useEffect(() => {
    stopKivaVoiceRef.current = stopKivaVoice
  }, [stopKivaVoice])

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

  const handleRuntimeSaved = useCallback((runtime: RuntimeConfigResult) => {
    resetCachedBackendSession()

    setAudioRuntime(runtime.audio)
    setTranscriptionRuntime(runtime.transcription)
    setVoiceRuntime(runtime.voice)

    const targetMic = runtime.audio.targetSource === 'Microphone'
    setSysAudio(!targetMic)
    setMicOn(targetMic)

    void initializeBackend(true)
  }, [initializeBackend])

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
    [activeMode, activateMode],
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
  }, [presetIds])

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
    [presetIds],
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
    [],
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
    [applyPresetSelection, preset, presetIds],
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
      { id: 'vision-capture', label: 'Ver mi pantalla (visión)', group: 'Diagnóstico', keywords: 'pantalla vision screenshot ver capture', accent: '#38bdf8', run: () => void runVisionCapture() },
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
        onOpenStyleGuide={() => setStyleGuideOpen(true)}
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
              onKeyDown={onInputKeyDown}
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
        active={!booting && welcomed && !listening && !thinking && messages.length === 0 && ambientMurmursOn}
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
      {styleGuideOpen ? <StyleGuide onExit={() => setStyleGuideOpen(false)} /> : null}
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
        client={apiClientRef.current}
        sessionId={backendSessionId}
        operatorLabel={operatorLabel}
        activeConversationId={conversationId}
        onOpenConversation={handleOpenConversation}
        onNewSession={handleNewSession}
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
