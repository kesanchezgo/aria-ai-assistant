import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type SetStateAction,
} from 'react'
import {
  Briefcase,
  Check,
  ChevronRight,
  Clock3,
  Copy,
  Database,
  Download,
  Eye,
  Globe,
  Hash,
  Menu,
  MessageSquare,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  Volume2,
  Network,
  Play,
  Plus,
  RadioTower,
  RefreshCw,
  ArrowRight,
  Send,
  Settings,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { HUD_EASE, MOTION_TEMPO } from '../motionTokens'
import { useTheme } from '../ThemeContext'
import {
  ApiRequestError,
  resolveDynamicString,
  type AriaApiClient,
} from '../../lib/ariaApi'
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
  getBackendWatchdogSnapshot,
  getCachedBackendSession,
  resetCachedBackendSession,
  subscribeBackendWatchdog,
} from '../../lib/backendSession'
import {
  buildFallbackReply,
  buildPromptFromUiMode,
  modePersonalityProfile,
  setSharedPromptMode,
} from '../../lib/promptPolicy'
import {
  bindConversationIdToMode,
  ensureModeConversation,
} from '../../lib/modeConversations'
import { playIncomingAiSound } from '../../lib/notificationSound'
import { normalizeTranscript } from '../../lib/transcriptNormalizer'
import { sendWithOpenAiProvider } from '../../lib/chatProvider'
import { consolidateTurn, buildIdentityAboutUser } from '../../lib/memoryBridge'
import ModePresetManagerModal from './ModePresetManagerModal'
import SettingsPanel from './SettingsPanel'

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
const PRESET_STORAGE_KEY = 'aria-main-preset'
const PRESET_IDS_STORAGE_KEY = 'aria-main-preset-ids'
const MODE_OVERRIDES_STORAGE_KEY = 'aria-main-mode-overrides'
const PRESET_INSTRUCTIONS_STORAGE_KEY = 'aria-main-preset-instructions'
const PRESET_PROFILES_STORAGE_KEY = 'aria-main-preset-profiles'

type MessageRole = 'audio' | 'ai'
type ApiConnectionState = 'connecting' | 'online' | 'offline'

interface ChatMessage {
  id: number
  role: MessageRole
  content: string
  time: string
}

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

const readStoredMode = (): ModeId => {
  if (typeof window === 'undefined') {
    return 'interview'
  }

  try {
    const stored = window.localStorage.getItem(MODE_STORAGE_KEY)
    if (stored && MODE_INFOS.some((mode) => mode.id === stored)) {
      return stored as ModeId
    }
  } catch {
    // Ignore localStorage read errors in restricted runtimes.
  }

  return 'interview'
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

const formatElapsed = (seconds: number) => {
  const mm = Math.floor(seconds / 60)
  const ss = seconds % 60
  return `${mm.toString().padStart(2, '0')}:${ss.toString().padStart(2, '0')}`
}

const nowClock = () => {
  return new Date().toLocaleTimeString('en', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

const parseRichSegments = (value: string) => {
  return value.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean)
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
) => {
  const clean = input.trim()
  if (!clean) {
    return ''
  }

  let prompt = ''
  const customPrompt = mode.promptOverride?.trim() || ''

  if (customPrompt) {
    prompt = [
      `Modo activo: ${mode.label}.`,
      customPrompt,
      'Entrada:',
      clean,
    ].join('\n')
  } else if (mode.id === 'meeting') {
    prompt = [
      'Modo: Meeting Notes.',
      'Objetivo: Resume en maximo 2 bullets accionables.',
      'Entrada:',
      clean,
    ].join('\n')
  } else {
    prompt = buildPromptFromUiMode(mode.id, clean)
  }

  return applyPromptPreset(prompt, preset, presetInstructions)
}

const copyWithExecCommand = (text: string) => {
  const el = document.createElement('textarea')
  el.value = text
  el.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0'
  document.body.appendChild(el)
  el.select()
  document.execCommand('copy')
  document.body.removeChild(el)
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

const toCsvCell = (value: string) => {
  const escaped = value.replace(/"/g, '""')
  return `"${escaped}"`
}

function Corners({ color, size = 10, op = 0.5 }: { color: string; size?: number; op?: number }) {
  const edge: CSSProperties = { backgroundColor: color, opacity: op }
  return (
    <>
      <span className="absolute left-0 top-0 h-px" style={{ ...edge, width: size }} />
      <span className="absolute left-0 top-0 w-px" style={{ ...edge, height: size }} />
      <span className="absolute right-0 top-0 h-px" style={{ ...edge, width: size }} />
      <span className="absolute right-0 top-0 w-px" style={{ ...edge, height: size }} />
      <span className="absolute bottom-0 left-0 h-px" style={{ ...edge, width: size }} />
      <span className="absolute bottom-0 left-0 w-px" style={{ ...edge, height: size }} />
      <span className="absolute bottom-0 right-0 h-px" style={{ ...edge, width: size }} />
      <span className="absolute bottom-0 right-0 w-px" style={{ ...edge, height: size }} />
    </>
  )
}

function LiveClock({ color }: { color: string }) {
  const [clock, setClock] = useState(nowClock)

  useEffect(() => {
    const timer = window.setInterval(() => setClock(nowClock()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <span className="mono text-[11px]" style={{ color }}>
      {clock}
    </span>
  )
}

function ConnectionQuality({ color }: { color: string }) {
  const bars = [3, 5, 7, 9]

  return (
    <div className="flex items-end gap-1">
      {bars.map((height, index) => (
        <motion.span
          key={`signal-${index}`}
          className="w-1 rounded-sm"
          style={{
            height,
            backgroundColor: index < 3 ? color : `${color}22`,
          }}
          animate={{ opacity: [0.55, 1, 0.55] }}
          transition={{ duration: 1.8, repeat: Number.POSITIVE_INFINITY, delay: index * 0.28 }}
        />
      ))}
    </div>
  )
}

function Toggle({ on, color }: { on: boolean; color: string }) {
  return (
    <span
      aria-hidden="true"
      className="relative h-4 w-7 overflow-hidden rounded-full border"
      style={{
        backgroundColor: on ? `${color}90` : '#ffffff0d',
        borderColor: on ? color : '#ffffff12',
        boxShadow: on ? `0 0 8px ${color}` : 'none',
      }}
    >
      <motion.span
        className="absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full bg-white"
        animate={{ left: on ? 12 : 2 }}
        transition={{ type: 'spring', stiffness: 500, damping: 30 }}
      />
    </span>
  )
}

function StatBar({
  label,
  value,
  max,
  color,
}: {
  label: string
  value: number
  max: number
  color: string
}) {
  const pct = Math.max(0, Math.min(100, Math.round((value / max) * 100)))

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <span className="orbitron text-[7px] tracking-[0.22em]" style={{ color: 'var(--aria-text-vghost)' }}>
          {label}
        </span>
        <span className="mono text-[8px]" style={{ color }}>
          {value}ms
        </span>
      </div>
      <div className="h-px w-full rounded-full" style={{ backgroundColor: `${color}14` }}>
        <motion.div
          className="h-px rounded-full"
          style={{ backgroundColor: color, boxShadow: `0 0 5px ${color}90` }}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.7, ease: 'easeOut' }}
        />
      </div>
    </div>
  )
}

function Waveform({ active, color }: { active: boolean; color: string }) {
  return (
    <div className="relative flex h-7 flex-1 items-end justify-center gap-[2px]">
      {Array.from({ length: 40 }).map((_, i) => (
        <motion.span
          key={`wf-${i}`}
          className="inline-block w-[2px] rounded-full"
          style={{ backgroundColor: active ? color : `${color}15` }}
          animate={
            active
              ? {
                  height: [2, 4 + Math.abs(Math.sin(i * 0.85)) * 18, 2],
                  opacity: [0.35, 1, 0.35],
                }
              : {
                  height: 2,
                  opacity: 0.1,
                }
          }
          transition={
            active
              ? {
                  duration: 0.32 + (i % 6) * 0.08,
                  delay: i * 0.025,
                  repeat: Number.POSITIVE_INFINITY,
                  ease: 'easeInOut',
                }
              : { duration: 0.2 }
          }
        />
      ))}

      {active
        ? [0, 1].map((ring) => (
            <motion.span
              key={`ring-${ring}`}
              className="pointer-events-none absolute rounded-full border"
              style={{
                width: 30,
                height: 30,
                borderColor: `${color}55`,
              }}
              animate={{ scale: [0.3, 2.0], opacity: [0.8, 0] }}
              transition={{ duration: 1.7, repeat: Number.POSITIVE_INFINITY, delay: ring * 0.85 }}
            />
          ))
        : null}
    </div>
  )
}

function RichText({ content, primary }: { content: string; primary: string }) {
  const segments = parseRichSegments(content)

  return (
    <>
      {segments.map((segment, idx) => {
        if (segment.startsWith('**') && segment.endsWith('**')) {
          return (
            <strong key={`bold-${idx}`} style={{ color: primary }}>
              {segment.slice(2, -2)}
            </strong>
          )
        }

        if (segment.startsWith('`') && segment.endsWith('`')) {
          return (
            <code
              key={`code-${idx}`}
              className="mono rounded px-1 py-[1px] text-[11px]"
              style={{ backgroundColor: `${primary}12`, color: primary }}
            >
              {segment.slice(1, -1)}
            </code>
          )
        }

        return <span key={`text-${idx}`}>{segment}</span>
      })}
    </>
  )
}

function MsgBubble({
  msg,
  primary,
  secondary,
  bgDeep,
  copied,
  onCopy,
  speaking,
  onSpeak,
  onStopSpeak,
}: {
  msg: ChatMessage
  primary: string
  secondary: string
  bgDeep: string
  copied: boolean
  onCopy: (id: number, content: string) => void
  speaking: boolean
  onSpeak: (id: number, content: string) => void
  onStopSpeak: () => void
}) {
  const isAi = msg.role === 'ai'
  const accent = isAi ? primary : secondary
  const tokens = messageTokens(msg.content)
  const words = messageWords(msg.content)

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6, scale: 0.98 }}
      transition={{ duration: MOTION_TEMPO.panelEntry, ease: HUD_EASE }}
      className="group"
    >
      <div className="mb-1 ml-1 flex items-center gap-2">
        <span className="flex h-4 w-4 items-center justify-center rounded-md" style={{ backgroundColor: `${accent}16` }}>
          {isAi ? <Zap size={9} style={{ color: accent }} /> : <Volume2 size={9} style={{ color: accent }} />}
        </span>
        <span className="orbitron text-[7px] tracking-[0.2em]" style={{ color: accent }}>
          {isAi ? 'KIVA' : 'AUDIO IN'}
        </span>
        <span className="mono ml-auto text-[7px]" style={{ color: 'var(--aria-text-vghost)' }}>
          {msg.time}
        </span>
      </div>

      <div
        className="relative ml-6 px-3.5 py-2.5 text-xs"
        style={{
          clipPath: 'polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 8px 100%, 0 calc(100% - 8px))',
          lineHeight: 1.72,
          whiteSpace: 'pre-wrap',
          overflowWrap: 'anywhere',
          backgroundColor: isAi ? `${primary}06` : `${secondary}05`,
          border: `1px solid ${isAi ? `${primary}18` : `${secondary}14`}`,
          boxShadow: isAi ? `0 0 22px ${primary}07` : 'none',
          color: isAi ? 'var(--aria-text-sec)' : 'var(--aria-text-audio)',
        }}
      >
        <span className="absolute bottom-3 left-0 top-3 w-px" style={{ backgroundColor: `${accent}35` }} />
        <span className="absolute right-[8px] top-0 h-px w-[8px]" style={{ backgroundColor: accent, opacity: 0.5 }} />
        <span className="absolute right-0 top-0 h-[8px] w-px" style={{ backgroundColor: accent, opacity: 0.5 }} />
        <span className="absolute bottom-0 left-[8px] h-px w-[8px]" style={{ backgroundColor: accent, opacity: 0.2 }} />

        <RichText content={msg.content} primary={primary} />

        <div className="absolute right-2 top-2 flex gap-1 opacity-0 transition group-hover:opacity-100">
          {isAi ? (
            <button
              type="button"
              onClick={() => (speaking ? onStopSpeak() : onSpeak(msg.id, msg.content))}
              title={speaking ? 'Detener voz' : 'Escuchar con voz KIVA'}
              className="flex h-6 w-6 items-center justify-center rounded-md"
              style={{ backgroundColor: bgDeep }}
            >
              {speaking
                ? <Square size={11} style={{ color: 'var(--aria-danger)' }} />
                : <Volume2 size={11} style={{ color: 'var(--aria-text-ghost)' }} />}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => onCopy(msg.id, msg.content)}
            className="flex h-6 w-6 items-center justify-center rounded-md"
            style={{ backgroundColor: bgDeep }}
          >
            {copied ? <Check size={12} style={{ color: 'var(--aria-success)' }} /> : <Copy size={11} style={{ color: 'var(--aria-text-ghost)' }} />}
          </button>
        </div>

        {isAi ? (
          <div className="mt-2 flex items-center justify-between border-t pt-1" style={{ borderColor: `${primary}0c` }}>
            <span className="mono text-[7px]" style={{ color: 'var(--aria-text-vghost)' }}>
              ~{tokens} tokens · {words} words
            </span>
            <span className="orbitron text-[7px] tracking-[0.18em]" style={{ color: primary }}>
              KIVA
            </span>
          </div>
        ) : null}
      </div>
    </motion.article>
  )
}

export default function MainWindow({ onSwitchToOverlay }: MainWindowProps) {
  const initialBackendSession = getCachedBackendSession()
  const initialMicEnabled =
    initialBackendSession?.runtime.audio.targetSource === 'Microphone'

  const { theme } = useTheme()
  const [activeMode, setActiveMode] = useState<ModeId>(readStoredMode)
  const [listening, setListening] = useState(false)
  const [micOn, setMicOn] = useState(initialMicEnabled)
  const [sysAudio, setSysAudio] = useState(!initialMicEnabled)
  const [presetIds, setPresetIds] = useState<PresetId[]>(readStoredPresetIds)
  const [preset, setPreset] = useState<PresetId>(() => readStoredPreset(readStoredPresetIds()))
  const [inputText, setInputText] = useState('')
  const [messagesByMode, setMessagesByMode] = useState<Record<ModeId, ChatMessage[]>>({
    interview: [],
    english: [],
    meeting: [],
    code: [],
    debug: [],
    writing: [],
    general: [],
  })
  const messages = messagesByMode[activeMode]
  const setMessages = useCallback((update: SetStateAction<ChatMessage[]>) => {
    setMessagesByMode((current) => {
      const currentMessages = current[activeMode]
      const nextMessages = typeof update === 'function' ? update(currentMessages) : update
      return nextMessages === currentMessages
        ? current
        : { ...current, [activeMode]: nextMessages }
    })
  }, [activeMode])
  const [showSettings, setShowSettings] = useState(false)
  const [showModePresetManager, setShowModePresetManager] = useState(false)
  const [managerTab, setManagerTab] = useState<ManagerTab>('modes')
  const [presetPushStatus, setPresetPushStatus] = useState<'idle' | 'pushing' | 'pushed'>('idle')
  const [copiedId, setCopiedId] = useState<number | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [modeOverrides, setModeOverrides] = useState<ModeUiOverrides>(
    readStoredModeOverrides,
  )
  const [presetInstructionOverrides, setPresetInstructionOverrides] =
    useState<PresetInstructionOverrides>(readStoredPresetInstructionOverrides)
  const [presetProfiles, setPresetProfiles] = useState<PresetProfiles>(
    readStoredPresetProfiles,
  )
  const [stats, setStats] = useState({ stt: 0, api: 0, p95: 0, tokens: 0, words: 0 })
  const [speakingMessageId, setSpeakingMessageId] = useState<number | null>(null)
  const voicePlayerRef = useRef<HTMLAudioElement | null>(null)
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
  const [apiLatencySamples, setApiLatencySamples] = useState<number[]>([])
  const [apiConnection, setApiConnection] = useState<ApiConnectionState>(
    initialBackendSession ? 'online' : 'connecting',
  )
  const [watchdogSnapshot, setWatchdogSnapshot] = useState(() =>
    getBackendWatchdogSnapshot(),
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
  const [compactUi, setCompactUi] = useState(() => {
    if (typeof window === 'undefined') {
      return false
    }

    return window.innerWidth < 1180
  })
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (typeof window === 'undefined') {
      return true
    }

    return window.innerWidth >= 1180
  })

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
    const syncModeFromOverlay = (event: StorageEvent) => {
      if (
        event.key === MODE_STORAGE_KEY
        && event.newValue
        && MODE_INFOS.some((mode) => mode.id === event.newValue)
      ) {
        setActiveMode(event.newValue as ModeId)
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

  useEffect(() => {
    return subscribeBackendWatchdog((snapshot) => {
      setWatchdogSnapshot(snapshot)
    })
  }, [])

  const p95LatencyMs = useMemo(() => {
    if (apiLatencySamples.length === 0) {
      return stats.p95
    }

    const sorted = [...apiLatencySamples].sort((a, b) => a - b)
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.95) - 1))
    return sorted[index]
  }, [apiLatencySamples, stats.p95])
  const shownSessionId = useMemo(
    () => (backendSessionId || '0aeb0285-cbff').slice(0, 12).toUpperCase(),
    [backendSessionId],
  )
  const connectionColor =
    apiConnection === 'online'
      ? theme.success
      : apiConnection === 'connecting'
        ? theme.warning
        : theme.danger
  const connectionLabel =
    apiConnection === 'online'
      ? compactUi
        ? 'ON'
        : 'ONLINE'
      : apiConnection === 'connecting'
        ? compactUi
          ? '...'
          : 'CONNECTING'
        : compactUi
          ? 'OFF'
          : 'OFFLINE'
  const sidebarVisible = !compactUi || sidebarOpen
  const resolveModeColor = (mode: ModeInfo) => {
    if (mode.accent === 'secondary') {
      return theme.secondary
    }

    if (mode.accent === 'success') {
      return theme.success
    }

    if (mode.accent === 'warning') {
      return theme.warning
    }

    if (mode.accent === 'danger') {
      return theme.danger
    }

    return theme.primary
  }

  const activeModeColor = resolveModeColor(activeModeInfo)
  const activePresetInstruction = (effectivePresetInstructions[preset] || '').trim()
  const activePresetProfile = useMemo(
    () =>
      presetProfiles[preset]
      ?? {
        ...FALLBACK_PRESET_PROFILE,
        aboutModel: effectivePresetInstructions[preset] || FALLBACK_PRESET_PROFILE.aboutModel,
      },
    [effectivePresetInstructions, preset, presetProfiles],
  )
  const activePresetTraits = useMemo(() => {
    const labels: Array<{
      key: keyof PresetProfile['traits']
      label: string
    }> = [
      { key: 'warm', label: 'warm' },
      { key: 'enthusiastic', label: 'enthusiastic' },
      { key: 'scannable', label: 'scannable' },
      { key: 'emoji', label: 'emoji' },
    ]

    return labels
      .map(({ key, label }) => ({
        key,
        label,
        value: activePresetProfile.traits[key],
      }))
      .filter((trait) => trait.value !== 'default')
  }, [activePresetProfile])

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

  /**
   * Aplica la personalidad del modo sobre la cuenta.
   * Solo aplica en modo sesion capturada (backend-api); con API key la
   * personalidad viaja en el system prompt, asi que se omite.
   */
  const syncModePersonality = useCallback(
    async (modeId: ModeId) => {
      const client = apiClientRef.current
      const activeSessionId = sessionIdRef.current
      if (!client || !activeSessionId) {
        return
      }

      const profile = modePersonalityProfile(modeId)
      if (!profile) {
        return
      }

      try {
        // La identidad KIVA viaja nativa en el slot about_user_message de la
        // cuenta (canal real de custom instructions). B4: si la identidad
        // llega vacia (memoria off o kernel ausente), NO sincronizar para
        // no pisar el kernel previo en la cuenta.
        const aboutUser = await buildIdentityAboutUser()
        if (!aboutUser.trim()) {
          return
        }
        await client.saveAccountPersonalization(activeSessionId, {
          personality_type_selection: profile.personalityType,
          personality_traits: {
            warm: profile.traits.warm,
            enthusiastic: profile.traits.enthusiastic,
            scannable: profile.traits.scannable,
            emoji: profile.traits.emoji,
          },
          about_model_message: profile.aboutModel,
          about_user_message: aboutUser,
          enabled: true,
          traits_enabled: true,
        })
      } catch (error) {
        console.warn('[MainWindow] syncModePersonality fallo (no bloquea)', error)
      }
    },
    [],
  )

  useEffect(() => {
    if (backendSessionId) {
      void syncModePersonality(activeMode)
    }
  }, [activeMode, backendSessionId, syncModePersonality])

  const activateMode = useCallback(
    (nextModeId: ModeId) => {
      setActiveMode(nextModeId)

      const linkedPreset = modeInfos.find((mode) => mode.id === nextModeId)?.linkedPreset
      if (linkedPreset) {
        applyPresetSelection(linkedPreset)
      }

    },
    [applyPresetSelection, modeInfos],
  )

  const tickerItems = useMemo(
    () => [
      { key: 'stt', label: 'STT', value: `${stats.stt}ms`, color: theme.secondary },
      { key: 'api', label: 'API', value: `${stats.api}ms`, color: theme.success },
      { key: 'p95', label: 'p95', value: `${Math.round(p95LatencyMs)}ms`, color: theme.primary },
      { key: 'session', label: 'SESSION', value: shownSessionId.toLowerCase(), color: theme.textMuted },
      { key: 'tokens', label: 'TOKENS', value: String(stats.tokens), color: theme.primary },
      { key: 'words', label: 'WORDS', value: String(stats.words), color: theme.secondary },
      {
        key: 'uptime',
        label: 'UPTIME',
        value: formatElapsed(elapsed),
        color: listening ? theme.danger : theme.textMuted,
      },
      {
        key: 'mode',
        label: 'MODE',
        value: activeMode.toUpperCase(),
        color: activeModeColor,
      },
      { key: 'preset', label: 'PRESET', value: preset.toUpperCase(), color: theme.textMuted },
      {
        key: 'sys',
        label: 'SYS',
        value: sysAudio ? 'ACTIVE' : 'MUTED',
        color: sysAudio ? theme.success : theme.textMuted,
      },
      {
        key: 'mic',
        label: 'MIC',
        value: micOn ? 'ACTIVE' : 'MUTED',
        color: micOn ? theme.secondary : theme.textMuted,
      },
      { key: 'msgs', label: 'MSGS', value: String(messages.length), color: theme.textMuted },
    ],
    [
      activeMode,
      activeModeColor,
      elapsed,
      listening,
      messages.length,
      micOn,
      preset,
      shownSessionId,
      stats,
      sysAudio,
      theme,
      p95LatencyMs,
    ],
  )

  useEffect(() => {
    if (!listening) {
      return
    }

    const timer = window.setInterval(() => setElapsed((prev) => prev + 1), 1000)
    return () => window.clearInterval(timer)
  }, [listening])

  useEffect(() => {
    const onResize = () => {
      const compact = window.innerWidth < 1180
      setCompactUi(compact)
      if (!compact) {
        setSidebarOpen(true)
      }
    }

    onResize()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages])

  const pushApiSample = (value: number) => {
    setApiLatencySamples((prev) => [...prev.slice(-49), value])
  }

  const releaseCaptureRuntime = useCallback(async () => {
    const runtime = captureRuntimeRef.current
    if (!runtime) {
      return
    }

    captureRuntimeRef.current = null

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
  const appendVoiceError = (id: number, error: string) => {
    setMessages((prev) =>
      prev.map((entry) =>
        entry.id === id && !entry.content.includes('🔇')
          ? { ...entry, content: `${entry.content}\n\n🔇 Voz no disponible: ${error}` }
          : entry,
      ),
    )
  }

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
      setTranscriptionRuntime(backend.runtime.transcription)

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

    try {
      const runtime = await loadRuntimeConfig()
      if (runtime.chat.provider === 'OpenAiCompatible') {
        const finalText = await sendWithOpenAiProvider(activeMode, prompt)
        const createdId = addMessage({ role: 'ai', content: finalText, time: nowClock() })
        void playIncomingAiSound()
        void speakWithKivaVoice(finalText, createdId)
        const apiMs = Math.max(1, Math.round(performance.now() - startedAt))
        pushApiSample(apiMs)
        setStats((prev) => ({
          ...prev,
          api: apiMs,
          p95: Math.max(prev.p95, apiMs),
          tokens: prev.tokens + messageTokens(finalText),
          words: prev.words + messageWords(finalText),
        }))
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

            if (!streamMessageId) {
              streamMessageId = addMessage({ role: 'ai', content: '', time: nowClock() })
              void playIncomingAiSound()
            }

            streamedText += deltaText
            appendMessageDelta(streamMessageId, deltaText)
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
      if (!streamMessageId) {
        const createdId = addMessage({ role: 'ai', content: finalText, time: nowClock() })
        void playIncomingAiSound()
        void speakWithKivaVoice(finalText, createdId)
      } else if (!streamedText) {
        replaceMessageContent(streamMessageId, finalText)
      } else if (finalText.startsWith(streamedText) && finalText.length > streamedText.length) {
        appendMessageDelta(streamMessageId, finalText.slice(streamedText.length))
      } else if (finalText !== streamedText) {
        replaceMessageContent(streamMessageId, finalText)
      }

      // El gemelo recuerda: consolidacion episodica del turno (puente).
      void consolidateTurn(prompt, finalText)

      if (!response.text && payloadMeta.ok === false && payloadMeta.errorText) {
        console.warn(
          `[MainWindow] /message devolvio ok=false sin texto util. error=${payloadMeta.errorText}`,
        )
      }

      const apiMs = Math.max(1, Math.round(performance.now() - startedAt))
      pushApiSample(apiMs)
      setStats((prev) => ({
        ...prev,
        api: apiMs,
        p95: Math.max(prev.p95, apiMs),
        tokens: prev.tokens + messageTokens(finalText),
        words: prev.words + messageWords(finalText),
      }))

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
        addMessage({ role: 'ai', content: `No pude responder con ${runtimeNow.chat.model}: ${detail}`, time: nowClock() })
        setApiConnection('offline')
        setApiStatusText(`Chat no disponible: ${detail}`)
        return
      }

      addMessage({ role: 'ai', content: fallbackText, time: nowClock() })
      void playIncomingAiSound()
      setStats((prev) => ({
        ...prev,
        tokens: prev.tokens + messageTokens(fallbackText),
        words: prev.words + messageWords(fallbackText),
      }))
      setApiConnection('offline')
      setApiStatusText(
        `Error de API: ${error instanceof Error ? error.message : String(error)}. Fallback temporal.`,
      )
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
            if (!transcript) {
              return
            }

            addMessage({ role: 'audio', content: transcript, time: nowClock() })

            const bridgeReply = normalizeTranscript(bridged?.reply ?? '')
            if (bridgeReply) {
              addMessage({ role: 'ai', content: bridgeReply, time: nowClock() })
              void playIncomingAiSound()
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

    setElapsed(0)
    setListening(true)

    const controller = new AbortController()
    abortRef.current = controller

    void (async () => {
      try {
        const started = await startRealAudioListening(controller.signal)
        if (!started) {
          setListening(false)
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
        }
      }
    })()
  }

  const sendManualMessage = () => {
    const clean = inputText.trim()
    if (!clean) {
      return
    }

    addMessage({ role: 'audio', content: clean, time: nowClock() })
    setInputText('')

    const promptPayload = buildFastManualPrompt(
      activeModeInfo,
      clean,
      preset,
      effectivePresetInstructions,
    )
    if (!promptPayload) {
      return
    }

    const fallback = buildFallbackReply(activeMode, clean)
    void sendPromptWithBackend(promptPayload, fallback)
  }

  const onInputKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      sendManualMessage()
    }
  }

  const onCopy = (id: number, content: string) => {
    copyWithExecCommand(content)
    setCopiedId(id)
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1200)
  }

  const exportConversation = (format: 'JSON' | 'CSV' | 'TXT') => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const baseName = `kiva-conversation-${stamp}`

    if (format === 'JSON') {
      const payload = {
        exportedAt: new Date().toISOString(),
        sessionId: sessionIdRef.current || backendSessionId,
        conversationId: conversationIdRef.current || conversationId,
        mode: activeMode,
        messages,
      }

      downloadTextFile(`${baseName}.json`, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8')
      return
    }

    if (format === 'CSV') {
      const rows = [
        ['id', 'role', 'time', 'content'],
        ...messages.map((msg) => [String(msg.id), msg.role, msg.time, msg.content]),
      ]

      const csv = rows
        .map((row) => row.map((cell) => toCsvCell(cell)).join(','))
        .join('\n')

      downloadTextFile(`${baseName}.csv`, csv, 'text/csv;charset=utf-8')
      return
    }

    const lines = messages.map((msg) => `[${msg.time}] ${msg.role.toUpperCase()}: ${msg.content}`)
    const txt = lines.join('\n\n')
    downloadTextFile(`${baseName}.txt`, txt, 'text/plain;charset=utf-8')
  }

  const resetConversation = () => {
    setMessages([])
  }

  const refreshStats = () => {
    void initializeBackend(true)
  }

  // Hoisted arriba de stopListening para que el toggle de escucha tambien
  // detenga la reproduccion de voz en curso.
  const stopKivaVoiceRef = useRef<() => void>(() => undefined)

  const stopKivaVoice = useCallback(() => {
    const player = voicePlayerRef.current
    voicePlayerRef.current = null
    voiceMessageIdRef.current = null
    setSpeakingMessageId(null)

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
      // Volumen configurable desde Settings (0.1-2.0, default 1.0). Hasta 2.0
      // porque el clon a veces sale bajo: ganar sin re-sintetizar.
      player.volume = Math.min(2, Math.max(0.1, runtime.voice.volume || 1.0))
      voicePlayerRef.current = player
      voiceMessageIdRef.current = messageId ?? null
      setSpeakingMessageId(messageId ?? null)
      player.onended = () => {
        if (voicePlayerRef.current === player) {
          voicePlayerRef.current = null
          voiceMessageIdRef.current = null
          setSpeakingMessageId(null)
        }

        URL.revokeObjectURL(url)
      }
      player.onerror = () => {
        if (voicePlayerRef.current === player) {
          voicePlayerRef.current = null
          voiceMessageIdRef.current = null
          setSpeakingMessageId(null)
        }

        URL.revokeObjectURL(url)
      }
      await player.play()
    } catch {
      // La voz nunca rompe el chat: falla en silencio.
    }
  }, [stopKivaVoice])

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

  return (
    <div className="relative flex h-full flex-col" style={{ backgroundColor: theme.bg }}>
      <div className="pointer-events-none absolute inset-0 aria-ambient-gradient z-[6]" />
      <div className="pointer-events-none absolute inset-0 aria-vignette z-[7]" />
      <div className="pointer-events-none absolute inset-0 aria-scanlines z-10" />

      <header
        className="relative z-20 flex items-center gap-3 border-b px-4 py-2"
        style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderDim }}
      >
        <motion.div
          className="pointer-events-none absolute inset-x-0 top-0 h-px"
          style={{
            background: `linear-gradient(to right, transparent 5%, ${theme.primary}60 40%, ${theme.primary}60 60%, transparent 95%)`,
          }}
          animate={{ opacity: [0.2, 0.85, 0.2] }}
          transition={{ duration: 4, repeat: Number.POSITIVE_INFINITY, ease: 'easeInOut' }}
        />

        <div className="flex min-w-0 items-center gap-2">
          {compactUi ? (
            <button
              type="button"
              onClick={() => setSidebarOpen((prev) => !prev)}
              className="flex h-7 w-7 items-center justify-center rounded-md border"
              style={{ borderColor: theme.borderDim, color: theme.primary, backgroundColor: `${theme.primary}0c` }}
            >
              <Menu size={12} />
            </button>
          ) : null}

          <motion.div
            className="relative flex h-8 w-8 items-center justify-center rounded-lg"
            style={{ background: `linear-gradient(135deg, ${theme.primary}, ${theme.primaryDeep})` }}
            animate={{ boxShadow: ['0 0 0 #00000000', `0 0 16px ${theme.primaryGlow}`, '0 0 0 #00000000'] }}
            transition={{ duration: MOTION_TEMPO.pulseSlow, repeat: Number.POSITIVE_INFINITY, ease: 'easeInOut' }}
          >
            <motion.span
              className="pointer-events-none absolute inset-0"
              style={{
                background: 'linear-gradient(105deg, transparent 35%, #ffffff38 50%, transparent 65%)',
              }}
              animate={{ x: ['-100%', '200%'] }}
              transition={{ duration: MOTION_TEMPO.sweep, repeat: Number.POSITIVE_INFINITY, repeatDelay: 1.5 }}
            />
            <Zap size={15} className="text-white" />
          </motion.div>

          <div className="min-w-0 leading-tight">
            <div className="flex items-center gap-1">
              <span className="orbitron text-sm tracking-[0.2em]" style={{ color: theme.textPrimary }}>
                KIVA
              </span>
              <span
                className="mono rounded-md border px-1 py-[1px] text-[7px]"
                style={{ borderColor: `${theme.primary}35`, color: theme.primary }}
              >
                v2.1
              </span>
            </div>
            <div className="flex items-center gap-1">
              <Hash size={7} style={{ color: theme.textVGhost }} />
              <span className="mono text-[7px]" style={{ color: theme.textVGhost }}>
                {shownSessionId.toLowerCase()}
              </span>
            </div>
          </div>
        </div>

        {!compactUi ? (
          <>
            <div className="h-6 w-px" style={{ backgroundColor: `${theme.primary}14` }} />

            <div
              className="relative h-[22px] min-w-0 flex-1 overflow-hidden"
              style={{ maskImage: 'linear-gradient(to right, transparent 0%, black 6%, black 94%, transparent 100%)' }}
            >
              <div
                className="aria-ticker-track"
                style={{ '--ticker-duration': `${tickerItems.length * 4}s` } as CSSProperties}
              >
                {[...tickerItems, ...tickerItems].map((item, idx) => (
                  <div key={`${item.key}-${idx}`} className="flex items-center px-2">
                    <span className="orbitron text-[7px] tracking-[0.18em]" style={{ color: theme.textVGhost }}>
                      {item.label}
                    </span>
                    <span className="mono ml-2 text-[9px]" style={{ color: item.color }}>
                      {item.value}
                    </span>
                    <span className="ml-2 text-[8px]" style={{ color: `${theme.primary}55` }}>
                      ◆
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="h-6 w-px" style={{ backgroundColor: `${theme.primary}14` }} />
          </>
        ) : (
          <div className="ml-2 flex min-w-0 flex-1 items-center gap-2">
            <span className="orbitron text-[7px] tracking-[0.2em]" style={{ color: theme.textVGhost }} title={apiStatusText}>
              LIVE TELEMETRY
            </span>
            <span className="mono text-[9px]" style={{ color: connectionColor }}>
              API {stats.api}ms
            </span>
          </div>
        )}

        <div className={`flex items-center ${compactUi ? 'gap-2' : 'gap-3'}`}>
          {!compactUi ? <ConnectionQuality color={connectionColor} /> : null}
          {!compactUi ? <LiveClock color={theme.primary} /> : null}
          {compactUi && listening ? (
            <span className="mono text-[9px]" style={{ color: theme.danger }}>
              {formatElapsed(elapsed)}
            </span>
          ) : null}
          <div className="flex items-center gap-1">
            <motion.span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: connectionColor }}
              animate={{ opacity: [0.5, 1, 0.5] }}
              transition={{ duration: MOTION_TEMPO.pulseFast, repeat: Number.POSITIVE_INFINITY }}
            />
            <span className="orbitron text-[8px] tracking-[0.2em]" style={{ color: connectionColor }} title={`${apiStatusText} · ${watchdogSnapshot.message}`}>
              {connectionLabel}
            </span>
          </div>
        </div>
      </header>

      <div className="relative z-20 flex min-h-0 flex-1">
        <aside
          className={`aria-soft-scrollbar overflow-y-auto border-r transition-all duration-200 ${
            sidebarVisible
              ? `${compactUi ? 'w-44' : 'w-52'} px-2.5 py-3 opacity-100`
              : 'w-0 px-0 py-0 opacity-0 pointer-events-none'
          }`}
          style={{ backgroundColor: theme.bgDeep, borderColor: sidebarVisible ? theme.borderDim : 'transparent' }}
          aria-hidden={!sidebarVisible}
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-1 px-1">
              <span className="flex items-center gap-1">
                <RadioTower size={8} style={{ color: theme.textVGhost }} />
                <span className="orbitron text-[7px] tracking-[0.22em]" style={{ color: theme.textVGhost }}>
                  Modos activos
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setManagerTab('modes')
                  setShowModePresetManager(true)
                }}
                className="text-[7px]"
                style={{ color: theme.textMuted }}
              >
                Gestionar →
              </button>
            </div>

            <LayoutGroup>
              <div className="space-y-1.5">
                {modeInfos.map((mode) => {
                  const active = mode.id === activeMode
                  const Icon = mode.icon
                  const modeColor = resolveModeColor(mode)

                  return (
                    <motion.button
                      key={mode.id}
                      type="button"
                      disabled={mode.disabled}
                      whileHover={mode.disabled ? undefined : { x: 2 }}
                      whileTap={mode.disabled ? undefined : { scale: 0.98 }}
                      onClick={() => {
                        if (!mode.disabled) {
                          activateMode(mode.id)
                        }
                      }}
                      className="relative w-full overflow-hidden rounded-xl border px-3 py-2 text-left"
                      style={{
                        opacity: mode.disabled ? 0.35 : 1,
                        cursor: mode.disabled ? 'not-allowed' : 'pointer',
                        clipPath: 'polygon(0 0, calc(100% - 5px) 0, 100% 5px, 100% 100%, 0 100%)',
                        borderColor: active ? `${modeColor}35` : '#ffffff0c',
                        background: active
                          ? `radial-gradient(ellipse at 0% 50%, ${modeColor}12, transparent 65%)`
                          : '#ffffff05',
                      }}
                    >
                      {active ? (
                        <motion.span
                          className="pointer-events-none absolute inset-x-0 bottom-0 h-px"
                          style={{ background: `linear-gradient(to right, ${modeColor}70, ${modeColor}00)` }}
                          animate={{ opacity: [0.35, 1, 0.35] }}
                          transition={{ duration: MOTION_TEMPO.pulseMedium, repeat: Number.POSITIVE_INFINITY }}
                        />
                      ) : null}

                      <span className="absolute right-[5px] top-0 h-px w-[5px]" style={{ backgroundColor: modeColor, opacity: active ? 0.8 : 0 }} />
                      <span className="absolute right-0 top-0 h-[5px] w-px" style={{ backgroundColor: modeColor, opacity: active ? 0.8 : 0 }} />

                      <div className="relative z-10 flex items-center gap-2">
                        <span
                          className="relative flex h-5 w-5 items-center justify-center rounded-md border"
                          style={{ borderColor: `${modeColor}40`, backgroundColor: '#00000022' }}
                        >
                          {active ? (
                            <motion.span
                              layoutId="modeGlow"
                              className="absolute inset-0 rounded-md"
                              style={{ boxShadow: `0 0 16px ${modeColor}80` }}
                            />
                          ) : null}
                          <Icon size={10} style={{ color: modeColor }} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div
                            className="truncate text-[11px] font-medium"
                            style={{ color: active ? modeColor : theme.textSec, textShadow: active ? `0 0 12px ${modeColor}55` : 'none' }}
                          >
                            {mode.label}
                          </div>
                          <div className="truncate text-[8px]" style={{ color: theme.textVGhost }}>
                            {mode.subtitle}
                          </div>
                        </div>
                        {mode.badge ? (
                          <span
                            className="orbitron rounded-md border px-1 py-[1px] text-[6px] tracking-[0.16em]"
                            style={{ borderColor: `${modeColor}25`, color: modeColor }}
                          >
                            {mode.badge}
                          </span>
                        ) : null}
                        <span
                          className="orbitron rounded-md border px-1 py-[1px] text-[6px] tracking-[0.16em]"
                          style={{ borderColor: `${modeColor}25`, color: modeColor }}
                        >
                          {mode.lang}
                        </span>
                      </div>
                    </motion.button>
                  )
                })}

                <motion.button
                  type="button"
                  whileHover={{ x: 2 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => {
                    setManagerTab('modes')
                    setShowModePresetManager(true)
                  }}
                  className="flex w-full items-center gap-2 rounded-xl border border-dashed px-3 py-2"
                  style={{ borderColor: '#ffffff0d', color: theme.textGhost }}
                >
                  <Plus size={10} />
                  <span className="text-[8px]">Nuevo modo</span>
                </motion.button>
              </div>
            </LayoutGroup>

            <div className="h-px" style={{ backgroundColor: `${theme.primary}08` }} />

            <div className="flex items-center justify-between gap-1 px-1">
              <span className="flex items-center gap-1">
                <Sparkles size={8} style={{ color: theme.textVGhost }} />
                <span className="orbitron text-[7px] tracking-[0.22em]" style={{ color: theme.textVGhost }}>
                  Response Preset
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setManagerTab('presets')
                  setShowModePresetManager(true)
                }}
                className="text-[7px]"
                style={{ color: theme.textMuted }}
              >
                Gestionar →
              </button>
            </div>

            <AnimatePresence>
              {presetPushStatus === 'pushing' ? (
                <motion.div
                  key="preset-pushing"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  className="mb-1.5 flex items-center gap-1.5 rounded-md border px-2 py-1"
                  style={{ backgroundColor: `${theme.primary}08`, borderColor: `${theme.primary}18` }}
                >
                  <motion.span
                    className="h-1 w-1 rounded-full"
                    style={{ backgroundColor: theme.primary }}
                    animate={{ opacity: [0.3, 1, 0.3] }}
                    transition={{ repeat: Number.POSITIVE_INFINITY, duration: 0.7 }}
                  />
                  <span className="text-[8px]" style={{ color: theme.primary }}>
                    Aplicando preset...
                  </span>
                </motion.div>
              ) : null}

              {presetPushStatus === 'pushed' ? (
                <motion.div
                  key="preset-pushed"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  className="mb-1.5 flex items-center gap-1.5 rounded-md border px-2 py-1"
                  style={{ backgroundColor: `${theme.success}08`, borderColor: `${theme.success}18` }}
                >
                  <Check size={8} style={{ color: theme.success }} />
                  <span className="text-[8px]" style={{ color: theme.success }}>
                    Preset aplicado
                  </span>
                </motion.div>
              ) : null}
            </AnimatePresence>

            <motion.button
              type="button"
              whileHover={{ x: 1 }}
              onClick={() => {
                setManagerTab('presets')
                setShowModePresetManager(true)
              }}
              className="relative w-full overflow-hidden rounded-xl border px-3 py-2 text-left"
              style={{
                backgroundColor: `${theme.primary}0a`,
                borderColor: `${theme.primary}22`,
                clipPath: 'polygon(0 0, calc(100% - 5px) 0, 100% 5px, 100% 100%, 0 100%)',
              }}
            >
              <span className="absolute right-[5px] top-0 h-px w-[5px]" style={{ backgroundColor: theme.primary, opacity: 0.6 }} />
              <span className="absolute right-0 top-0 h-[5px] w-px" style={{ backgroundColor: theme.primary, opacity: 0.6 }} />

              <div className="mb-1 flex items-center justify-between gap-2">
                <p className="truncate text-[9px]" style={{ color: theme.primary }}>
                  {preset}
                </p>
                <span className="flex items-center gap-1">
                  <motion.span
                    className="h-1 w-1 rounded-full"
                    style={{ backgroundColor: theme.success }}
                    animate={{ opacity: [0.4, 1, 0.4] }}
                    transition={{ repeat: Number.POSITIVE_INFINITY, duration: 1.8 }}
                  />
                  <span className="orbitron text-[6px] tracking-[0.16em]" style={{ color: theme.success }}>
                    ACTIVO
                  </span>
                </span>
              </div>

              <p className="truncate text-[8px]" style={{ color: `${theme.primary}cc` }}>
                {activePresetProfile.roleUser || 'Perfil activo'}
              </p>

              <p className="mt-1 line-clamp-2 text-[7px]" style={{ color: theme.textVGhost }}>
                {activePresetInstruction || 'Sin instrucciones de preset.'}
              </p>

              <div className="mt-1.5 flex flex-wrap gap-1">
                {activePresetTraits.length > 0
                  ? activePresetTraits.map((trait) => (
                      <span
                        key={trait.key}
                        className="rounded px-1.5 py-0.5 text-[6px]"
                        style={{
                          backgroundColor: `${theme.primary}0a`,
                          color: theme.textMuted,
                        }}
                      >
                        {trait.label}: {trait.value}
                      </span>
                    ))
                  : (
                    <span
                      className="rounded px-1.5 py-0.5 text-[6px]"
                      style={{
                        backgroundColor: `${theme.primary}0a`,
                        color: theme.textMuted,
                      }}
                    >
                      balanced profile
                    </span>
                  )}
              </div>
            </motion.button>

            <div className="h-px" style={{ backgroundColor: `${theme.primary}08` }} />

            <motion.button
              type="button"
              whileHover={{ x: 2 }}
              whileTap={{ scale: 0.97 }}
              onClick={onSwitchToOverlay}
              className="relative flex w-full items-center justify-between overflow-hidden rounded-xl border px-3 py-2"
              style={{
                clipPath: 'polygon(0 0, calc(100% - 6px) 0, 100% 6px, 100% 100%, 0 100%)',
                background: `linear-gradient(135deg, ${theme.primary}09, ${theme.primaryDeep}05)`,
                borderColor: `${theme.primary}18`,
              }}
            >
              <span className="absolute right-[6px] top-0 h-px w-[6px]" style={{ backgroundColor: theme.primary, opacity: 0.8 }} />
              <span className="absolute right-0 top-0 h-[6px] w-px" style={{ backgroundColor: theme.primary, opacity: 0.8 }} />
              <span className="flex items-center gap-2">
                <Eye size={12} style={{ color: theme.primary }} />
                <span className="text-[11px] font-medium" style={{ color: theme.primary, textShadow: `0 0 8px ${theme.primary}55` }}>
                  Vista Overlay
                </span>
              </span>
              <ChevronRight size={12} style={{ color: theme.primary }} />
            </motion.button>

            <div className="h-px" style={{ backgroundColor: `${theme.primary}08` }} />

            <div className="flex items-center gap-1">
              <Terminal size={8} style={{ color: theme.textVGhost }} />
              <span className="orbitron text-[7px] tracking-[0.22em]" style={{ color: theme.textVGhost }}>
                SYS METRICS
              </span>
            </div>

            <div className="space-y-2">
              <StatBar label="STT" value={stats.stt} max={8000} color={theme.secondary} />
              <StatBar label="API" value={stats.api} max={8000} color={theme.success} />
              <StatBar label="p95" value={Math.round(p95LatencyMs)} max={15000} color={theme.primary} />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-md border px-2 py-1.5" style={{ backgroundColor: `${theme.primary}07`, borderColor: `${theme.primary}16` }}>
                <div className="flex items-center gap-1">
                  <Database size={8} style={{ color: theme.primary }} />
                  <span className="orbitron text-[6px]" style={{ color: theme.textVGhost }}>
                    TOKENS
                  </span>
                </div>
                <div className="mono text-[9px]" style={{ color: theme.primary }}>
                  {stats.tokens}
                </div>
              </div>
              <div className="rounded-md border px-2 py-1.5" style={{ backgroundColor: `${theme.secondary}07`, borderColor: `${theme.secondary}16` }}>
                <div className="flex items-center gap-1">
                  <Terminal size={8} style={{ color: theme.secondary }} />
                  <span className="orbitron text-[6px]" style={{ color: theme.textVGhost }}>
                    WORDS
                  </span>
                </div>
                <div className="mono text-[9px]" style={{ color: theme.secondary }}>
                  {stats.words}
                </div>
              </div>
              <div className="rounded-md border px-2 py-1.5" style={{ backgroundColor: `${theme.success}07`, borderColor: `${theme.success}16` }}>
                <div className="flex items-center gap-1">
                  <MessageSquare size={8} style={{ color: theme.success }} />
                  <span className="orbitron text-[6px]" style={{ color: theme.textVGhost }}>
                    MSGS
                  </span>
                </div>
                <div className="mono text-[9px]" style={{ color: theme.success }}>
                  {messages.length}
                </div>
              </div>
              <div className="rounded-md border px-2 py-1.5" style={{ backgroundColor: `${theme.danger}07`, borderColor: `${theme.danger}16` }}>
                <div className="flex items-center gap-1">
                  <Clock3 size={8} style={{ color: listening ? theme.danger : theme.textGhost }} />
                  <span className="orbitron text-[6px]" style={{ color: theme.textVGhost }}>
                    UPTIME
                  </span>
                </div>
                <div className="mono text-[9px]" style={{ color: listening ? theme.danger : theme.textGhost }}>
                  {formatElapsed(elapsed)}
                </div>
              </div>
            </div>

            <div className="h-px" style={{ backgroundColor: `${theme.primary}08` }} />

            <div className="flex items-center gap-1">
              <Download size={8} style={{ color: theme.textVGhost }} />
              <span className="orbitron text-[7px] tracking-[0.22em]" style={{ color: theme.textVGhost }}>
                EXPORT
              </span>
            </div>

            <div className="flex gap-1">
              {['JSON', 'CSV', 'TXT'].map((item) => (
                <motion.button
                  key={item}
                  type="button"
                  whileTap={{ scale: 0.93 }}
                  onClick={() => exportConversation(item as 'JSON' | 'CSV' | 'TXT')}
                  className="flex-1 rounded-md border py-1.5 text-[7px]"
                  style={{ borderColor: '#ffffff0c', color: theme.textGhost, backgroundColor: '#ffffff05' }}
                >
                  {item}
                </motion.button>
              ))}
            </div>

            <div className="mt-auto border-t pt-3" style={{ borderColor: theme.borderDim }}>
              <motion.button
                type="button"
                whileTap={{ scale: 0.97 }}
                onClick={() => setShowSettings(true)}
                className="flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-[11px]"
                style={{ borderColor: '#ffffff12', backgroundColor: '#ffffff05', color: theme.textSec }}
              >
                <Settings size={12} />
                Configuracion
              </motion.button>
            </div>
          </div>
        </aside>

        <main className="relative flex min-w-0 flex-1 flex-col">
          <section className="relative border-b px-4 py-2.5" style={{ borderColor: theme.borderDim }}>
            <div
              className="pointer-events-none absolute inset-0"
              style={{ background: `radial-gradient(ellipse at 50% -30%, ${activeModeColor}09, transparent 60%)` }}
            />

            <div className="relative flex flex-wrap items-center gap-2.5">
              {compactUi ? (
                <button
                  type="button"
                  onClick={() => setSidebarOpen((prev) => !prev)}
                  className="flex h-8 w-8 items-center justify-center rounded-xl border"
                  style={{ borderColor: `${theme.primary}20`, color: theme.primary, backgroundColor: `${theme.primary}10` }}
                >
                  <Menu size={12} />
                </button>
              ) : null}

              <div
                className="relative flex items-center gap-2 overflow-hidden rounded-xl border px-3 py-1.5"
                style={{
                  clipPath: 'polygon(0 0, calc(100% - 6px) 0, 100% 6px, 100% 100%, 0 100%)',
                  borderColor: `${activeModeColor}35`,
                  backgroundColor: `${activeModeColor}10`,
                }}
              >
                <span className="absolute right-[6px] top-0 h-px w-[6px]" style={{ backgroundColor: activeModeColor, opacity: 0.8 }} />
                <span className="absolute right-0 top-0 h-[6px] w-px" style={{ backgroundColor: activeModeColor, opacity: 0.8 }} />
                <activeModeInfo.icon size={12} style={{ color: activeModeColor }} />
                <span className="text-[11px] font-semibold" style={{ color: activeModeColor }}>
                  {activeModeInfo.label}
                </span>
                <span className="orbitron rounded-md border px-1 py-[1px] text-[7px]" style={{ borderColor: `${activeModeColor}30`, color: activeModeColor }}>
                  {activeModeInfo.lang}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setSysAudio((prev) => !prev)}
                className="flex items-center gap-2 rounded-xl border px-3 py-1.5 text-[11px]"
                aria-label="Alternar audio del sistema"
                style={{
                  borderColor: sysAudio ? `${theme.primary}22` : '#ffffff12',
                  backgroundColor: sysAudio ? `${theme.primary}09` : '#ffffff05',
                  color: sysAudio ? theme.primary : theme.textGhost,
                }}
              >
                {sysAudio ? <Monitor size={12} /> : <MonitorOff size={12} />}
                {!compactUi ? 'Sistema' : null}
                <Toggle on={sysAudio} color={theme.primary} />
              </button>

              <button
                type="button"
                onClick={() => setMicOn((prev) => !prev)}
                className="flex items-center gap-2 rounded-xl border px-3 py-1.5 text-[11px]"
                aria-label="Alternar microfono"
                style={{
                  borderColor: micOn ? `${theme.secondary}22` : '#ffffff12',
                  backgroundColor: micOn ? `${theme.secondary}09` : '#ffffff05',
                  color: micOn ? theme.secondary : theme.textGhost,
                }}
              >
                {micOn ? <Mic size={12} /> : <MicOff size={12} />}
                {!compactUi ? 'Mic' : null}
                <Toggle on={micOn} color={theme.secondary} />
              </button>

              {!compactUi ? <Waveform active={listening} color={theme.primary} /> : null}

              <AnimatePresence>
                {listening ? (
                  <motion.div
                    key="rec-timer"
                    initial={{ opacity: 0, scale: 0.8 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.8 }}
                    className="flex items-center gap-2 rounded-xl border px-3 py-1.5"
                    style={{ backgroundColor: `${theme.danger}0a`, borderColor: `${theme.danger}22` }}
                  >
                    <motion.span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: theme.danger }}
                      animate={{ opacity: [1, 0.15, 1] }}
                      transition={{ duration: MOTION_TEMPO.blink, repeat: Number.POSITIVE_INFINITY }}
                    />
                    <span className="mono text-[9px]" style={{ color: theme.danger }}>
                      {formatElapsed(elapsed)}
                    </span>
                  </motion.div>
                ) : null}
              </AnimatePresence>

              <div className="ml-auto flex items-center gap-1.5">
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  onClick={startListening}
                  className="relative overflow-hidden rounded-xl border px-4 py-2 text-[11px] font-semibold"
                  style={{
                    clipPath: !listening
                      ? 'polygon(0 0, calc(100% - 6px) 0, 100% 6px, 100% 100%, 0 100%)'
                      : undefined,
                    borderColor: listening ? `${theme.danger}44` : `${theme.primary}32`,
                    background: listening
                      ? `linear-gradient(135deg, ${theme.danger}16, ${theme.danger}0c)`
                      : `linear-gradient(135deg, ${theme.primary}20, ${theme.primaryDeep}20)`,
                    color: listening ? theme.danger : theme.textPrimary,
                  }}
                >
                  {!listening ? (
                    <motion.span
                      className="pointer-events-none absolute inset-0"
                      style={{ background: `linear-gradient(135deg, ${theme.primary}00, ${theme.primary}24, ${theme.primary}00)` }}
                      animate={{ opacity: [0, 0.12, 0] }}
                      transition={{ duration: MOTION_TEMPO.pulseMedium, repeat: Number.POSITIVE_INFINITY }}
                    />
                  ) : null}
                  <span className="relative flex items-center gap-2">
                    {listening ? <Square size={12} /> : <Play size={12} />}
                    {listening ? 'Detener' : compactUi ? 'Escuchar' : 'Iniciar escucha'}
                  </span>
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.95 }}
                  onClick={resetConversation}
                  className="flex h-9 w-9 items-center justify-center rounded-xl border"
                  style={{ borderColor: '#ffffff12', color: theme.textGhost, backgroundColor: '#ffffff05' }}
                >
                  <Trash2 size={12} />
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.95 }}
                  onClick={refreshStats}
                  className="flex h-9 w-9 items-center justify-center rounded-xl border"
                  style={{ borderColor: '#ffffff12', color: theme.textGhost, backgroundColor: '#ffffff05' }}
                >
                  <RefreshCw size={12} />
                </motion.button>
              </div>
            </div>
          </section>

          <section className="relative min-h-0 flex-1 overflow-hidden">
            <div className="absolute inset-0 aria-grid-28" />
            <div
              className="pointer-events-none absolute inset-0"
              style={{ background: `radial-gradient(ellipse at 50% 100%, ${activeModeColor}05, transparent 55%)` }}
            />

            {!compactUi ? (
              <>
                <div className="absolute right-4 top-4">
                  <div className="relative h-14 w-14">
                    <Corners color={activeModeColor} size={14} op={0.14} />
                  </div>
                </div>

                <div className="absolute bottom-4 left-4">
                  <div className="relative h-14 w-14">
                    <Corners color={activeModeColor} size={14} op={0.07} />
                  </div>
                </div>
              </>
            ) : null}

            <div className={`aria-soft-scrollbar relative z-10 h-full overflow-y-auto ${compactUi ? 'p-3' : 'p-4'}`}>
              <AnimatePresence mode="popLayout">
                {messages.length === 0 ? (
                  <motion.div
                    key="empty"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    className="flex h-full flex-col items-center justify-center"
                  >
                    <motion.div
                      className="relative mb-6 flex h-16 w-16 items-center justify-center"
                      style={{
                        clipPath: 'polygon(12% 0, 88% 0, 100% 12%, 100% 88%, 88% 100%, 12% 100%, 0 88%, 0 12%)',
                        backgroundColor: `${theme.primary}12`,
                        border: `1px solid ${theme.primary}35`,
                      }}
                      animate={{ boxShadow: ['0 0 0 #00000000', `0 0 40px ${theme.primary}45`, '0 0 0 #00000000'] }}
                      transition={{ duration: MOTION_TEMPO.pulseSlow, repeat: Number.POSITIVE_INFINITY }}
                    >
                      <Zap size={22} style={{ color: theme.primary }} />
                    </motion.div>

                    {[
                      'SISTEMAS READY',
                      'AGUARDANDO AUDIO INPUT',
                      'STT PIPELINE STANDBY',
                    ].map((line, idx) => (
                      <div key={line} className="mb-2 flex items-center gap-2">
                        <motion.span
                          className="h-1 w-1 rounded-full"
                          style={{ backgroundColor: theme.primary }}
                          animate={{ opacity: [0.35, 1, 0.35] }}
                          transition={{ duration: MOTION_TEMPO.pulseFast, repeat: Number.POSITIVE_INFINITY, delay: idx * 0.25 }}
                        />
                        <span className="orbitron text-[8px] tracking-[0.2em]" style={{ color: theme.textVGhost }}>
                          {line}
                        </span>
                      </div>
                    ))}
                  </motion.div>
                ) : (
                  <div className="space-y-3">
                    {messages.map((msg) => (
                      <MsgBubble
                        key={msg.id}
                        msg={msg}
                        primary={theme.primary}
                        secondary={theme.secondary}
                        bgDeep={theme.bgDeep}
                        copied={copiedId === msg.id}
                        speaking={speakingMessageId === msg.id}
                        onCopy={onCopy}
                        onSpeak={(id, content) => void speakWithKivaVoice(content, id)}
                        onStopSpeak={() => stopKivaVoice()}
                      />
                    ))}
                  </div>
                )}
              </AnimatePresence>
              <div ref={endRef} />
            </div>
          </section>

          <section className={`border-t ${compactUi ? 'p-2.5' : 'p-3'}`} style={{ borderColor: theme.borderDim }}>
            <div
              className="relative flex items-end gap-2 overflow-hidden rounded-lg border p-2"
              style={{
                backgroundColor: 'rgba(255,255,255,0.02)',
                borderColor: `${theme.primary}0e`,
                clipPath: 'polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 0 100%)',
              }}
            >
              <span className="absolute right-[8px] top-0 h-px w-[8px]" style={{ backgroundColor: theme.primary, opacity: 0.35 }} />
              <span className="absolute right-0 top-0 h-[8px] w-px" style={{ backgroundColor: theme.primary, opacity: 0.35 }} />

              <textarea
                rows={2}
                value={inputText}
                onChange={(event) => setInputText(event.target.value)}
                onKeyDown={onInputKeyDown}
                spellCheck={false}
                autoCorrect="off"
                className="flex-1 resize-none border-0 bg-transparent text-xs outline-none ring-0 focus:border-0 focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0"
                style={{ color: theme.textSec, caretColor: theme.primary, border: 'none', boxShadow: 'none' }}
                placeholder="Escribe una pregunta o mensaje manual..."
              />

              <motion.button
                type="button"
                whileTap={{ scale: 0.97 }}
                onClick={sendManualMessage}
                disabled={!inputText.trim()}
                className="flex shrink-0 items-center gap-1.5 rounded-md border px-3 py-2 text-[9px] transition-all disabled:opacity-40"
                style={{
                  borderColor: inputText.trim() ? `${theme.primary}32` : '#ffffff0a',
                  background: inputText.trim()
                    ? `linear-gradient(135deg, ${theme.primary}16, ${theme.primaryDeep}16)`
                    : 'rgba(255,255,255,0.02)',
                  color: inputText.trim() ? theme.primary : theme.textVGhost,
                  textShadow: inputText.trim() ? `0 0 10px ${theme.primary}50` : 'none',
                }}
              >
                <Send size={9} />
                Enviar
              </motion.button>
            </div>

            <div className="mt-1 flex items-center gap-1 px-1">
              <ArrowRight size={7} style={{ color: theme.textVGhost }} />
              <p className="text-[7px]" style={{ color: theme.textVGhost }}>
                Enter enviar · Shift+Enter nueva línea
              </p>
            </div>
          </section>
        </main>
      </div>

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
        onRuntimeSaved={handleRuntimeSaved}
      />
    </div>
  )
}
