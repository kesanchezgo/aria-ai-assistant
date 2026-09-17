import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Check,
  KeyRound,
  Layers,
  Mic,
  Monitor,
  Palette,
  Volume2,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { HUD_EASE } from '../motionTokens'
import { useTheme } from '../ThemeContext'
import { MemoryInspectorModal } from './MemoryInspectorModal'
import { APP_THEMES, DEFAULT_THEME_ID, type AppTheme } from '../themes'
import {
  DEFAULT_AUDIO_RUNTIME_OPTIONS,
  DEFAULT_CHAT_RUNTIME_OPTIONS,
  DEFAULT_OVERLAY_RUNTIME_OPTIONS,
  DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS,
  DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS,
  DEFAULT_VOICE_RUNTIME_OPTIONS,
  listChatModels,
  loadRuntimeConfig,
  probeRuntimeApi,
  probeRuntimeChat,
  probeRuntimeTranscription,
  probeVoiceService,
  saveRuntimeConfig,
  type ChatRuntimeUpdatePayload,
  type RuntimeConfigUpdatePayload,
  type RuntimeConfigResult,
} from '../../lib/runtimeBridge'
import { DEFAULT_API_RUNTIME_CONFIG } from '../../lib/ariaApi'

type SettingsTab =
  | 'appearance'
  | 'api'
  | 'chat'
  | 'stt'
  | 'audio'
  | 'voice'
  | 'overlay'
  | 'sessionHealth'

interface SettingsPanelProps {
  open: boolean
  onClose: () => void
  onRuntimeSaved?: (runtime: RuntimeConfigResult) => void
}

interface SettingsState {
  apiBaseUrl: string
  apiTimeoutSeconds: string
  apiRetryCount: string
  apiBackoffMs: string
  apiEnableStreaming: boolean
  apiStreamEndpoint: string
  apiAutoImportBundle: boolean
  apiSessionBundlePath: string
  apiStrictImportCheck: boolean
  apiBootstrapCaptureFile: string
  chatProvider: string
  chatBaseUrl: string
  chatEndpoint: string
  chatModel: string
  chatTimeoutSeconds: string
  chatApiKey: string
  chatHasApiKey: boolean
  chatApiKeyAction: 'keep' | 'replace' | 'delete'
  memoryEnabled: boolean
  memoryFreezeOwnerStylometry: boolean
  memoryActiveOperator: string
  sttEnabled: boolean
  sttEngine: string
  sttWhisperExePath: string
  sttWhisperModelPath: string
  sttThreads: string
  sttApiBaseUrl: string
  sttApiEndpoint: string
  sttApiKey: string
  sttModel: string
  sttLanguage: string
  sttPrompt: string
  sttTimeoutSeconds: string
  audioSilenceToCloseMs: string
  audioMaxTurnSeconds: string
  audioSpeechThreshold: string
  audioMinTurnMs: string
  audioTargetSource: string
  voiceEnabled: boolean
  voiceEngine: string
  voiceDevice: string
  voiceServiceBaseUrl: string
  voiceRefAudio: string
  voiceRefText: string
  voiceStyle: string
  voiceSpeed: string
  voiceNfeStep: string
  voiceExaggeration: string
  voiceVolume: string
  voiceWatermark: boolean
  voiceTimeoutSeconds: string
  overlayOpacity: string
  overlayTextSize: string
  overlayMaxMessages: string
  overlayAnchor: string
  overlayAnimate: boolean
  overlayRoleColor: boolean
  overlayThinkingDots: boolean
  sessionWarnBeforeSeconds: string
  sessionCheckIntervalSeconds: string
  sessionMinHealthySecondsLeft: string
  sessionAutoRecover: boolean
}

const ENGINE_OPTIONS = [
  'Puente ChatGPT (sesion, recomendado)',
  'Whisper local',
  'API compatible con OpenAI',
]

const DEFAULTS: SettingsState = {
  apiBaseUrl: DEFAULT_API_RUNTIME_CONFIG.baseUrl,
  apiTimeoutSeconds: String(DEFAULT_API_RUNTIME_CONFIG.timeoutSeconds),
  apiRetryCount: String(DEFAULT_API_RUNTIME_CONFIG.retryCount),
  apiBackoffMs: String(DEFAULT_API_RUNTIME_CONFIG.initialBackoffMs),
  apiEnableStreaming: true,
  apiStreamEndpoint: DEFAULT_API_RUNTIME_CONFIG.streamEndpointTemplate,
  apiAutoImportBundle: DEFAULT_API_RUNTIME_CONFIG.autoImportBundleOnEmptySessions,
  apiSessionBundlePath: DEFAULT_API_RUNTIME_CONFIG.sessionBundlePath,
  apiStrictImportCheck: DEFAULT_API_RUNTIME_CONFIG.sessionImportStrictCheck,
  apiBootstrapCaptureFile: DEFAULT_API_RUNTIME_CONFIG.bootstrapCaptureFile,
  chatProvider: DEFAULT_CHAT_RUNTIME_OPTIONS.provider,
  chatBaseUrl: DEFAULT_CHAT_RUNTIME_OPTIONS.baseUrl,
  chatEndpoint: DEFAULT_CHAT_RUNTIME_OPTIONS.endpoint,
  chatModel: DEFAULT_CHAT_RUNTIME_OPTIONS.model,
  chatTimeoutSeconds: String(DEFAULT_CHAT_RUNTIME_OPTIONS.timeoutSeconds),
  chatApiKey: '',
  chatHasApiKey: false,
  chatApiKeyAction: 'keep',
  memoryEnabled: true,
  memoryFreezeOwnerStylometry: false,
  memoryActiveOperator: 'owner',
  sttEnabled: DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.enabled,
  sttEngine: ENGINE_OPTIONS[0],
  sttWhisperExePath: DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.whisperExecutablePath,
  sttWhisperModelPath: DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.whisperModelPath,
  sttThreads: String(DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.whisperThreads),
  sttApiBaseUrl: DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.baseUrl,
  sttApiEndpoint: DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.endpoint,
  sttApiKey: '',
  sttModel: DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.model,
  sttLanguage: DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.language,
  sttPrompt: DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.prompt,
  sttTimeoutSeconds: String(DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.timeoutSeconds),
  audioSilenceToCloseMs: String(DEFAULT_AUDIO_RUNTIME_OPTIONS.silenceToCloseMs),
  audioMaxTurnSeconds: String(DEFAULT_AUDIO_RUNTIME_OPTIONS.maxTurnSeconds),
  audioSpeechThreshold: String(DEFAULT_AUDIO_RUNTIME_OPTIONS.speechDbThreshold),
  audioMinTurnMs: String(DEFAULT_AUDIO_RUNTIME_OPTIONS.minTurnDurationMs),
  audioTargetSource: DEFAULT_AUDIO_RUNTIME_OPTIONS.targetSource,
  voiceEnabled: DEFAULT_VOICE_RUNTIME_OPTIONS.enabled,
  voiceEngine: DEFAULT_VOICE_RUNTIME_OPTIONS.engine,
  voiceDevice: DEFAULT_VOICE_RUNTIME_OPTIONS.device,
  voiceServiceBaseUrl: DEFAULT_VOICE_RUNTIME_OPTIONS.serviceBaseUrl,
  voiceRefAudio: DEFAULT_VOICE_RUNTIME_OPTIONS.refAudio,
  voiceRefText: DEFAULT_VOICE_RUNTIME_OPTIONS.refText,
  voiceStyle: DEFAULT_VOICE_RUNTIME_OPTIONS.style,
  voiceSpeed: String(DEFAULT_VOICE_RUNTIME_OPTIONS.speed),
  voiceNfeStep: String(DEFAULT_VOICE_RUNTIME_OPTIONS.nfeStep),
  voiceExaggeration: String(DEFAULT_VOICE_RUNTIME_OPTIONS.exaggeration),
  voiceVolume: String(DEFAULT_VOICE_RUNTIME_OPTIONS.volume),
  voiceWatermark: DEFAULT_VOICE_RUNTIME_OPTIONS.watermark,
  voiceTimeoutSeconds: String(DEFAULT_VOICE_RUNTIME_OPTIONS.timeoutSeconds),
  overlayOpacity: String(Math.round(DEFAULT_OVERLAY_RUNTIME_OPTIONS.opacity * 100)),
  overlayTextSize: String(DEFAULT_OVERLAY_RUNTIME_OPTIONS.messageFontSize),
  overlayMaxMessages: String(DEFAULT_OVERLAY_RUNTIME_OPTIONS.maxMessages),
  overlayAnchor: 'Derecha (default)',
  overlayAnimate: DEFAULT_OVERLAY_RUNTIME_OPTIONS.enableAnimations,
  overlayRoleColor: DEFAULT_OVERLAY_RUNTIME_OPTIONS.enableRoleColors,
  overlayThinkingDots: DEFAULT_OVERLAY_RUNTIME_OPTIONS.showWaitingIndicator,
  sessionWarnBeforeSeconds: String(
    DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS.warnBeforeSeconds,
  ),
  sessionCheckIntervalSeconds: String(
    DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS.checkIntervalSeconds,
  ),
  sessionMinHealthySecondsLeft: String(
    DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS.minHealthySecondsLeft,
  ),
  sessionAutoRecover: DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS.autoRecover,
}

const TABS: Array<{ id: SettingsTab; label: string; icon: ReactNode }> = [
  { id: 'appearance', label: 'Apariencia', icon: <Palette size={14} /> },
  { id: 'api', label: 'Puente', icon: <KeyRound size={14} /> },
  { id: 'chat', label: 'Chat', icon: <Sparkles size={14} /> },
  { id: 'stt', label: 'STT', icon: <Mic size={14} /> },
  { id: 'audio', label: 'Audio', icon: <Monitor size={14} /> },
  { id: 'voice', label: 'Voz', icon: <Volume2 size={14} /> },
  { id: 'overlay', label: 'Overlay', icon: <Layers size={14} /> },
  { id: 'sessionHealth', label: 'Sesion', icon: <ShieldCheck size={14} /> },
]

const parseSliderValue = (value: string, fallback: number, min: number, max: number) => {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) {
    return fallback
  }

  return Math.max(min, Math.min(max, parsed))
}

const toInteger = (value: string, fallback: number, min: number, max: number) => {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) {
    return fallback
  }

  return Math.max(min, Math.min(max, Math.trunc(parsed)))
}

const toNumber = (value: string, fallback: number, min: number, max: number) => {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) {
    return fallback
  }

  return Math.max(min, Math.min(max, parsed))
}

const toEngineLabel = (engine: string) => {
  if (engine === 'BridgeSession') {
    return ENGINE_OPTIONS[0]
  }

  if (engine === 'OpenAiCompatible') {
    return 'API compatible con OpenAI'
  }

  return 'Whisper local'
}

const toEngineValue = (
  engineLabel: string,
): 'BridgeSession' | 'WhisperLocal' | 'OpenAiCompatible' => {
  const label = engineLabel.toLowerCase()

  if (label.includes('puente') || label.includes('sesion') || label.includes('sesión')) {
    return 'BridgeSession'
  }

  return label.includes('openai') ? 'OpenAiCompatible' : 'WhisperLocal'
}

const formToRuntimePayload = (form: SettingsState): RuntimeConfigUpdatePayload => {
  return {
    api: {
      baseUrl: form.apiBaseUrl,
      timeoutSeconds: toInteger(form.apiTimeoutSeconds, DEFAULT_API_RUNTIME_CONFIG.timeoutSeconds, 5, 240),
      retryCount: toInteger(form.apiRetryCount, DEFAULT_API_RUNTIME_CONFIG.retryCount, 0, 8),
      initialBackoffMs: toInteger(form.apiBackoffMs, DEFAULT_API_RUNTIME_CONFIG.initialBackoffMs, 100, 10_000),
      enableStreaming: form.apiEnableStreaming,
      streamEndpointTemplate: form.apiStreamEndpoint,
      autoImportBundleOnEmptySessions: form.apiAutoImportBundle,
      sessionBundlePath: form.apiSessionBundlePath,
      sessionImportStrictCheck: form.apiStrictImportCheck,
      bootstrapCaptureFile: form.apiBootstrapCaptureFile,
    },
    chat: {
      provider: form.chatProvider === 'OpenAiCompatible' ? 'OpenAiCompatible' : 'BridgeSession',
      baseUrl: form.chatBaseUrl,
      endpoint: form.chatEndpoint,
      model: form.chatModel,
      timeoutSeconds: toInteger(form.chatTimeoutSeconds, DEFAULT_CHAT_RUNTIME_OPTIONS.timeoutSeconds, 5, 240),
      apiKey: form.chatApiKey || undefined,
      apiKeyAction: form.chatApiKeyAction,
    },
    memory: {
      enabled: form.memoryEnabled,
      freezeOwnerStylometry: form.memoryFreezeOwnerStylometry,
      activeOperator: form.memoryActiveOperator.trim() || 'owner',
    },
    audio: {
      silenceToCloseMs: toInteger(form.audioSilenceToCloseMs, DEFAULT_AUDIO_RUNTIME_OPTIONS.silenceToCloseMs, 250, 20_000),
      maxTurnSeconds: toInteger(form.audioMaxTurnSeconds, DEFAULT_AUDIO_RUNTIME_OPTIONS.maxTurnSeconds, 4, 120),
      speechDbThreshold: toNumber(form.audioSpeechThreshold, DEFAULT_AUDIO_RUNTIME_OPTIONS.speechDbThreshold, -80, 0),
      minTurnDurationMs: toInteger(form.audioMinTurnMs, DEFAULT_AUDIO_RUNTIME_OPTIONS.minTurnDurationMs, 150, 20_000),
      targetSource: form.audioTargetSource === 'Microphone' ? 'Microphone' : 'SystemLoopback',
    },
    voice: {
      enabled: form.voiceEnabled,
      engine: form.voiceEngine === 'Chatterbox' ? 'Chatterbox' : 'F5',
      device: form.voiceDevice === 'cpu' ? 'cpu' : form.voiceDevice === 'cuda' ? 'cuda' : 'auto',
      serviceBaseUrl: form.voiceServiceBaseUrl,
      refAudio: form.voiceRefAudio,
      refText: form.voiceRefText,
      style: form.voiceStyle,
      speed: toNumber(form.voiceSpeed, DEFAULT_VOICE_RUNTIME_OPTIONS.speed, 0.5, 1.5),
      nfeStep: toInteger(form.voiceNfeStep, DEFAULT_VOICE_RUNTIME_OPTIONS.nfeStep, 4, 64),
      exaggeration: toNumber(form.voiceExaggeration, DEFAULT_VOICE_RUNTIME_OPTIONS.exaggeration, 0, 1),
      volume: toNumber(form.voiceVolume, DEFAULT_VOICE_RUNTIME_OPTIONS.volume, 0.1, 2),
      watermark: form.voiceWatermark,
      timeoutSeconds: toInteger(form.voiceTimeoutSeconds, DEFAULT_VOICE_RUNTIME_OPTIONS.timeoutSeconds, 10, 900),
    },
    transcription: {
      enabled: form.sttEnabled,
      engine: toEngineValue(form.sttEngine),
      whisperExecutablePath: form.sttWhisperExePath,
      whisperModelPath: form.sttWhisperModelPath,
      whisperThreads: toInteger(form.sttThreads, DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.whisperThreads, 1, 32),
      baseUrl: form.sttApiBaseUrl,
      endpoint: form.sttApiEndpoint,
      apiKey: form.sttApiKey,
      model: form.sttModel,
      language: form.sttLanguage,
      prompt: form.sttPrompt,
      timeoutSeconds: toInteger(form.sttTimeoutSeconds, DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.timeoutSeconds, 5, 240),
    },
    overlay: {
      opacity: toNumber(form.overlayOpacity, 90, 30, 100) / 100,
      messageFontSize: toInteger(form.overlayTextSize, DEFAULT_OVERLAY_RUNTIME_OPTIONS.messageFontSize, 10, 24),
      maxMessages: toInteger(form.overlayMaxMessages, DEFAULT_OVERLAY_RUNTIME_OPTIONS.maxMessages, 1, 60),
      enableAnimations: form.overlayAnimate,
      enableRoleColors: form.overlayRoleColor,
      showWaitingIndicator: form.overlayThinkingDots,
      dockSide: form.overlayAnchor.toLowerCase().includes('izquierda') ? 'Left' : 'Right',
    },
    sessionHealth: {
      warnBeforeSeconds: toInteger(
        form.sessionWarnBeforeSeconds,
        DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS.warnBeforeSeconds,
        30,
        86_400,
      ),
      checkIntervalSeconds: toInteger(
        form.sessionCheckIntervalSeconds,
        DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS.checkIntervalSeconds,
        15,
        1_800,
      ),
      minHealthySecondsLeft: toInteger(
        form.sessionMinHealthySecondsLeft,
        DEFAULT_SESSION_HEALTH_RUNTIME_OPTIONS.minHealthySecondsLeft,
        15,
        86_400,
      ),
      autoRecover: form.sessionAutoRecover,
    },
  }
}

const runtimeToForm = (runtime: RuntimeConfigResult): SettingsState => {
  return {
    apiBaseUrl: runtime.config.baseUrl,
    apiTimeoutSeconds: String(runtime.config.timeoutSeconds),
    apiRetryCount: String(runtime.config.retryCount),
    apiBackoffMs: String(runtime.config.initialBackoffMs),
    apiEnableStreaming: runtime.config.enableStreaming,
    apiStreamEndpoint: runtime.config.streamEndpointTemplate,
    apiAutoImportBundle: runtime.config.autoImportBundleOnEmptySessions,
    apiSessionBundlePath: runtime.config.sessionBundlePath,
    apiStrictImportCheck: runtime.config.sessionImportStrictCheck,
    apiBootstrapCaptureFile: runtime.config.bootstrapCaptureFile,
    chatProvider: runtime.chat.provider,
    chatBaseUrl: runtime.chat.baseUrl,
    chatEndpoint: runtime.chat.endpoint,
    chatModel: runtime.chat.model,
    chatTimeoutSeconds: String(runtime.chat.timeoutSeconds),
    chatApiKey: '',
    chatHasApiKey: runtime.chat.hasApiKey,
    chatApiKeyAction: 'keep',
    memoryEnabled: runtime.memory.enabled,
    memoryFreezeOwnerStylometry: runtime.memory.freeze_owner_stylometry,
    memoryActiveOperator: runtime.memory.active_operator,
    sttEnabled: runtime.transcription.enabled,
    sttEngine: toEngineLabel(runtime.transcription.engine),
    sttWhisperExePath: runtime.transcription.whisperExecutablePath,
    sttWhisperModelPath: runtime.transcription.whisperModelPath,
    sttThreads: String(runtime.transcription.whisperThreads),
    sttApiBaseUrl: runtime.transcription.baseUrl,
    sttApiEndpoint: runtime.transcription.endpoint,
    sttApiKey: runtime.transcription.apiKey,
    sttModel: runtime.transcription.model,
    sttLanguage: runtime.transcription.language,
    sttPrompt: runtime.transcription.prompt,
    sttTimeoutSeconds: String(runtime.transcription.timeoutSeconds),
    audioSilenceToCloseMs: String(runtime.audio.silenceToCloseMs),
    audioMaxTurnSeconds: String(runtime.audio.maxTurnSeconds),
    audioSpeechThreshold: String(runtime.audio.speechDbThreshold),
    audioMinTurnMs: String(runtime.audio.minTurnDurationMs),
    audioTargetSource: runtime.audio.targetSource,
    voiceEnabled: runtime.voice.enabled,
    voiceEngine: runtime.voice.engine,
    voiceDevice: (runtime.voice as { device?: string }).device === 'cpu' ? 'cpu' : (runtime.voice as { device?: string }).device === 'cuda' ? 'cuda' : 'auto',
    voiceServiceBaseUrl: runtime.voice.serviceBaseUrl,
    voiceRefAudio: runtime.voice.refAudio,
    voiceRefText: runtime.voice.refText,
    voiceStyle: runtime.voice.style,
    voiceSpeed: String(runtime.voice.speed),
    voiceNfeStep: String(runtime.voice.nfeStep),
    voiceExaggeration: String(runtime.voice.exaggeration),
    voiceVolume: String((runtime.voice as { volume?: number }).volume ?? 1.0),
    voiceWatermark: runtime.voice.watermark,
    voiceTimeoutSeconds: String(runtime.voice.timeoutSeconds),
    overlayOpacity: String(Math.round(runtime.overlay.opacity * 100)),
    overlayTextSize: String(runtime.overlay.messageFontSize),
    overlayMaxMessages: String(runtime.overlay.maxMessages),
    overlayAnchor: runtime.overlay.dockSide === 'Left' ? 'Izquierda' : 'Derecha (default)',
    overlayAnimate: runtime.overlay.enableAnimations,
    overlayRoleColor: runtime.overlay.enableRoleColors,
    overlayThinkingDots: runtime.overlay.showWaitingIndicator,
    sessionWarnBeforeSeconds: String(runtime.sessionHealth.warnBeforeSeconds),
    sessionCheckIntervalSeconds: String(runtime.sessionHealth.checkIntervalSeconds),
    sessionMinHealthySecondsLeft: String(runtime.sessionHealth.minHealthySecondsLeft),
    sessionAutoRecover: runtime.sessionHealth.autoRecover,
  }
}

function ThemeCard({
  selected,
  onClick,
  theme,
}: {
  selected: boolean
  onClick: () => void
  theme: AppTheme
}) {
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.98 }}
      onClick={onClick}
      className="relative rounded-2xl border p-3 text-left"
      style={{
        borderColor: selected ? `${theme.primary}35` : 'var(--aria-border-dim)',
        backgroundColor: selected ? `${theme.primary}12` : 'var(--aria-bg-card)',
        boxShadow: selected ? `0 0 22px ${theme.primary}16` : 'none',
      }}
    >
      <div className="absolute inset-x-3 top-3 h-8 overflow-hidden rounded-md" style={{ backgroundColor: theme.preview.bg }}>
        <div
          className="absolute inset-0"
          style={{
            background: `repeating-linear-gradient(0deg, transparent 0, transparent 2px, ${theme.scanline} 2px, ${theme.scanline} 4px)`,
          }}
        />
        <span
          className="absolute left-2 top-2 h-2 w-2 rounded-full"
          style={{ backgroundColor: theme.preview.primary, boxShadow: `0 0 10px ${theme.preview.primary}` }}
        />
        <div className="absolute bottom-1 left-2 flex items-end gap-[2px]">
          {[3, 5, 7, 4, 6].map((h, idx) => (
            <span
              key={`${theme.id}-preview-${idx}`}
              className="w-1 rounded-[2px]"
              style={{ height: h, backgroundColor: theme.preview.secondary }}
            />
          ))}
        </div>
      </div>

      <div className="mt-10 flex items-center gap-1">
        <span className="h-3 w-3 rounded-full" style={{ backgroundColor: theme.preview.primary }} />
        <span className="h-3 w-3 rounded-full" style={{ backgroundColor: theme.preview.secondary }} />
      </div>

      <div className="mt-2 orbitron text-[10px]" style={{ color: selected ? theme.primary : 'var(--aria-text-primary)' }}>
        {theme.name}
      </div>
      <div className="text-[8px]" style={{ color: 'var(--aria-text-ghost)' }}>
        {theme.description}
      </div>

      {selected ? (
        <div
          className="absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-full border"
          style={{ borderColor: `${theme.primary}55`, backgroundColor: `${theme.primary}14` }}
        >
          <Check size={11} style={{ color: theme.primary }} />
        </div>
      ) : null}
    </motion.button>
  )
}

function LabelCell({ label }: { label: string }) {
  return (
    <div className="orbitron pt-1 text-[10px] tracking-[0.18em] md:pt-2 md:text-[10px]" style={{ color: 'var(--aria-text-muted)' }}>
      {label}
    </div>
  )
}

function TextField({
  value,
  onChange,
  type = 'text',
}: {
  value: string
  onChange: (value: string) => void
  type?: 'text' | 'password'
}) {
  return (
    <input
      value={value}
      type={type}
      onChange={(event) => onChange(event.target.value)}
      className="h-10 w-full rounded-xl border px-3 text-[12px] outline-none"
      style={{
        backgroundColor: 'var(--aria-bg-card)',
        borderColor: 'var(--aria-border-dim)',
        color: 'var(--aria-text-primary)',
      }}
    />
  )
}

function SelectField({
  value,
  onChange,
  options,
}: {
  value: string
  onChange: (value: string) => void
  options: string[]
}) {
  return (
    <select
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="h-10 w-full rounded-xl border px-3 text-[12px] outline-none"
      style={{
        backgroundColor: 'var(--aria-bg-card)',
        borderColor: 'var(--aria-border-dim)',
        color: 'var(--aria-text-primary)',
      }}
    >
      {options.map((option) => (
        <option key={option} value={option}>
          {option}
        </option>
      ))}
    </select>
  )
}

function CheckRow({
  checked,
  label,
  onToggle,
}: {
  checked: boolean
  label: string
  onToggle: () => void
}) {
  return (
    <button type="button" onClick={onToggle} className="flex items-center gap-2 py-1">
      <span
        className="flex h-4 w-4 items-center justify-center rounded-md border"
        style={{
          borderColor: checked ? 'var(--aria-primary)' : 'var(--aria-border-dim)',
          backgroundColor: checked ? 'var(--aria-primary)' : 'transparent',
        }}
      >
        {checked ? <Check size={10} color="#0b1223" /> : null}
      </span>
      <span className="text-[12px]" style={{ color: 'var(--aria-text-sec)' }}>
        {label}
      </span>
    </button>
  )
}

export default function SettingsPanel({ open, onClose, onRuntimeSaved }: SettingsPanelProps) {
  const { theme, themeId, setThemeId } = useTheme()
  const [activeTab, setActiveTab] = useState<SettingsTab>('appearance')
  const [form, setForm] = useState<SettingsState>(DEFAULTS)
  const [probeState, setProbeState] = useState<'idle' | 'loading' | 'ok' | 'error'>('idle')
  const [probeMessage, setProbeMessage] = useState('')
  const [chatModels, setChatModels] = useState<Array<{ id: string; free: boolean }>>([])
  const [chatProbeState, setChatProbeState] = useState<'idle' | 'loading' | 'ok' | 'error'>('idle')
  const [memoryInspectorOpen, setMemoryInspectorOpen] = useState(false)
  const [voiceProbeState, setVoiceProbeState] = useState<'idle' | 'loading' | 'ok' | 'error'>('idle')
  const [voiceProbeMessage, setVoiceProbeMessage] = useState('')
  const [chatProbeMessage, setChatProbeMessage] = useState('')
  const [modelsLoading, setModelsLoading] = useState(false)
  const [sttProbeState, setSttProbeState] = useState<'idle' | 'loading' | 'ok' | 'error'>('idle')
  const [sttProbeMessage, setSttProbeMessage] = useState('')
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'ok' | 'error'>('idle')
  const [saveMessage, setSaveMessage] = useState('')
  const [memoryResetState, setMemoryResetState] = useState<'idle' | 'resetting' | 'ok' | 'error'>('idle')
  const [memoryResetMessage, setMemoryResetMessage] = useState('')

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
  }, [open, onClose])

  const subtitle = useMemo(() => {
    if (activeTab === 'api') {
      return 'Configuracion de API y sesiones'
    }
    if (activeTab === 'chat') {
      return 'Proveedor de chat, modelo y credencial segura'
    }
    if (activeTab === 'stt') {
      return 'Configuracion STT y transcripcion'
    }
    if (activeTab === 'voice') {
      return 'Clon de voz local (TTS) para que KIVA hable'
    }
    if (activeTab === 'audio') {
      return 'Parametros de captura y turn detection'
    }
    if (activeTab === 'overlay') {
      return 'Ajustes visuales del panel overlay'
    }
    if (activeTab === 'sessionHealth') {
      return 'Watchdog de sesion y politicas de recuperacion'
    }
    return 'Tema global y apariencia HUD'
  }, [activeTab])

  const updateField = <K extends keyof SettingsState>(key: K, value: SettingsState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  useEffect(() => {
    if (!open) {
      return
    }

    let alive = true

    void (async () => {
      const runtime = await loadRuntimeConfig()
      if (!alive) {
        return
      }

      setForm(runtimeToForm(runtime))
      setProbeState('idle')
      setProbeMessage('')
      setSttProbeState('idle')
      setSttProbeMessage('')
      setVoiceProbeState('idle')
      setVoiceProbeMessage('')
      setSaveState('idle')
      setSaveMessage('')
      setMemoryResetState('idle')
      setMemoryResetMessage('')
    })()

    return () => {
      alive = false
    }
  }, [open])

  const restoreDefaults = () => {
    setForm(DEFAULTS)
    setThemeId(DEFAULT_THEME_ID)
    setProbeState('idle')
    setProbeMessage('')
    setSttProbeState('idle')
    setSttProbeMessage('')
    setVoiceProbeState('idle')
    setVoiceProbeMessage('')
    setSaveState('idle')
    setSaveMessage('')
    setMemoryResetState('idle')
    setMemoryResetMessage('')
  }

  const runFactoryReset = async () => {
    if (!window.ariaDesktop?.memoryFactoryReset) {
      setMemoryResetState('error')
      setMemoryResetMessage('El reset de memoria solo está disponible en la aplicación de escritorio.')
      return
    }
    if (!window.confirm('Esto borrará toda la memoria de KIVA, incluyendo recuerdos, tareas, estilometría, vínculos, aspiraciones y forense. El esquema se conservará. ¿Continuar?')) {
      return
    }
    if (window.prompt('Medida de seguridad: escribe RESET para confirmar la destrucción total de datos.') !== 'RESET') {
      setMemoryResetState('error')
      setMemoryResetMessage('Reset cancelado: la confirmación escrita no coincidió.')
      return
    }
    setMemoryResetState('resetting')
    setMemoryResetMessage('Borrando memoria y verificando índices...')
    const result = await window.ariaDesktop.memoryFactoryReset({ confirmed: true })
    if (!result.ok || !result.data) {
      setMemoryResetState('error')
      setMemoryResetMessage(result.error || 'No se pudo completar el reset.')
      return
    }
    const remaining = Object.entries(result.data.after).filter(([, count]) => count !== 0)
    setMemoryResetState(remaining.length === 0 ? 'ok' : 'error')
    setMemoryResetMessage(
      remaining.length === 0
        ? `Memoria reiniciada. Esquema v${result.data.userVersion} conservado.`
        : `Reset incompleto: quedan ${remaining.map(([table, count]) => `${table}=${count}`).join(', ')}.`,
    )
  }

  const runProbe = async () => {
    setProbeState('loading')
    setProbeMessage('')

    const result = await probeRuntimeApi(formToRuntimePayload(form).api)
    if (result.ok) {
      setProbeState('ok')
      setProbeMessage(`API reachable · sesiones activas: ${Math.max(0, result.activeSessions || 0)}`)
      return
    }

    setProbeState('error')
    setProbeMessage(result.error || 'Error al conectar con la API.')
  }

  const chatPayload = (): ChatRuntimeUpdatePayload => ({
    provider: form.chatProvider === 'OpenAiCompatible' ? 'OpenAiCompatible' : 'BridgeSession',
    baseUrl: form.chatBaseUrl,
    endpoint: form.chatEndpoint,
    model: form.chatModel,
    timeoutSeconds: toInteger(form.chatTimeoutSeconds, DEFAULT_CHAT_RUNTIME_OPTIONS.timeoutSeconds, 5, 240),
  })

  const runChatProbe = async () => {
    setChatProbeState('loading')
    setChatProbeMessage('')
    const result = await probeRuntimeChat(chatPayload())
    setChatProbeState(result.ok ? 'ok' : 'error')
    setChatProbeMessage(result.ok ? `Proveedor ${'provider' in result && result.provider ? result.provider : form.chatProvider} operativo.` : result.error || 'No se pudo validar el proveedor.')
  }

  const loadModels = async () => {
    setModelsLoading(true)
    const result = await listChatModels(chatPayload())
    setModelsLoading(false)
    if (result.ok) {
      setChatModels(result.models)
      setChatProbeState('ok')
      setChatProbeMessage(`${result.models.length} modelos disponibles.`)
    } else {
      setChatProbeState('error')
      setChatProbeMessage(result.error || 'No se pudieron listar modelos.')
    }
  }

  const runVoiceProbe = async () => {
    setVoiceProbeState('loading')
    setVoiceProbeMessage('')
    const result = await probeVoiceService()
    if (result.ok) {
      setVoiceProbeState('ok')
      const rec = result.recommend
      const recText = rec?.device ? ` · recomienda ${rec.device}${rec.torch_build ? ` (${rec.torch_build})` : ''}${typeof rec.free_mib === 'number' ? ` · VRAM libre ${rec.free_mib}MB` : ''}` : ''
      const devText = result.device ? ` en ${result.device}` : ''
      setVoiceProbeMessage(`Motor ${result.engine || ''}${devText} operativo${result.latencyMs ? ` · ${result.latencyMs} ms` : ''}.${recText}`)
      return
    }

    setVoiceProbeState('error')
    setVoiceProbeMessage(result.error || 'Servicio de voz no disponible.')
  }

  const runSttProbe = async () => {
    setSttProbeState('loading')
    setSttProbeMessage('')

    const result = await probeRuntimeTranscription(formToRuntimePayload(form).transcription)
    if (result.ok) {
      setSttProbeState('ok')
      setSttProbeMessage(`Motor ${result.engine || 'STT'} operativo.`)
      return
    }

    setSttProbeState('error')
    setSttProbeMessage(result.error || 'No se pudo validar STT.')
  }

  const saveChanges = async () => {
    setSaveState('saving')
    setSaveMessage('')

    const payload = formToRuntimePayload(form)
    const saved = await saveRuntimeConfig(payload)
    if (!saved.ok) {
      setSaveState('error')
      setSaveMessage(saved.error || 'No se pudieron guardar cambios en appsettings.json')
      return
    }

    const runtime = await loadRuntimeConfig()
    setForm(runtimeToForm(runtime))
    onRuntimeSaved?.(runtime)

    setSaveState('ok')
    setSaveMessage('Configuracion guardada y aplicada al runtime desktop.')
    window.setTimeout(() => {
      setSaveState((prev) => (prev === 'ok' ? 'idle' : prev))
      setSaveMessage((prev) => (prev === 'Configuracion guardada y aplicada al runtime desktop.' ? '' : prev))
    }, 2200)
  }

  if (!open) {
    return null
  }

  return (
    <AnimatePresence>
      <motion.div
        key="settings-modal"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="absolute inset-0 z-50 flex items-center justify-center p-4"
        style={{ backgroundColor: `${theme.bgDeep}ee`, backdropFilter: 'blur(12px)' }}
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, y: 12, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.97 }}
          transition={{ duration: 0.2, ease: HUD_EASE }}
          className="relative flex max-h-full w-full max-w-[760px] flex-col overflow-hidden rounded-2xl border"
          style={{ backgroundColor: theme.bg, borderColor: theme.border, boxShadow: '0 32px 80px #000000b3' }}
          onClick={(event) => event.stopPropagation()}
        >
          <header className="relative border-b px-4 py-4 sm:px-7 sm:py-5" style={{ borderColor: theme.borderDim }}>
            <div className="flex items-start gap-3">
              <div
                className="flex h-9 w-9 items-center justify-center rounded-xl"
                style={{ background: `linear-gradient(135deg, ${theme.primary}, ${theme.primaryDeep})` }}
              >
                <SlidersHorizontal size={17} color="#ffffff" />
              </div>
              <div className="min-w-0">
                <h2 className="text-[22px] font-semibold leading-tight sm:text-[30px]" style={{ color: theme.textPrimary }}>
                  Configuracion de la app
                </h2>
                <p className="mt-1 text-[12px]" style={{ color: theme.textGhost }}>
                  Todo se configura desde aqui, sin editar JSON a mano.
                </p>
                <p className="text-[12px]" style={{ color: theme.textVGhost }}>
                  API, STT y audio se aplican al reiniciar. El tema se aplica al instante.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-xl sm:right-6 sm:top-6 sm:h-10 sm:w-10"
              style={{ backgroundColor: theme.bgCard, color: theme.textGhost }}
            >
              <X size={18} />
            </button>
          </header>

          <div className="border-b px-4 sm:px-7" style={{ borderColor: theme.borderDim }}>
            <div className="aria-scrollbar-none flex gap-4 overflow-x-auto sm:flex-wrap sm:gap-6">
              {TABS.map((tab) => {
                const active = tab.id === activeTab
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className="orbitron flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 py-3 text-[11px] sm:py-4 sm:text-[12px]"
                    style={{
                      color: active ? theme.primary : theme.textGhost,
                      borderBottomColor: active ? theme.primary : 'transparent',
                    }}
                  >
                    {tab.icon}
                    {tab.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="aria-soft-scrollbar flex-1 overflow-y-auto px-4 py-4 sm:px-7 sm:py-6">
            <p className="mb-5 text-[11px]" style={{ color: theme.textVGhost }}>
              {subtitle}
            </p>

            {activeTab === 'appearance' ? (
              <div>
                <div className="orbitron mb-4 text-[11px] tracking-[0.2em]" style={{ color: theme.textVGhost }}>
                  Tema de color
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {APP_THEMES.map((targetTheme) => (
                    <ThemeCard
                      key={targetTheme.id}
                      theme={targetTheme}
                      selected={themeId === targetTheme.id}
                      onClick={() => setThemeId(targetTheme.id)}
                    />
                  ))}
                </div>
                <p className="mt-4 text-[11px]" style={{ color: theme.textGhost }}>
                  El tema se aplica de inmediato a toda la interfaz. Los dos primeros son los mas oscuros,
                  Dusk y Sage tienen fondos mas suaves y respirables.
                </p>
              </div>
            ) : null}

            {activeTab === 'api' ? (
              <div className="grid grid-cols-1 gap-y-3 md:grid-cols-[180px_1fr] md:gap-x-8">
                <LabelCell label="Base URL" />
                <TextField value={form.apiBaseUrl} onChange={(value) => updateField('apiBaseUrl', value)} />

                <LabelCell label="Timeout (segundos)" />
                <TextField value={form.apiTimeoutSeconds} onChange={(value) => updateField('apiTimeoutSeconds', value)} />

                <LabelCell label="Retry count" />
                <TextField value={form.apiRetryCount} onChange={(value) => updateField('apiRetryCount', value)} />

                <LabelCell label="Backoff inicial (ms)" />
                <TextField value={form.apiBackoffMs} onChange={(value) => updateField('apiBackoffMs', value)} />

                <LabelCell label="Streaming endpoint template" />
                <TextField value={form.apiStreamEndpoint} onChange={(value) => updateField('apiStreamEndpoint', value)} />

                <LabelCell label="Opciones" />
                <div>
                  <CheckRow
                    checked={form.apiEnableStreaming}
                    label="Habilitar streaming"
                    onToggle={() => updateField('apiEnableStreaming', !form.apiEnableStreaming)}
                  />
                  <CheckRow
                    checked={form.apiAutoImportBundle}
                    label="Auto-importar bundle si sessions = 0"
                    onToggle={() => updateField('apiAutoImportBundle', !form.apiAutoImportBundle)}
                  />
                </div>

                <LabelCell label="Session bundle path (JSON)" />
                <TextField value={form.apiSessionBundlePath} onChange={(value) => updateField('apiSessionBundlePath', value)} />

                <LabelCell label="Import strictcheck" />
                <div>
                  <CheckRow
                    checked={form.apiStrictImportCheck}
                    label="Import strictcheck"
                    onToggle={() => updateField('apiStrictImportCheck', !form.apiStrictImportCheck)}
                  />
                </div>

                <LabelCell label="Bootstrap capture file" />
                <TextField value={form.apiBootstrapCaptureFile} onChange={(value) => updateField('apiBootstrapCaptureFile', value)} />

                <LabelCell label="" />
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      void runProbe()
                    }}
                    className="h-10 rounded-xl border px-5 orbitron text-[12px]"
                    style={{ borderColor: theme.primaryDim, color: theme.primary, backgroundColor: `${theme.primary}10` }}
                  >
                    {probeState === 'loading' ? 'Probando...' : 'Probar API + sesiones'}
                  </button>
                  {probeState === 'ok' ? (
                    <p className="mt-2 text-[11px]" style={{ color: theme.success }}>
                      {probeMessage || 'API reachable y sesiones detectadas.'}
                    </p>
                  ) : null}
                  {probeState === 'error' ? (
                    <p className="mt-2 text-[11px]" style={{ color: theme.danger }}>
                      {probeMessage || 'Error al conectar. Revisa Base URL o token.'}
                    </p>
                  ) : null}
                </div>
              </div>
            ) : null}

            {activeTab === 'chat' ? (
              <div className="grid grid-cols-1 gap-y-3 md:grid-cols-[180px_1fr] md:gap-x-8">
                <LabelCell label="Proveedor" />
                <SelectField value={form.chatProvider} onChange={(value) => updateField('chatProvider', value)} options={['BridgeSession', 'OpenAiCompatible']} />

                <LabelCell label="Memoria cognitiva" />
                <div>
                  <CheckRow
                    checked={form.memoryEnabled}
                    label="Habilitar memoria (KIVA recuerda)"
                    onToggle={() => updateField('memoryEnabled', !form.memoryEnabled)}
                  />
                  <CheckRow
                    checked={form.memoryFreezeOwnerStylometry}
                    label="Congelar estilometría del Creador"
                    onToggle={() => updateField('memoryFreezeOwnerStylometry', !form.memoryFreezeOwnerStylometry)}
                  />
                  <div className="mt-3">
                    <LabelCell label="Operador activo" />
                    <TextField value={form.memoryActiveOperator} onChange={(value) => updateField('memoryActiveOperator', value)} />
                    <p className="mt-1 text-[10px] opacity-70">owner conserva la memoria fundacional; otro ID usa un tenant aislado.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMemoryInspectorOpen(true)}
                    className="orbitron"
                    style={{
                      marginTop: 8,
                      fontSize: 9,
                      letterSpacing: 1.4,
                      padding: '7px 12px',
                      borderRadius: 8,
                      cursor: 'pointer',
                      border: `1px solid ${theme.primaryDim}`,
                      color: theme.primary,
                      background: 'transparent',
                    }}
                  >
                    INSPECCIONAR MEMORIA
                  </button>
                  <button
                    type="button"
                    onClick={() => void runFactoryReset()}
                    disabled={memoryResetState === 'resetting'}
                    className="orbitron"
                    style={{
                      marginTop: 8,
                      marginLeft: 8,
                      fontSize: 9,
                      letterSpacing: 1.4,
                      padding: '7px 12px',
                      borderRadius: 8,
                      cursor: memoryResetState === 'resetting' ? 'wait' : 'pointer',
                      border: `1px solid ${theme.danger}`,
                      color: theme.danger,
                      background: 'transparent',
                      opacity: memoryResetState === 'resetting' ? 0.6 : 1,
                    }}
                  >
                    {memoryResetState === 'resetting' ? 'REINICIANDO...' : 'REINICIAR MEMORIA DE FÁBRICA'}
                  </button>
                  {memoryResetMessage ? (
                    <p
                      className="mt-2 text-[10px]"
                      style={{ color: memoryResetState === 'ok' ? theme.success : memoryResetState === 'error' ? theme.danger : theme.textVGhost }}
                    >
                      {memoryResetMessage}
                    </p>
                  ) : null}
                </div>

                <LabelCell label="Base URL" />
                <TextField value={form.chatBaseUrl} onChange={(value) => updateField('chatBaseUrl', value)} />

                <LabelCell label="Endpoint" />
                <TextField value={form.chatEndpoint} onChange={(value) => updateField('chatEndpoint', value)} />

                <LabelCell label="Modelo" />
                <div className="space-y-2">
                  <TextField value={form.chatModel} onChange={(value) => updateField('chatModel', value)} />
                  {chatModels.length > 0 ? (
                    <select value={form.chatModel} onChange={(event) => updateField('chatModel', event.target.value)} className="h-10 w-full rounded-xl border px-3 text-[12px] outline-none" style={{ backgroundColor: 'var(--aria-bg-card)', borderColor: 'var(--aria-border-dim)', color: 'var(--aria-text-primary)' }}>
                      {!chatModels.some((model) => model.id === form.chatModel) ? <option value={form.chatModel}>{form.chatModel}</option> : null}
                      {chatModels.map((model) => <option key={model.id} value={model.id}>{model.free ? 'Gratis' : 'Pago'} · {model.id}</option>)}
                    </select>
                  ) : null}
                </div>

                <LabelCell label="Timeout (segundos)" />
                <TextField value={form.chatTimeoutSeconds} onChange={(value) => updateField('chatTimeoutSeconds', value)} />

                <LabelCell label="API key" />
                <div className="space-y-2">
                  <TextField type="password" value={form.chatApiKey} onChange={(value) => setForm((prev) => ({ ...prev, chatApiKey: value, chatApiKeyAction: value ? 'replace' : prev.chatApiKeyAction }))} />
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[11px]" style={{ color: form.chatHasApiKey && form.chatApiKeyAction !== 'delete' ? theme.success : theme.textVGhost }}>
                      {form.chatApiKeyAction === 'delete' ? 'La clave se borrará al guardar.' : form.chatHasApiKey ? 'Clave cifrada almacenada.' : 'Sin clave almacenada.'}
                    </span>
                    <button type="button" onClick={() => setForm((prev) => ({ ...prev, chatApiKey: '', chatApiKeyAction: 'delete' }))} className="rounded-lg border px-3 py-1.5 text-[11px]" style={{ borderColor: theme.danger, color: theme.danger }}>Borrar clave</button>
                  </div>
                </div>

                <LabelCell label="Acciones" />
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => void loadModels()} disabled={modelsLoading || form.chatProvider !== 'OpenAiCompatible'} className="h-10 rounded-xl border px-4 orbitron text-[11px]" style={{ borderColor: theme.primaryDim, color: theme.primary }}>{modelsLoading ? 'Listando...' : 'Listar modelos'}</button>
                  <button type="button" onClick={() => void runChatProbe()} className="h-10 rounded-xl border px-4 orbitron text-[11px]" style={{ borderColor: theme.secondaryDim, color: theme.secondary }}>{chatProbeState === 'loading' ? 'Probando...' : 'Probar chat'}</button>
                  {chatProbeMessage ? <p className="w-full text-[11px]" style={{ color: chatProbeState === 'error' ? theme.danger : theme.success }}>{chatProbeMessage}</p> : null}
                  <p className="w-full text-[11px]" style={{ color: theme.textVGhost }}>La clave se cifra con Electron safeStorage y nunca vuelve al renderer. Guarda una clave nueva antes de listar o probar modelos.</p>
                </div>
              </div>
            ) : null}

            {activeTab === 'stt' ? (
              <div className="grid grid-cols-1 gap-y-3 md:grid-cols-[180px_1fr] md:gap-x-8">
                <LabelCell label="Estado" />
                <div>
                  <CheckRow
                    checked={form.sttEnabled}
                    label="Habilitar STT"
                    onToggle={() => updateField('sttEnabled', !form.sttEnabled)}
                  />
                </div>

                <LabelCell label="Motor" />
                <SelectField
                  value={form.sttEngine}
                  onChange={(value) => updateField('sttEngine', value)}
                  options={ENGINE_OPTIONS}
                />

                <LabelCell label="Whisper exe path" />
                <TextField value={form.sttWhisperExePath} onChange={(value) => updateField('sttWhisperExePath', value)} />

                <LabelCell label="Whisper model path" />
                <TextField value={form.sttWhisperModelPath} onChange={(value) => updateField('sttWhisperModelPath', value)} />

                <LabelCell label="Whisper threads" />
                <TextField value={form.sttThreads} onChange={(value) => updateField('sttThreads', value)} />

                <LabelCell label="Base URL (solo API)" />
                <TextField value={form.sttApiBaseUrl} onChange={(value) => updateField('sttApiBaseUrl', value)} />

                <LabelCell label="Endpoint (solo API)" />
                <TextField value={form.sttApiEndpoint} onChange={(value) => updateField('sttApiEndpoint', value)} />

                <LabelCell label="API key (solo API)" />
                <TextField type="password" value={form.sttApiKey} onChange={(value) => updateField('sttApiKey', value)} />

                <LabelCell label="Modelo (solo API)" />
                <TextField value={form.sttModel} onChange={(value) => updateField('sttModel', value)} />

                <LabelCell label="Idioma" />
                <TextField value={form.sttLanguage} onChange={(value) => updateField('sttLanguage', value)} />

                <LabelCell label="Prompt" />
                <TextField value={form.sttPrompt} onChange={(value) => updateField('sttPrompt', value)} />

                <LabelCell label="Timeout (segundos)" />
                <TextField value={form.sttTimeoutSeconds} onChange={(value) => updateField('sttTimeoutSeconds', value)} />

                <LabelCell label="" />
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      void runSttProbe()
                    }}
                    className="h-10 rounded-xl border px-5 orbitron text-[12px]"
                    style={{ borderColor: theme.secondaryDim, color: theme.secondary, backgroundColor: `${theme.secondary}10` }}
                  >
                    {sttProbeState === 'loading' ? 'Probando STT...' : 'Probar STT local'}
                  </button>
                  {sttProbeState === 'ok' ? (
                    <p className="mt-2 text-[11px]" style={{ color: theme.success }}>
                      {sttProbeMessage || 'STT validado correctamente.'}
                    </p>
                  ) : null}
                  {sttProbeState === 'error' ? (
                    <p className="mt-2 text-[11px]" style={{ color: theme.danger }}>
                      {sttProbeMessage || 'No se pudo validar STT.'}
                    </p>
                  ) : null}
                  <p className="mt-2 text-[11px]" style={{ color: theme.textVGhost }}>
                    El puente ChatGPT transcribe con tu sesion capturada (sin API key) y es el mas rapido. Whisper local usa CPU/RAM y sirve como respaldo offline. Las opciones de API externa requieren clave propia.
                  </p>
                </div>
              </div>
            ) : null}

            {activeTab === 'audio' ? (
              <div className="grid grid-cols-1 gap-y-3 md:grid-cols-[180px_1fr] md:gap-x-8">
                <LabelCell label="Silence to close (ms)" />
                <div className="space-y-1">
                  <TextField value={form.audioSilenceToCloseMs} onChange={(value) => updateField('audioSilenceToCloseMs', value)} />
                  <p className="text-[11px]" style={{ color: theme.textVGhost }}>
                    Milisegundos de silencio para cerrar un turno de audio.
                  </p>
                </div>

                <LabelCell label="Max turn (s)" />
                <div className="space-y-1">
                  <TextField value={form.audioMaxTurnSeconds} onChange={(value) => updateField('audioMaxTurnSeconds', value)} />
                  <p className="text-[11px]" style={{ color: theme.textVGhost }}>
                    Duracion maxima permitida para una captura continua.
                  </p>
                </div>

                <LabelCell label="Speech dB threshold" />
                <div className="space-y-1">
                  <TextField value={form.audioSpeechThreshold} onChange={(value) => updateField('audioSpeechThreshold', value)} />
                  <p className="text-[11px]" style={{ color: theme.textVGhost }}>
                    Umbral en dBFS para distinguir voz frente a silencio.
                  </p>
                </div>

                <LabelCell label="Min turn duration (ms)" />
                <div className="space-y-1">
                  <TextField value={form.audioMinTurnMs} onChange={(value) => updateField('audioMinTurnMs', value)} />
                  <p className="text-[11px]" style={{ color: theme.textVGhost }}>
                    Duracion minima requerida para procesar un turno.
                  </p>
                </div>

                <LabelCell label="Target source" />
                <div className="space-y-1">
                  <SelectField
                    value={form.audioTargetSource}
                    onChange={(value) => updateField('audioTargetSource', value)}
                    options={['SystemLoopback', 'Microphone', 'VB-Audio Virtual Cable', 'WASAPI Loopback']}
                  />
                  <p className="text-[11px]" style={{ color: theme.textVGhost }}>
                    Fuente de captura activa para la sesion actual.
                  </p>
                </div>
              </div>
            ) : null}

            {activeTab === 'voice' ? (
              <div className="grid grid-cols-1 gap-y-3 md:grid-cols-[180px_1fr] md:gap-x-8">
                <LabelCell label="Estado" />
                <div>
                  <CheckRow
                    checked={form.voiceEnabled}
                    label="Habilitar voz KIVA (leer respuestas)"
                    onToggle={() => updateField('voiceEnabled', !form.voiceEnabled)}
                  />
                </div>

                <LabelCell label="Motor" />
                <SelectField
                  value={form.voiceEngine}
                  onChange={(value) => updateField('voiceEngine', value)}
                  options={['F5', 'Chatterbox']}
                />

                <LabelCell label="Dispositivo" />
                <SelectField
                  value={form.voiceDevice}
                  onChange={(value) => updateField('voiceDevice', value)}
                  options={['auto', 'cpu', 'cuda']}
                />

                <LabelCell label="Servicio (base URL)" />
                <TextField value={form.voiceServiceBaseUrl} onChange={(value) => updateField('voiceServiceBaseUrl', value)} />

                <LabelCell label="Ref audio" />
                <TextField value={form.voiceRefAudio} onChange={(value) => updateField('voiceRefAudio', value)} />

                <LabelCell label="Ref text" />
                <TextField value={form.voiceRefText} onChange={(value) => updateField('voiceRefText', value)} />

                <LabelCell label="Estilo" />
                <SelectField
                  value={form.voiceStyle}
                  onChange={(value) => updateField('voiceStyle', value)}
                  options={['auto', 'neutral', 'calmo', 'irritado', 'riendo', 'formal', 'espontaneo']}
                />

                <LabelCell label="Velocidad" />
                <TextField value={form.voiceSpeed} onChange={(value) => updateField('voiceSpeed', value)} />

                <LabelCell label="NFE steps (F5)" />
                <TextField value={form.voiceNfeStep} onChange={(value) => updateField('voiceNfeStep', value)} />

                <LabelCell label="Exageracion (Chatterbox)" />
                <TextField value={form.voiceExaggeration} onChange={(value) => updateField('voiceExaggeration', value)} />

                <LabelCell label="Volumen" />
                <div className="space-y-1">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
                    <div className="min-w-0 flex-1">
                      <TextField value={form.voiceVolume} onChange={(value) => updateField('voiceVolume', value)} />
                    </div>
                    <input
                      value={parseSliderValue(form.voiceVolume, 1, 0.1, 2)}
                      min={0.1}
                      max={2}
                      step={0.1}
                      type="range"
                      onChange={(event) => updateField('voiceVolume', event.target.value)}
                      className="w-full sm:w-[134px]"
                      style={{ accentColor: theme.primary }}
                    />
                  </div>
                  <p className="text-[11px]" style={{ color: theme.textVGhost }}>
                    0.1 a 2.0 (1.0 = normal). Hasta 2.0 gana volumen sin re-sintetizar.
                  </p>
                </div>

                <LabelCell label="Watermark" />
                <div>
                  <CheckRow
                    checked={form.voiceWatermark}
                    label="Marcar audio sintetico (PerTh)"
                    onToggle={() => updateField('voiceWatermark', !form.voiceWatermark)}
                  />
                </div>

                <LabelCell label="Timeout (segundos)" />
                <TextField value={form.voiceTimeoutSeconds} onChange={(value) => updateField('voiceTimeoutSeconds', value)} />

                <LabelCell label="" />
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      void runVoiceProbe()
                    }}
                    className="h-10 rounded-xl border px-5 orbitron text-[12px]"
                    style={{ borderColor: theme.secondaryDim, color: theme.secondary, backgroundColor: `${theme.secondary}10` }}
                  >
                    {voiceProbeState === 'loading' ? 'Probando voz...' : 'Probar voz'}
                  </button>
                  {voiceProbeState === 'ok' ? (
                    <p className="mt-2 text-[11px]" style={{ color: theme.success }}>
                      {voiceProbeMessage || 'Voz operativa.'}
                    </p>
                  ) : null}
                  {voiceProbeState === 'error' ? (
                    <p className="mt-2 text-[11px]" style={{ color: theme.danger }}>
                      {voiceProbeMessage || 'No se pudo validar la voz.'}
                    </p>
                  ) : null}
                  <p className="mt-2 text-[11px]" style={{ color: theme.textVGhost }}>
                    Auto detecta el estilo por el contenido (bug = irritado, risa = riendo, entrevista = formal). Override manual solo si lo necesitas. Requiere el servicio local en 127.0.0.1:8020. Ver docs/GUION_GRABACION.md.
                  </p>
                </div>
              </div>
            ) : null}

            {activeTab === 'overlay' ? (
              <div className="grid grid-cols-1 gap-y-3 md:grid-cols-[180px_1fr] md:gap-x-8">
                <LabelCell label="Opacidad (%)" />
                <div className="space-y-1">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
                    <div className="min-w-0 flex-1">
                      <TextField value={form.overlayOpacity} onChange={(value) => updateField('overlayOpacity', value)} />
                    </div>
                    <input
                      value={parseSliderValue(form.overlayOpacity, 90, 30, 100)}
                      min={30}
                      max={100}
                      type="range"
                      onChange={(event) => updateField('overlayOpacity', event.target.value)}
                      className="w-full sm:w-[134px]"
                      style={{ accentColor: theme.primary }}
                    />
                  </div>
                  <p className="text-[11px]" style={{ color: theme.textVGhost }}>
                    Transparencia del panel flotante sobre el escritorio.
                  </p>
                </div>

                <LabelCell label="Tamano texto mensajes" />
                <div className="space-y-1">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
                    <div className="min-w-0 flex-1">
                      <TextField value={form.overlayTextSize} onChange={(value) => updateField('overlayTextSize', value)} />
                    </div>
                    <input
                      value={parseSliderValue(form.overlayTextSize, 17, 10, 24)}
                      min={10}
                      max={24}
                      type="range"
                      onChange={(event) => updateField('overlayTextSize', event.target.value)}
                      className="w-full sm:w-[134px]"
                      style={{ accentColor: theme.secondary }}
                    />
                  </div>
                  <p className="text-[11px]" style={{ color: theme.textVGhost }}>
                    Tamano en px del texto dentro de las burbujas overlay.
                  </p>
                </div>

                <LabelCell label="Mensajes maximos" />
                <div className="space-y-1">
                  <TextField value={form.overlayMaxMessages} onChange={(value) => updateField('overlayMaxMessages', value)} />
                  <p className="text-[11px]" style={{ color: theme.textVGhost }}>
                    Cantidad maxima de mensajes visibles en la columna.
                  </p>
                </div>

                <LabelCell label="Anclaje lateral" />
                <SelectField
                  value={form.overlayAnchor}
                  onChange={(value) => updateField('overlayAnchor', value)}
                  options={['Derecha (default)', 'Izquierda']}
                />

                <LabelCell label="Opciones" />
                <div>
                  <CheckRow
                    checked={form.overlayAnimate}
                    label="Animar mensajes (de abajo hacia arriba)"
                    onToggle={() => updateField('overlayAnimate', !form.overlayAnimate)}
                  />
                  <CheckRow
                    checked={form.overlayRoleColor}
                    label="Diferenciar mensajes por color de rol"
                    onToggle={() => updateField('overlayRoleColor', !form.overlayRoleColor)}
                  />
                  <CheckRow
                    checked={form.overlayThinkingDots}
                    label="Mostrar indicador de espera (puntos)"
                    onToggle={() => updateField('overlayThinkingDots', !form.overlayThinkingDots)}
                  />
                  <p className="mt-2 text-[11px]" style={{ color: theme.textVGhost }}>
                    El overlay ocupa todo el alto y se redimensiona horizontalmente desde el borde interno.
                  </p>
                </div>
              </div>
            ) : null}

            {activeTab === 'sessionHealth' ? (
              <div className="grid grid-cols-1 gap-y-3 md:grid-cols-[180px_1fr] md:gap-x-8">
                <LabelCell label="Warn before (s)" />
                <div className="space-y-1">
                  <TextField
                    value={form.sessionWarnBeforeSeconds}
                    onChange={(value) => updateField('sessionWarnBeforeSeconds', value)}
                  />
                  <p className="text-[11px]" style={{ color: theme.textVGhost }}>
                    Umbral para marcar advertencia en watchdog cuando el token se acerca a expirar.
                  </p>
                </div>

                <LabelCell label="Check interval (s)" />
                <div className="space-y-1">
                  <TextField
                    value={form.sessionCheckIntervalSeconds}
                    onChange={(value) => updateField('sessionCheckIntervalSeconds', value)}
                  />
                  <p className="text-[11px]" style={{ color: theme.textVGhost }}>
                    Frecuencia de chequeo periodico del estado de la sesion.
                  </p>
                </div>

                <LabelCell label="Min healthy left (s)" />
                <div className="space-y-1">
                  <TextField
                    value={form.sessionMinHealthySecondsLeft}
                    onChange={(value) =>
                      updateField('sessionMinHealthySecondsLeft', value)
                    }
                  />
                  <p className="text-[11px]" style={{ color: theme.textVGhost }}>
                    Minimo de segundos restantes para considerar la sesion como saludable.
                  </p>
                </div>

                <LabelCell label="Auto recover" />
                <div>
                  <CheckRow
                    checked={form.sessionAutoRecover}
                    label="Auto-recover cuando watchdog detecta degradacion"
                    onToggle={() =>
                      updateField('sessionAutoRecover', !form.sessionAutoRecover)
                    }
                  />
                  <p className="mt-2 text-[11px]" style={{ color: theme.textVGhost }}>
                    Si se desactiva, la app solo notifica degradacion y no intenta recuperar automaticamente.
                  </p>
                </div>
              </div>
            ) : null}
          </div>

          <footer className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-4 sm:gap-3 sm:px-7" style={{ borderColor: theme.borderDim }}>
            <button
              type="button"
              onClick={restoreDefaults}
              className="flex h-10 items-center gap-2 rounded-xl border px-4 orbitron text-[11px] sm:text-[12px]"
              style={{ borderColor: theme.borderDim, color: theme.textGhost, backgroundColor: theme.bgCard }}
            >
              <RefreshCw size={14} />
              Restaurar defaults
            </button>

            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-xl border px-6 orbitron text-[11px] sm:text-[12px]"
              style={{ borderColor: theme.borderDim, color: theme.textGhost, backgroundColor: theme.bgCard }}
            >
              Cancelar
            </button>

            <motion.button
              type="button"
              whileTap={{ scale: 0.98 }}
              onClick={() => {
                void saveChanges()
              }}
              disabled={saveState === 'saving'}
              className="relative h-10 overflow-hidden rounded-xl border px-6 orbitron text-[11px] font-semibold sm:text-[12px]"
              style={{
                clipPath: 'polygon(0 0, calc(100% - 6px) 0, 100% 6px, 100% 100%, 0 100%)',
                borderColor: `${theme.primary}55`,
                color: theme.primary,
                background: `linear-gradient(135deg, ${theme.primary}16, ${theme.primaryDeep}12)`,
              }}
            >
              <span className="absolute right-[6px] top-0 h-px w-[6px]" style={{ backgroundColor: theme.primary, opacity: 0.7 }} />
              <span className="absolute right-0 top-0 h-[6px] w-px" style={{ backgroundColor: theme.primary, opacity: 0.7 }} />
              <AnimatePresence mode="wait">
                {saveState === 'ok' ? (
                  <motion.span
                    key="saved"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    className="flex items-center gap-2"
                  >
                    <Check size={13} /> Guardado
                  </motion.span>
                ) : saveState === 'saving' ? (
                  <motion.span
                    key="saving"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    className="flex items-center gap-2"
                  >
                    <RefreshCw size={13} /> Guardando...
                  </motion.span>
                ) : (
                  <motion.span
                    key="save"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    className="flex items-center gap-2"
                  >
                    <Sparkles size={13} /> Guardar cambios
                  </motion.span>
                )}
              </AnimatePresence>
            </motion.button>

            {saveState === 'error' ? (
              <p className="w-full text-right text-[11px]" style={{ color: theme.danger }}>
                {saveMessage || 'No se pudieron guardar los cambios.'}
              </p>
            ) : null}
            {saveState === 'ok' && saveMessage ? (
              <p className="w-full text-right text-[11px]" style={{ color: theme.success }}>
                {saveMessage}
              </p>
            ) : null}
          </footer>
        </motion.div>
      </motion.div>
      <MemoryInspectorModal open={memoryInspectorOpen} onClose={() => setMemoryInspectorOpen(false)} />
    </AnimatePresence>
  )
}
