import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  LoaderCircle,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MessageSquare,
  Monitor,
  Play,
  ScanLine,
  Send,
  Square,
  Volume2,
  ZoomIn,
  ZoomOut,
  Zap,
} from 'lucide-react'
import { AnimatePresence, motion, useDragControls } from 'motion/react'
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
  loadRuntimeConfig,
  probeRuntimeChat,
  setDesktopOverlayMousePassthrough,
  synthesizeVoiceReply,
  transcribeWaveBytes,
  transcribeWaveBytesWithBridge,
  type AudioRuntimeOptions,
  type TranscriptionRuntimeOptions,
} from '../../lib/runtimeBridge'
import {
  bindConversationIdToMode,
  ensureModeConversation,
} from '../../lib/modeConversations'
import {
  checkBackendSessionHealth,
  ensureBackendSession,
  formatBackendStatus,
  getBackendWatchdogSnapshot,
  getCachedBackendSession,
  subscribeBackendWatchdog,
} from '../../lib/backendSession'
import {
  buildFallbackReply,
  buildPromptForMode,
  getSharedPromptMode,
  setSharedPromptMode,
  type PromptMode,
} from '../../lib/promptPolicy'
import { playIncomingAiSound } from '../../lib/notificationSound'
import { normalizeTranscript } from '../../lib/transcriptNormalizer'
import { sendWithOpenAiProvider } from '../../lib/chatProvider'
import { consolidateTurn } from '../../lib/memoryBridge'

interface OverlayPanelProps {
  desktopBg: string
  onBackToPanel: () => void
  transparentDesktop?: boolean
  overlayScalePct: number
  onOverlayZoomOut: () => void
  onOverlayZoomIn: () => void
  onOverlayZoomReset: () => void
}

type OverlayRole = 'audio' | 'ai'

type Side = 'left' | 'right'

interface StoredOverlayPreferences {
  sysAudio: boolean
  micOn: boolean
  side: Side
  bubbleWidth: number
  opacity: number
  fontSize: number
  compact: boolean
}

const OVERLAY_PREFERENCES_KEY = 'aria-overlay-preferences-v1'

const readOverlayPreferences = (): Partial<StoredOverlayPreferences> => {
  if (typeof window === 'undefined') return {}
  try {
    const value = JSON.parse(window.localStorage.getItem(OVERLAY_PREFERENCES_KEY) || '{}')
    return value && typeof value === 'object' ? value as Partial<StoredOverlayPreferences> : {}
  } catch {
    return {}
  }
}

interface OverlayMessage {
  id: number
  role: OverlayRole
  content: string
  time: string
}

type ApiConnectionState = 'connecting' | 'online' | 'offline'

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

const messageWords = (value: string) => {
  return value.trim().split(/\s+/).filter(Boolean).length
}

const messageTokens = (value: string) => {
  return Math.max(1, Math.ceil(value.length / 4))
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

const SIM_SEQUENCE: Array<{ role: OverlayRole; content: string }> = [
  {
    role: 'audio',
    content: '¿Como manejarias la consistencia eventual en microservicios con Spring Boot?',
  },
  {
    role: 'ai',
    content:
      'Usaria el patron **Saga** con coreografia. Cada servicio publica eventos y reacciona. Para garantias de entrega: **Outbox Pattern** + transacciones compensatorias.',
  },
  {
    role: 'audio',
    content: '¿Y si el endpoint tarda mucho? ¿Que estrategia seguirias?',
  },
  {
    role: 'ai',
    content:
      '**Async + polling**: respondo 202 Accepted con Location header. O **SSE** si necesito push en tiempo real. `DeferredResult` con timeout configurable para colas largas.',
  },
  {
    role: 'audio',
    content: '¿Como implementarias rate limiting distribuido?',
  },
  {
    role: 'ai',
    content:
      '**Redis + Bucket4j** para token bucket distribuido. Para multi-tenant: clave compuesta `userId + endpoint + window`. O Spring Cloud Gateway con `RequestRateLimiter`.',
  },
]

const nowClock = () => {
  return new Date().toLocaleTimeString('en', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

const copyWithExecCommand = (text: string) => {
  const el = document.createElement('textarea')
  el.value = text
  el.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0'
  document.body.appendChild(el)
  el.select()
  document.execCommand('copy')
  document.body.removeChild(el)
}

const parseSegments = (value: string) => value.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean)

function FloatingBubble({
  msg,
  compact,
  fontSize,
  primary,
  secondary,
  background,
  backgroundOpacity,
  labelColor,
  useRoleColor,
  animateTyping,
  onTypingDone,
  speaking,
  onSpeak,
  onStopSpeak,
}: {
  msg: OverlayMessage
  compact: boolean
  fontSize: number
  primary: string
  secondary: string
  background: string
  backgroundOpacity: number
  labelColor: string
  useRoleColor: boolean
  animateTyping: boolean
  onTypingDone: (id: number) => void
  speaking: boolean
  onSpeak: (id: number, content: string) => void
  onStopSpeak: () => void
}) {
  const [typedContent, setTypedContent] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!animateTyping) {
      return
    }

    let alive = true
    let idx = 0
    let timerId = 0

    const step = () => {
      if (!alive) {
        return
      }

      idx += 1
      setTypedContent(msg.content.slice(0, idx))

      if (idx >= msg.content.length) {
        onTypingDone(msg.id)
        return
      }

      timerId = window.setTimeout(step, 10)
    }

    timerId = window.setTimeout(step, 10)

    return () => {
      alive = false
      window.clearTimeout(timerId)
    }
  }, [animateTyping, msg.content, msg.id, onTypingDone])

  const content = animateTyping ? typedContent : msg.content

  const isAi = msg.role === 'ai'
  const accent = useRoleColor ? (isAi ? primary : secondary) : primary
  const cursor = animateTyping && content.length < msg.content.length
  const backgroundAlpha = Math.round(Math.max(0.08, Math.min(1, backgroundOpacity)) * 255)
    .toString(16)
    .padStart(2, '0')

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -8, scale: 0.98 }}
      transition={{ duration: MOTION_TEMPO.overlayEntry, ease: HUD_EASE }}
      className="group"
    >
      {!compact ? (
        <div className="mb-1 flex items-center gap-2">
          <motion.span
            className="h-2 w-2 shrink-0 rounded-full border"
            style={{
              backgroundColor: accent,
              borderColor: `${background}f2`,
              boxShadow: `0 0 0 1px ${accent}90, 0 0 10px ${accent}`,
            }}
            animate={isAi && cursor ? { opacity: [0.75, 1, 0.75], scale: [0.9, 1.15, 0.9] } : { opacity: 1, scale: 1 }}
            transition={{ duration: MOTION_TEMPO.pulseFast, repeat: Number.POSITIVE_INFINITY }}
          />
          <span
            className="orbitron rounded-md border px-1.5 py-0.5 text-[9px] font-semibold tracking-[0.18em]"
            style={{
              color: labelColor,
              backgroundColor: `${background}f2`,
              borderColor: `${accent}80`,
              boxShadow: `0 0 12px ${accent}20`,
              textShadow: '0 1px 2px #000000',
            }}
          >
            {isAi ? 'KIVA' : 'AUDIO'}
          </span>
          <span className="mono ml-auto text-[8px]" style={{ color: 'var(--aria-text-vghost)' }}>
            {msg.time}
          </span>
        </div>
      ) : null}

      <div
        className="relative overflow-hidden rounded-lg border px-3 py-2.5"
        style={{
          clipPath: 'polygon(0 0, calc(100% - 6px) 0, 100% 6px, 100% 100%, 0 100%)',
          borderColor: `${accent}24`,
          backgroundColor: `${background}${backgroundAlpha}`,
          backdropFilter: 'blur(16px) saturate(1.6)',
          boxShadow: `0 4px 28px ${isAi ? `${primary}12` : `${secondary}0a`}, inset 0 0 0 1px rgba(255,255,255,0.02)`,
        }}
      >
        <span className="absolute right-[6px] top-0 h-px w-[6px]" style={{ backgroundColor: accent, opacity: 0.65 }} />
        <span className="absolute right-0 top-0 h-[6px] w-px" style={{ backgroundColor: accent, opacity: 0.65 }} />

        <p
          style={{
            fontSize,
            lineHeight: 1.72,
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            color: isAi ? 'var(--aria-text-sec)' : 'var(--aria-text-audio)',
          }}
        >
          {parseSegments(content).map((segment, idx) => {
            if (segment.startsWith('**') && segment.endsWith('**')) {
              return (
                <strong key={`b-${idx}`} style={{ color: primary }}>
                  {segment.slice(2, -2)}
                </strong>
              )
            }

            if (segment.startsWith('`') && segment.endsWith('`')) {
              return (
                <code
                  key={`c-${idx}`}
                  className="mono rounded px-1 py-[1px]"
                  style={{ backgroundColor: `${primary}14`, color: primary }}
                >
                  {segment.slice(1, -1)}
                </code>
              )
            }

            return <span key={`t-${idx}`}>{segment}</span>
          })}
          {cursor ? (
            <motion.span
              className="ml-1 inline-block w-[2px] align-middle"
              style={{ height: '1em', backgroundColor: primary, borderRadius: 2 }}
              animate={{ opacity: [1, 0] }}
              transition={{ duration: MOTION_TEMPO.blink, repeat: Number.POSITIVE_INFINITY }}
            />
          ) : null}
        </p>

        <div className="absolute right-2 top-2 flex gap-1 opacity-0 transition group-hover:opacity-100">
          {isAi ? (
            <button
              type="button"
              onClick={() => (speaking ? onStopSpeak() : onSpeak(msg.id, msg.content))}
              title={speaking ? 'Detener voz' : 'Escuchar con voz KIVA'}
              className="flex h-6 w-6 items-center justify-center rounded-md border"
              style={{ backgroundColor: 'rgba(6,10,20,0.87)', borderColor: `${accent}35` }}
            >
              {speaking
                ? <span style={{ color: 'var(--aria-danger)', fontSize: 11 }}>■</span>
                : <Volume2 size={11} style={{ color: 'var(--aria-text-ghost)' }} />}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              copyWithExecCommand(msg.content)
              setCopied(true)
              window.setTimeout(() => setCopied(false), 900)
            }}
            className="flex h-6 w-6 items-center justify-center rounded-md border"
            style={{ backgroundColor: 'rgba(6,10,20,0.87)', borderColor: `${accent}35` }}
          >
            {copied ? <span style={{ color: 'var(--aria-success)', fontSize: 11 }}>✓</span> : <span style={{ color: 'var(--aria-text-ghost)', fontSize: 11 }}>⧉</span>}
          </button>
        </div>
      </div>
    </motion.article>
  )
}

function ThinkingDots({
  primary,
  background,
  textColor,
}: {
  primary: string
  background: string
  textColor: string
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      className="inline-flex items-center gap-2 rounded-xl border px-3 py-2"
      style={{
        borderColor: `${primary}80`,
        backgroundColor: `${background}f2`,
        backdropFilter: 'blur(14px)',
        boxShadow: `0 0 18px ${primary}20`,
      }}
    >
      <motion.span animate={{ rotate: 360 }} transition={{ duration: MOTION_TEMPO.pulseFast, repeat: Number.POSITIVE_INFINITY, ease: 'linear' }}>
        <LoaderCircle size={11} style={{ color: primary }} />
      </motion.span>
      <div className="flex items-center gap-1">
        {[0, 1, 2].map((i) => (
          <motion.span
            key={`dot-${i}`}
            className="h-1 w-1 rounded-full"
            style={{ backgroundColor: primary }}
            animate={{ scale: [0.8, 1.2, 0.8], opacity: [0.4, 1, 0.4] }}
            transition={{ duration: MOTION_TEMPO.pulseFast, repeat: Number.POSITIVE_INFINITY, delay: i * 0.2 }}
          />
        ))}
      </div>
      <span
        className="orbitron text-[9px] font-semibold tracking-[0.18em]"
        style={{ color: textColor, textShadow: '0 1px 2px #000000' }}
      >
        procesando...
      </span>
    </motion.div>
  )
}

function ToolbarSection({ children }: { children: React.ReactNode }) {
  return <div className="shrink-0 border-r last:border-r-0" style={{ borderColor: '#ffffff0a' }}>{children}</div>
}

export default function OverlayPanel({
  desktopBg,
  onBackToPanel,
  transparentDesktop = false,
  overlayScalePct,
  onOverlayZoomOut,
  onOverlayZoomIn,
  onOverlayZoomReset,
}: OverlayPanelProps) {
  const initialBackendSession = getCachedBackendSession()
  const initialMicEnabled =
    initialBackendSession?.runtime.audio.targetSource === 'Microphone'

  const { theme } = useTheme()
  const storedPreferencesRef = useRef(readOverlayPreferences())
  const storedPreferences = storedPreferencesRef.current

  const [overlayMode, setOverlayMode] = useState<PromptMode>(getSharedPromptMode)
  const [isListening, setIsListening] = useState(false)
  const [sysAudio, setSysAudio] = useState(
    typeof storedPreferences.sysAudio === 'boolean' ? storedPreferences.sysAudio : !initialMicEnabled,
  )
  const [micOn, setMicOn] = useState(
    typeof storedPreferences.micOn === 'boolean' ? storedPreferences.micOn : initialMicEnabled,
  )
  const [side, setSide] = useState<Side>(
    storedPreferences.side === 'left' || storedPreferences.side === 'right'
      ? storedPreferences.side
      : initialBackendSession?.runtime.overlay.dockSide === 'Left' ? 'left' : 'right',
  )
  const [bubbleWidth, setBubbleWidth] = useState(
    Math.max(220, Math.min(420, Number(storedPreferences.bubbleWidth) || 310)),
  )
  const [opacity, setOpacity] = useState(
    Math.max(30, Math.min(100, Number(storedPreferences.opacity) || Math.round((initialBackendSession?.runtime.overlay.opacity ?? 0.9) * 100))),
  )
  const [fontSize, setFontSize] = useState(
    Math.max(10, Math.min(16, Number(storedPreferences.fontSize) || initialBackendSession?.runtime.overlay.messageFontSize || 12)),
  )
  const [compact, setCompact] = useState(storedPreferences.compact === true)
  const [maxMessages, setMaxMessages] = useState(
    initialBackendSession?.runtime.overlay.maxMessages ?? 14,
  )
  const [enableAnimations, setEnableAnimations] = useState(
    initialBackendSession?.runtime.overlay.enableAnimations ?? true,
  )
  const [roleColor, setRoleColor] = useState(
    initialBackendSession?.runtime.overlay.enableRoleColors ?? true,
  )
  const [showWaitingDots, setShowWaitingDots] = useState(
    initialBackendSession?.runtime.overlay.showWaitingIndicator ?? true,
  )
  const [isToolbarDragging, setIsToolbarDragging] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [barHidden, setBarHidden] = useState(false)
  const [toolbarActivity, setToolbarActivity] = useState(() => Date.now())
  const [textChatEnabled, setTextChatEnabled] = useState(false)
  const [textInput, setTextInput] = useState('')
  const [msgs, setMsgs] = useState<OverlayMessage[]>([])
  const [thinking, setThinking] = useState(false)
  const [lastAnimId, setLastAnimId] = useState<number | null>(null)
  const [overlaySpeakingMessageId, setOverlaySpeakingMessageId] = useState<number | null>(null)
  const overlayVoicePlayerRef = useRef<HTMLAudioElement | null>(null)
  const overlayVoiceMessageIdRef = useRef<number | null>(null)
  const [audioRuntime, setAudioRuntime] = useState<AudioRuntimeOptions>(
    initialBackendSession?.runtime.audio ?? DEFAULT_AUDIO_RUNTIME_OPTIONS,
  )
  const [transcriptionRuntime, setTranscriptionRuntime] = useState<
    TranscriptionRuntimeOptions
  >(
    initialBackendSession?.runtime.transcription ??
      DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS,
  )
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
  const [sttMs, setSttMs] = useState(0)
  const [apiMs, setApiMs] = useState(0)
  const [tokens, setTokens] = useState(0)
  const [words, setWords] = useState(0)
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window === 'undefined' ? 1280 : window.innerWidth))

  const stopOverlayVoice = useCallback(() => {
    const player = overlayVoicePlayerRef.current
    overlayVoicePlayerRef.current = null
    overlayVoiceMessageIdRef.current = null
    setOverlaySpeakingMessageId(null)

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

  const overlaySpeakVoiceRef = useRef<(text: string, messageId?: number) => Promise<void>>(async () => undefined)
  const overlayStopVoiceRef = useRef<() => void>(() => undefined)

  const speakOverlayVoice = useCallback(async (text: string, messageId?: number) => {
    try {
      const runtime = await loadRuntimeConfig()
      if (!runtime.voice.enabled) {
        return
      }

      stopOverlayVoice()

      const result = await synthesizeVoiceReply({ text })
      if (!result.ok || !result.audioBase64) {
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
      // Volumen configurable desde Settings, igual que en el panel principal.
      player.volume = Math.min(2, Math.max(0.1, runtime.voice.volume || 1.0))
      overlayVoicePlayerRef.current = player
      overlayVoiceMessageIdRef.current = messageId ?? null
      setOverlaySpeakingMessageId(messageId ?? null)
      player.onended = () => {
        if (overlayVoicePlayerRef.current === player) {
          overlayVoicePlayerRef.current = null
          overlayVoiceMessageIdRef.current = null
          setOverlaySpeakingMessageId(null)
        }

        URL.revokeObjectURL(url)
      }
      player.onerror = () => {
        if (overlayVoicePlayerRef.current === player) {
          overlayVoicePlayerRef.current = null
          overlayVoiceMessageIdRef.current = null
          setOverlaySpeakingMessageId(null)
        }

        URL.revokeObjectURL(url)
      }
      await player.play()
    } catch {
      // La voz nunca rompe el chat: falla en silencio.
    }
  }, [stopOverlayVoice])

  useEffect(() => {
    overlaySpeakVoiceRef.current = speakOverlayVoice
    overlayStopVoiceRef.current = stopOverlayVoice
  }, [speakOverlayVoice, stopOverlayVoice])

  const endRef = useRef<HTMLDivElement | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const runIdRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const apiClientRef = useRef<AriaApiClient | null>(
    initialBackendSession?.client ?? null,
  )
  const sessionIdRef = useRef(initialBackendSession?.sessionId || '')
  const conversationIdRef = useRef(initialBackendSession?.conversationId || '')
  const captureRuntimeRef = useRef<ActiveCaptureRuntime | null>(null)
  const turnProcessingQueueRef = useRef(Promise.resolve())
  const dragControls = useDragControls()
  const lastPassthroughRef = useRef<boolean | null>(null)

  const compactViewport = viewportWidth < 980
  const ultraCompactViewport = viewportWidth < 760
  const overlayModeLabel = overlayMode.toUpperCase().slice(0, 4)
  const widthSliderMin = 220
  const widthSliderMax = 420
  const effectiveBubbleWidth = Math.max(widthSliderMin, Math.min(bubbleWidth, widthSliderMax))

  const startToolbarDrag = (event: PointerEvent<HTMLDivElement>) => {
    setIsToolbarDragging(true)
    void applyMousePassthrough(false)
    dragControls.start(event)
  }

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [msgs, thinking])

  useEffect(() => {
    const preferences: StoredOverlayPreferences = {
      sysAudio,
      micOn,
      side,
      bubbleWidth: Math.max(220, Math.min(420, bubbleWidth)),
      opacity: Math.max(30, Math.min(100, opacity)),
      fontSize: Math.max(10, Math.min(16, fontSize)),
      compact,
    }

    try {
      window.localStorage.setItem(OVERLAY_PREFERENCES_KEY, JSON.stringify(preferences))
    } catch {
      // El overlay sigue funcionando si el almacenamiento está restringido.
    }
  }, [bubbleWidth, compact, fontSize, micOn, opacity, side, sysAudio])

  useEffect(() => {
    const syncMode = (event: StorageEvent) => {
      if (event.key === 'aria-main-active-mode' && event.newValue) {
        setOverlayMode(setSharedPromptMode(event.newValue))
      }
    }

    window.addEventListener('storage', syncMode)
    return () => window.removeEventListener('storage', syncMode)
  }, [])

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth)
    onResize()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const applyMousePassthrough = useCallback(
    async (enabled: boolean) => {
      if (!transparentDesktop || typeof window.ariaDesktop === 'undefined') {
        return
      }

      if (lastPassthroughRef.current === enabled) {
        return
      }

      const applied = await setDesktopOverlayMousePassthrough(enabled)
      if (applied) {
        lastPassthroughRef.current = enabled
      }
    },
    [transparentDesktop],
  )

  useEffect(() => {
    if (!transparentDesktop || typeof window.ariaDesktop === 'undefined') {
      return
    }

    const evaluateInteractiveZone = (clientX: number, clientY: number) => {
      if (isToolbarDragging) {
        void applyMousePassthrough(false)
        return
      }

      const target = document.elementFromPoint(clientX, clientY) as HTMLElement | null
      const overInteractiveZone = Boolean(
        target?.closest('[data-overlay-interactive="true"]'),
      )

      void applyMousePassthrough(!overInteractiveZone)
    }

    const onMouseMove = (event: MouseEvent) => {
      evaluateInteractiveZone(event.clientX, event.clientY)
    }

    // Arranca en modo interactivo para evitar que la toolbar quede atravesable.
    void applyMousePassthrough(false)

    window.addEventListener('mousemove', onMouseMove)

    return () => {
      window.removeEventListener('mousemove', onMouseMove)
      void applyMousePassthrough(false)
    }
  }, [applyMousePassthrough, isToolbarDragging, transparentDesktop])

  useEffect(() => {
    return () => {
      void setDesktopOverlayMousePassthrough(false)
    }
  }, [])

  useEffect(() => {
    if (barHidden || isToolbarDragging) {
      return
    }

    const timer = window.setTimeout(() => {
      setBarHidden(true)
    }, 10_000)

    return () => window.clearTimeout(timer)
  }, [barHidden, isToolbarDragging, toolbarActivity])

  const registerToolbarActivity = () => {
    setToolbarActivity(Date.now())
  }

  const pushMessageWithId = useCallback((payload: Omit<OverlayMessage, 'id'>) => {
    const id = Date.now() + Math.floor(Math.random() * 999)
    setMsgs((prev) => [...prev, { ...payload, id }].slice(-maxMessages))
    return id
  }, [maxMessages])

  const pushMessage = useCallback((payload: Omit<OverlayMessage, 'id'>) => {
    pushMessageWithId(payload)
  }, [pushMessageWithId])

  const appendMessageDelta = (id: number, delta: string) => {
    setMsgs((prev) =>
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
    setMsgs((prev) =>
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

  const syncSessionState = useCallback((sessionId: string, currentConversationId: string) => {
    sessionIdRef.current = sessionId
    conversationIdRef.current = currentConversationId
    setBackendSessionId(sessionId)
    setConversationId(currentConversationId)
  }, [])

  const initializeBackend = useCallback(async (forceRefresh = false) => {
    // Con OpenAiCompatible el puente 8010 es irrelevante: el estado sigue al
    // proveedor de chat activo, igual que en el panel principal.
    try {
      const runtime = await loadRuntimeConfig()
      if (runtime.chat.provider === 'OpenAiCompatible') {
        const probe = await probeRuntimeChat()
        setApiConnection(probe.ok ? 'online' : 'offline')
        setApiStatusText(
          probe.ok ? `Chat · ${runtime.chat.model}` : `Chat no disponible: ${probe.error ?? 'sin respuesta'}`,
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
      setMaxMessages(backend.runtime.overlay.maxMessages)
      setEnableAnimations(backend.runtime.overlay.enableAnimations)
      setRoleColor(backend.runtime.overlay.enableRoleColors)
      setShowWaitingDots(backend.runtime.overlay.showWaitingIndicator)

      const saved = storedPreferencesRef.current
      if (typeof saved.opacity !== 'number') setOpacity(Math.round(backend.runtime.overlay.opacity * 100))
      if (typeof saved.fontSize !== 'number') setFontSize(backend.runtime.overlay.messageFontSize)
      if (saved.side !== 'left' && saved.side !== 'right') {
        setSide(backend.runtime.overlay.dockSide === 'Left' ? 'left' : 'right')
      }

      const targetMic = backend.runtime.audio.targetSource === 'Microphone'
      if (typeof saved.sysAudio !== 'boolean') setSysAudio(!targetMic)
      if (typeof saved.micOn !== 'boolean') setMicOn(targetMic)

      syncSessionState(backend.sessionId, backend.conversationId)
      setApiConnection('online')
      setApiStatusText(
        formatBackendStatus(backend.sessionId, backend.conversationId),
      )
      return true
    } catch {
      // El indicador sigue al proveedor de chat ACTIVO: con OpenAiCompatible
      // el puente puede estar muerto y el chat sano.
      try {
        const runtime = await loadRuntimeConfig()
        if (runtime.chat.provider === 'OpenAiCompatible') {
          const probe = await probeRuntimeChat()
          setApiConnection(probe.ok ? 'online' : 'offline')
          setApiStatusText(
            probe.ok ? `Chat · ${runtime.chat.model}` : `Chat no disponible: ${probe.error ?? 'sin respuesta'}`,
          )
          return false
        }
      } catch {
        // keep bridge status below
      }
      setApiConnection('offline')
      setApiStatusText('Backend no disponible. Overlay en modo fallback.')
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
      console.warn('[OverlayPanel] recoverSession fallo durante remediation conversation_deleted', error)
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

  useEffect(() => {
    return subscribeBackendWatchdog((snapshot) => {
      setWatchdogSnapshot(snapshot)
    })
  }, [])

  const sendPromptWithBackend = async (
    prompt: string,
    fallbackText: string,
    signal?: AbortSignal,
    allowRecovery = true,
  ) => {
    const startedAt = performance.now()
    setThinking(true)

    try {
      const runtime = await loadRuntimeConfig()
      if (runtime.chat.provider === 'OpenAiCompatible') {
        const finalText = await sendWithOpenAiProvider(overlayMode, prompt)
        const createdId = pushMessageWithId({ role: 'ai', content: finalText, time: nowClock() })
        void playIncomingAiSound()
        void overlaySpeakVoiceRef.current(finalText, createdId)
        setLastAnimId(null)
        setApiMs(Math.max(1, Math.round(performance.now() - startedAt)))
        setTokens((prev) => prev + messageTokens(finalText))
        setWords((prev) => prev + messageWords(finalText))
        setApiConnection('online')
        setApiStatusText(`Zen · ${runtime.chat.model}`)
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

      // Un chat remoto por modo. Si falla el cambio, no contaminamos
      // silenciosamente la conversacion del modo anterior.
      const modeConversationId = await ensureModeConversation(
        client,
        activeSessionId,
        overlayMode,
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
              const id = Date.now() + Math.floor(Math.random() * 999)
              streamMessageId = id
              const nextMessage: OverlayMessage = { id, role: 'ai', content: '', time: nowClock() }
              setMsgs((prev) => [...prev, nextMessage].slice(-maxMessages))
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
      const boundConversationId = resolveDynamicIdentifier(response.response, [
        'conversation_id',
        'conversationId',
      ])

      if (boundConversationId) {
        bindConversationIdToMode(boundConversationId, client, activeSessionId, overlayMode)

        if (boundConversationId !== conversationIdRef.current) {
          conversationIdRef.current = boundConversationId
          setConversationId(boundConversationId)
        }
      }

      if (allowRecovery && payloadMeta.conversationDeleted) {
        console.warn(
          `[OverlayPanel] /message respondio conversation_deleted. Reintentando una vez con sesion refrescada. error=${payloadMeta.errorText}`,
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
            `[OverlayPanel] /message sin texto util. Reintentando una vez tras refresh de sesion. reason=${reason}`,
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
        pushMessage({ role: 'ai', content: finalText, time: nowClock() })
        void playIncomingAiSound()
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
          `[OverlayPanel] /message devolvio ok=false sin texto util. error=${payloadMeta.errorText}`,
        )
      }

      setLastAnimId(streamMessageId)
      setApiMs(Math.max(1, Math.round(performance.now() - startedAt)))
      setTokens((prev) => prev + messageTokens(finalText))
      setWords((prev) => prev + messageWords(finalText))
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

      // Con OpenAiCompatible no hay fallback silencioso: mostrar el error real.
      try {
        const runtimeNow = await loadRuntimeConfig()
        if (runtimeNow.chat.provider === 'OpenAiCompatible') {
          const detail = error instanceof Error ? error.message : String(error)
          pushMessage({ role: 'ai', content: `No pude responder con ${runtimeNow.chat.model}: ${detail}`, time: nowClock() })
          setApiConnection('offline')
          setApiStatusText(`Chat no disponible: ${detail}`)
          return
        }
      } catch {
        // seguir al fallback de puente
      }

      pushMessage({ role: 'ai', content: fallbackText, time: nowClock() })
      void playIncomingAiSound()
      setTokens((prev) => prev + messageTokens(fallbackText))
      setWords((prev) => prev + messageWords(fallbackText))
      setApiConnection('offline')
      setApiStatusText(
        `Error de API: ${error instanceof Error ? error.message : String(error)}. Fallback temporal.`,
      )
    } finally {
      setThinking(false)
    }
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
    runIdRef.current += 1
    abortRef.current?.abort()
    abortRef.current = null
    void releaseCaptureRuntime()
    setIsListening(false)
    setThinking(false)
    setLastAnimId(null)
  }, [releaseCaptureRuntime])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      void releaseCaptureRuntime()
    }
  }, [releaseCaptureRuntime])

  const runSimulation = async (runId: number) => {
    for (const item of SIM_SEQUENCE) {
      if (runIdRef.current !== runId) {
        return
      }

      if (item.role === 'audio') {
        pushMessage({ role: 'audio', content: item.content, time: nowClock() })
        setThinking(true)
        await wait(1300)
        if (runIdRef.current !== runId) {
          return
        }
        setThinking(false)
        continue
      }

      const id = Date.now() + Math.floor(Math.random() * 999)
      const nextMessage: OverlayMessage = {
        id,
        role: 'ai',
        content: item.content,
        time: nowClock(),
      }
      setMsgs((prev) => [...prev, nextMessage].slice(-maxMessages))
      setLastAnimId(id)
      void playIncomingAiSound()
      await wait(item.content.length * 11 + 1100)
      if (runIdRef.current !== runId) {
        return
      }
    }

    if (runIdRef.current === runId) {
      setIsListening(false)
      setThinking(false)
    }
  }

  const startRealAudioListening = async (signal: AbortSignal) => {
    if (!sysAudio && !micOn) {
      setApiStatusText('Activa SYS o MIC para iniciar escucha real.')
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
            'La captura SYS no trajo audio. Intentando respaldo por MIC...',
          )
        } else {
          streams.push(systemStream)
        }
      } catch {
        systemCaptureFailed = true
        setApiStatusText(
          'No se pudo capturar SYS. Intentando respaldo por MIC...',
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
          setApiStatusText('No se pudo capturar MIC. Revisa permisos del dispositivo.')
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
            const promptMode = overlayMode

            if (transcriptionRuntime.engine === 'BridgeSession') {
              const client = apiClientRef.current
              const sessionId = sessionIdRef.current
              if (!client || !sessionId) {
                throw new Error('No hay sesion activa para voz mediante el puente.')
              }

              const modeConversationId = await ensureModeConversation(
                client,
                sessionId,
                promptMode,
              )
              if (modeConversationId && modeConversationId !== conversationIdRef.current) {
                conversationIdRef.current = modeConversationId
                setConversationId(modeConversationId)
              }
            }

            const bridged =
              transcriptionRuntime.engine === 'BridgeSession'
                ? await transcribeWaveBytesWithBridge(waveBytes, sessionIdRef.current)
                : null

            const rawTranscript = bridged?.text || (await transcribeWaveBytes(waveBytes))
            const measuredSttMs = Math.max(1, Math.round(performance.now() - sttStartedAt))
            setSttMs(measuredSttMs)

            const transcript = normalizeTranscript(rawTranscript)
            if (!transcript) {
              return
            }

            pushMessage({ role: 'audio', content: transcript, time: nowClock() })

            const bridgeReply = normalizeTranscript(bridged?.reply ?? '')
            if (bridgeReply) {
              pushMessage({ role: 'ai', content: bridgeReply, time: nowClock() })
              void playIncomingAiSound()
              setTokens((prev) => prev + messageTokens(bridgeReply))
              return
            }

            const promptPayload = buildPromptForMode(promptMode, transcript)
            if (!promptPayload) {
              return
            }

            await sendPromptWithBackend(
              promptPayload,
              buildFallbackReply(promptMode, transcript),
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

  const onListenToggle = () => {
    if (isListening) {
      stopListening()
      return
    }

    runIdRef.current += 1
    const thisRun = runIdRef.current
    setMsgs([])
    setIsListening(true)
    setThinking(false)
    setCollapsed(false)
    setLastAnimId(null)

    const controller = new AbortController()
    abortRef.current = controller

    void (async () => {
      try {
        if (typeof window.ariaDesktop !== 'undefined') {
          const started = await startRealAudioListening(controller.signal)
          if (!started) {
            setIsListening(false)
            return
          }
        } else {
          await runSimulation(thisRun)
        }
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          console.error(error)
        }
      } finally {
        await releaseCaptureRuntime()

        if (abortRef.current === controller) {
          abortRef.current = null
          setIsListening(false)
          setThinking(false)
        }
      }
    })()
  }

  const sendTextMessage = async () => {
    const text = textInput.trim()
    if (!text || thinking) {
      return
    }

    const promptMode = overlayMode
    const prompt = buildPromptForMode(promptMode, text)
    if (!prompt) {
      return
    }

    setTextInput('')
    pushMessage({ role: 'audio', content: text, time: nowClock() })
    await sendPromptWithBackend(prompt, buildFallbackReply(promptMode, text))
  }

  const onReturnToPanel = () => {
    void applyMousePassthrough(false)
    onBackToPanel()
  }

  return (
    <div
      ref={rootRef}
      className="relative h-full w-full select-none overflow-hidden"
      style={{ backgroundColor: transparentDesktop ? 'transparent' : theme.bgDeep }}
    >
      {!transparentDesktop ? (
        <img
          src={desktopBg}
          alt="desktop"
          className="absolute inset-0 h-full w-full object-cover"
          style={{ filter: 'brightness(0.87) saturate(0.9)' }}
        />
      ) : null}

      {!transparentDesktop ? (
        <div className="pointer-events-none absolute inset-0 z-[1] aria-ambient-gradient" />
      ) : null}

      {!transparentDesktop ? (
        <div
          className="pointer-events-none absolute inset-0 z-[2]"
          style={{
            background: `repeating-linear-gradient(0deg, transparent 0, transparent 3px, ${theme.scanline} 3px, ${theme.scanline} 4px)`,
          }}
        />
      ) : null}

      <AnimatePresence>
        {!barHidden ? (
          <motion.div
            key="floating-bar"
            drag
            dragControls={dragControls}
            dragListener={false}
            onPointerMove={registerToolbarActivity}
            onPointerDown={registerToolbarActivity}
            onFocusCapture={registerToolbarActivity}
            onDragStart={() => {
              registerToolbarActivity()
              setIsToolbarDragging(true)
              void applyMousePassthrough(false)
            }}
            onDragEnd={() => {
              setIsToolbarDragging(false)
              void applyMousePassthrough(false)
            }}
            dragConstraints={rootRef}
            dragMomentum={false}
            dragElastic={0}
            initial={{ opacity: 0, y: -12, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 0.95 }}
            transition={{ duration: MOTION_TEMPO.overlayEntry, ease: HUD_EASE }}
            className="absolute z-30"
            style={{
              top: 12,
              left: 12,
              maxWidth: 'calc(100vw - 16px)',
            }}
            data-overlay-interactive="true"
          >
            <div
              className="aria-scrollbar-none relative flex max-w-[calc(100vw-16px)] items-center overflow-x-auto overflow-y-hidden rounded-xl border"
              style={{
                backgroundColor: `${theme.bgDeep}cc`,
                backdropFilter: 'blur(22px) saturate(1.8)',
                borderColor: theme.border,
                boxShadow: '0 8px 36px #0000008c',
              }}
            >
              <motion.span
                className="pointer-events-none absolute inset-x-0 top-0 h-px"
                style={{ background: `linear-gradient(to right, transparent, ${theme.primary}70, transparent)` }}
                animate={{ opacity: [0.3, 0.85, 0.3] }}
                transition={{ duration: 3.5, repeat: Number.POSITIVE_INFINITY }}
              />

              <ToolbarSection>
                <div
                  className="flex cursor-grab items-center gap-2 px-3 py-2 active:cursor-grabbing"
                  onPointerDown={startToolbarDrag}
                >
                  <motion.span
                    className="flex h-5 w-5 items-center justify-center rounded-md"
                    style={{ background: `linear-gradient(135deg, ${theme.primary}, ${theme.primaryDeep})` }}
                    animate={{ boxShadow: ['0 0 0 #00000000', `0 0 16px ${theme.primaryGlow}`, '0 0 0 #00000000'] }}
                    transition={{ duration: isListening ? MOTION_TEMPO.pulseFast : MOTION_TEMPO.sweep, repeat: Number.POSITIVE_INFINITY }}
                  >
                    <Zap size={10} className="text-white" />
                  </motion.span>
                  <span className="orbitron text-[9px] tracking-[0.2em]" style={{ color: theme.textPrimary }}>
                    KIVA
                  </span>
                  {isListening ? <span className="h-1 w-1 rounded-full" style={{ backgroundColor: theme.success }} /> : null}
                </div>
              </ToolbarSection>

              <ToolbarSection>
                <button
                  type="button"
                  onClick={onReturnToPanel}
                  className="flex items-center gap-1.5 px-3 py-2 text-[10px]"
                  style={{ color: `${theme.primary}82` }}
                  title="Volver al panel principal"
                >
                  <ArrowLeft size={11} />
                  <span>Panel</span>
                </button>
              </ToolbarSection>

              <ToolbarSection>
                <button
                  type="button"
                  onClick={onListenToggle}
                  aria-label={isListening ? 'Detener escucha' : 'Iniciar escucha'}
                  className="flex items-center gap-1.5 px-3 py-2 text-[10px]"
                  style={{ color: isListening ? theme.danger : `${theme.primary}70`, backgroundColor: isListening ? `${theme.danger}08` : 'transparent' }}
                >
                  {isListening ? <Square size={11} /> : <Play size={11} />}
                  {!ultraCompactViewport ? (isListening ? 'Detener' : 'Escuchar') : null}
                </button>
              </ToolbarSection>

              <ToolbarSection>
                <select
                  value={overlayMode}
                  onChange={(event) => {
                    const nextMode = setSharedPromptMode(event.target.value)
                    setOverlayMode(nextMode)
                    window.localStorage.setItem('aria-main-active-mode', nextMode)
                  }}
                  className="orbitron max-w-28 bg-transparent px-2 py-2 text-[9px] outline-none"
                  style={{ color: theme.primary }}
                  title="Modo y chat activo"
                  aria-label="Modo y chat activo"
                >
                  <option value="interview">Entrevista</option>
                  <option value="english">Inglés</option>
                  <option value="meeting">Reunión</option>
                  <option value="code">Código</option>
                  <option value="debug">Debug</option>
                  <option value="writing">Escritura</option>
                  <option value="general">General</option>
                </select>
              </ToolbarSection>

              <ToolbarSection>
                <button
                  type="button"
                  onClick={() => {
                    setTextChatEnabled((prev) => !prev)
                    setCollapsed(false)
                  }}
                  aria-pressed={textChatEnabled}
                  className="flex items-center gap-1.5 px-3 py-2 text-[10px]"
                  style={{
                    color: textChatEnabled ? theme.success : `${theme.primary}45`,
                    backgroundColor: textChatEnabled ? `${theme.success}0c` : 'transparent',
                  }}
                  title={textChatEnabled ? 'Desactivar chat de texto' : 'Activar chat de texto'}
                >
                  <MessageSquare size={11} />
                  {!ultraCompactViewport ? 'Chat' : null}
                </button>
              </ToolbarSection>

              <ToolbarSection>
                <button
                  type="button"
                  onClick={() => setSysAudio((prev) => !prev)}
                  className="flex items-center gap-1.5 px-3 py-2 text-[10px]"
                  style={{ color: sysAudio ? theme.primary : `${theme.primary}30` }}
                >
                  <Monitor size={11} />
                  <span className="hidden sm:inline">Sys</span>
                </button>
              </ToolbarSection>

              <ToolbarSection>
                <button
                  type="button"
                  onClick={() => setMicOn((prev) => !prev)}
                  className="flex items-center gap-1.5 px-3 py-2 text-[10px]"
                  style={{ color: micOn ? theme.secondary : `${theme.primary}30` }}
                >
                  {micOn ? <Mic size={11} /> : <MicOff size={11} />}
                  <span className="hidden sm:inline">Mic</span>
                </button>
              </ToolbarSection>

              <ToolbarSection>
                <button
                  type="button"
                  onClick={() => setSide((prev) => (prev === 'right' ? 'left' : 'right'))}
                  className="flex items-center gap-1 px-3 py-2 text-[10px]"
                  style={{ color: `${theme.primary}70` }}
                >
                  {side === 'right' ? <ChevronLeft size={11} /> : <ChevronRight size={11} />}
                  <span className="hidden md:inline">{side === 'right' ? 'Izq' : 'Der'}</span>
                </button>
              </ToolbarSection>

              <ToolbarSection>
                <button
                  type="button"
                  onClick={() => {
                    if (overlaySpeakingMessageId !== null) {
                      overlayStopVoiceRef.current()
                      return
                    }

                    const lastAi = [...msgs].reverse().find((entry) => entry.role === 'ai' && entry.content.trim())
                    if (lastAi) {
                      void overlaySpeakVoiceRef.current(lastAi.content, lastAi.id)
                    }
                  }}
                  aria-pressed={overlaySpeakingMessageId !== null}
                  className="flex items-center gap-1.5 px-3 py-2 text-[10px]"
                  style={{
                    color: overlaySpeakingMessageId !== null ? theme.success : `${theme.primary}70`,
                    backgroundColor: overlaySpeakingMessageId !== null ? `${theme.success}0c` : 'transparent',
                  }}
                  title={overlaySpeakingMessageId !== null ? 'Detener voz' : 'Leer ultima respuesta con voz KIVA'}
                >
                  {overlaySpeakingMessageId !== null ? <Square size={11} /> : <Volume2 size={11} />}
                  <span className="hidden sm:inline">{overlaySpeakingMessageId !== null ? 'Callar' : 'Voz'}</span>
                </button>
              </ToolbarSection>

              <ToolbarSection>
                <div className="flex items-center gap-1.5 px-3 py-2">
                  <button
                    type="button"
                    onClick={onOverlayZoomOut}
                    className="flex h-5 w-5 items-center justify-center rounded-md border"
                    style={{
                      borderColor: `${theme.primary}22`,
                      color: `${theme.primary}65`,
                      backgroundColor: `${theme.primary}08`,
                    }}
                    title="Zoom -"
                  >
                    <ZoomOut size={10} />
                  </button>

                  <button
                    type="button"
                    onClick={onOverlayZoomReset}
                    className="mono rounded-md border px-2 py-[2px] text-[9px]"
                    style={{
                      borderColor: `${theme.primary}22`,
                      color: theme.primary,
                      backgroundColor: `${theme.primary}0a`,
                    }}
                    title="Reset zoom"
                  >
                    {overlayScalePct}%
                  </button>

                  <button
                    type="button"
                    onClick={onOverlayZoomIn}
                    className="flex h-5 w-5 items-center justify-center rounded-md border"
                    style={{
                      borderColor: `${theme.primary}22`,
                      color: `${theme.primary}65`,
                      backgroundColor: `${theme.primary}08`,
                    }}
                    title="Zoom +"
                  >
                    <ZoomIn size={10} />
                  </button>
                </div>
              </ToolbarSection>

              <ToolbarSection>
                <div className="flex items-center gap-2 px-3 py-2" onPointerDown={(event) => event.stopPropagation()}>
                  <span className="mono text-[8px]" style={{ color: theme.textGhost }} title="Ancho de la columna">
                    Ancho
                  </span>
                  <input
                    aria-label="Ancho de la columna"
                    type="range"
                    min={widthSliderMin}
                    max={widthSliderMax}
                    value={effectiveBubbleWidth}
                    onChange={(event) => setBubbleWidth(Number(event.target.value))}
                    style={{ accentColor: theme.primary }}
                  />
                </div>
              </ToolbarSection>

              <ToolbarSection>
                <div className="flex items-center gap-2 px-3 py-2" onPointerDown={(event) => event.stopPropagation()}>
                  <span className="mono text-[8px]" style={{ color: theme.textGhost }} title="Opacidad del fondo del chat">
                    Fondo
                  </span>
                  <input
                    aria-label="Opacidad del fondo del chat"
                    type="range"
                    min={30}
                    max={100}
                    value={opacity}
                    onChange={(event) => setOpacity(Number(event.target.value))}
                    style={{ accentColor: theme.secondary }}
                  />
                </div>
              </ToolbarSection>

              <ToolbarSection>
                <div className="flex items-center gap-2 px-3 py-2" onPointerDown={(event) => event.stopPropagation()}>
                  <span className="mono text-[8px]" style={{ color: theme.textGhost }} title="Tamaño del texto">
                    Texto
                  </span>
                  <input
                    aria-label="Tamaño del texto"
                    type="range"
                    min={10}
                    max={16}
                    value={fontSize}
                    onChange={(event) => setFontSize(Number(event.target.value))}
                    style={{ accentColor: theme.success }}
                  />
                </div>
              </ToolbarSection>

              <ToolbarSection>
                <button
                  type="button"
                  onClick={() => setCompact((prev) => !prev)}
                  className="px-3 py-2"
                  style={{ color: compact ? theme.primary : `${theme.primary}30` }}
                >
                  <ScanLine size={12} />
                </button>
              </ToolbarSection>

              <ToolbarSection>
                <button
                  type="button"
                  onClick={() => setCollapsed((prev) => !prev)}
                  className="px-3 py-2"
                  style={{ color: `${theme.primary}35` }}
                >
                  {collapsed ? <Maximize2 size={12} /> : <Minimize2 size={12} />}
                </button>
              </ToolbarSection>

              <ToolbarSection>
                <button
                  type="button"
                  onClick={() => setBarHidden(true)}
                  className="px-3 py-2"
                  style={{ color: `${theme.primary}20` }}
                >
                  <EyeOff size={12} />
                </button>
              </ToolbarSection>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {barHidden ? (
          <motion.div
            key="peek-bar"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="absolute left-1/2 top-1 z-30 flex -translate-x-1/2 items-center gap-1"
            data-overlay-interactive="true"
          >
            <motion.button
              type="button"
              onClick={() => {
                setBarHidden(false)
                registerToolbarActivity()
              }}
              className="relative flex h-5 w-8 items-center justify-center overflow-hidden rounded-full border"
              style={{ backgroundColor: '#05060ee6', borderColor: `${theme.primary}60`, backdropFilter: 'blur(12px)' }}
              animate={{ boxShadow: [`0 0 4px ${theme.primary}20`, `0 0 14px ${theme.primary}70`, `0 0 4px ${theme.primary}20`] }}
              transition={{ duration: 2.4, repeat: Number.POSITIVE_INFINITY, ease: 'easeInOut' }}
              title="Expandir controles"
            >
              <motion.span
                className="absolute inset-y-0 w-2"
                style={{ background: `linear-gradient(90deg, transparent, ${theme.primary}55, transparent)` }}
                animate={{ x: [-24, 24] }}
                transition={{ duration: 1.8, repeat: Number.POSITIVE_INFINITY, ease: 'linear' }}
              />
              <Eye size={10} style={{ color: theme.primary }} />
            </motion.button>

            <button
              type="button"
              onClick={onReturnToPanel}
              className="flex h-5 items-center gap-1 rounded-full border px-2 text-[9px]"
              style={{ backgroundColor: '#05060eb3', borderColor: '#ffffff18', backdropFilter: 'blur(12px)', color: theme.primary }}
              title="Volver al panel"
            >
              <ArrowLeft size={10} />
              <span>Panel</span>
            </button>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <button
        type="button"
        onClick={onReturnToPanel}
        className="absolute bottom-12 left-4 z-30 flex items-center gap-2 rounded-lg border px-3 py-2 text-[11px]"
        style={{
          backgroundColor: '#05060ea6',
          borderColor: '#ffffff18',
          backdropFilter: 'blur(12px)',
          color: `${theme.primary}99`,
        }}
        data-overlay-interactive="true"
        title="Volver al panel principal"
      >
        <ArrowLeft size={12} />
        {!compactViewport ? 'Panel' : null}
      </button>

      <AnimatePresence>
        {!collapsed ? (
          <motion.aside
            key="bubble-column"
            initial={{ opacity: 0, x: side === 'right' ? 24 : -24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: side === 'right' ? 24 : -24 }}
            transition={{ duration: MOTION_TEMPO.viewSwitch, ease: HUD_EASE }}
            className="absolute bottom-0 top-0 z-20 flex flex-col"
            style={{
              [side]: 0,
              width: effectiveBubbleWidth,
              paddingTop: 58,
              paddingBottom: 44,
            }}
            data-overlay-interactive="true"
          >
            <span
              className="pointer-events-none absolute bottom-0 top-0 w-px"
              style={{
                [side === 'right' ? 'left' : 'right']: 0,
                background: `linear-gradient(to bottom, transparent 5%, ${theme.primary}28 30%, ${theme.primary}28 70%, transparent 95%)`,
              }}
            />

            <div className="aria-scrollbar-none flex-1 space-y-2 overflow-y-auto px-3" style={{ scrollbarWidth: 'none' }}>
              <AnimatePresence mode="popLayout">
                {msgs.length === 0 ? (
                  <motion.div
                    key="overlay-empty"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    className="flex h-full flex-col items-center justify-center"
                  >
                    <motion.div
                      className="mb-3 flex h-12 w-12 items-center justify-center"
                      style={{
                        clipPath: 'polygon(0 0, calc(100% - 6px) 0, 100% 6px, 100% 100%, 0 100%)',
                        backgroundColor: `${theme.primary}14`,
                        border: `1px solid ${theme.primary}35`,
                      }}
                      animate={{ boxShadow: ['0 0 0 #00000000', `0 0 24px ${theme.primary}55`, '0 0 0 #00000000'] }}
                      transition={{ duration: MOTION_TEMPO.sweep, repeat: Number.POSITIVE_INFINITY }}
                    >
                      <Zap size={14} style={{ color: theme.primary }} />
                    </motion.div>
                    <p className="orbitron text-[8px] tracking-[0.2em]" style={{ color: theme.textVGhost }}>
                      KIVA en espera
                    </p>
                    <p className="orbitron text-[8px] tracking-[0.2em]" style={{ color: `${theme.primary}40` }}>
                      Presiona Escuchar
                    </p>
                  </motion.div>
                ) : (
                  <div className="space-y-2">
                    {msgs.map((msg) => (
                      <FloatingBubble
                        key={msg.id}
                        msg={msg}
                        compact={compact}
                        fontSize={fontSize}
                        primary={theme.primary}
                        secondary={theme.secondary}
                        background={theme.bgDeep}
                        backgroundOpacity={opacity / 100}
                        labelColor={theme.textPrimary}
                        useRoleColor={roleColor}
                        animateTyping={enableAnimations && msg.role === 'ai' && msg.id === lastAnimId}
                        speaking={overlaySpeakingMessageId === msg.id}
                        onSpeak={(id, content) => void overlaySpeakVoiceRef.current(content, id)}
                        onStopSpeak={() => overlayStopVoiceRef.current()}
                        onTypingDone={(id) => {
                          if (lastAnimId === id) {
                            setLastAnimId(null)
                          }
                        }}
                      />
                    ))}

                    <AnimatePresence>
                      {showWaitingDots && thinking ? (
                                              <ThinkingDots
                                                key="thinking"
                                                primary={theme.primary}
                                                background={theme.bgDeep}
                                                textColor={theme.textPrimary}
                                              />
                                            ) : null}
                    </AnimatePresence>
                  </div>
                )}
              </AnimatePresence>
              <div ref={endRef} />
            </div>

            <AnimatePresence initial={false}>
              {textChatEnabled ? (
                <motion.form
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 10 }}
                  onSubmit={(event) => {
                    event.preventDefault()
                    void sendTextMessage()
                  }}
                  className="mx-3 mt-2 flex items-center gap-2 rounded-xl border p-1.5"
                  style={{
                    borderColor: `${theme.primary}35`,
                    backgroundColor: `${theme.bgDeep}${Math.round((opacity / 100) * 255).toString(16).padStart(2, '0')}`,
                    backdropFilter: 'blur(20px) saturate(1.5)',
                    boxShadow: `0 0 24px ${theme.primary}12`,
                  }}
                  data-overlay-interactive="true"
                >
                  <input
                    value={textInput}
                    onChange={(event) => setTextInput(event.target.value)}
                    placeholder="Escribe a KIVA..."
                    className="mono min-w-0 flex-1 bg-transparent px-2 py-1.5 text-[10px] outline-none"
                    style={{ color: theme.textPrimary }}
                    autoComplete="off"
                    aria-label="Mensaje para KIVA"
                  />
                  <button
                    type="submit"
                    disabled={!textInput.trim() || thinking}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
                    style={{
                      color: textInput.trim() && !thinking ? theme.primary : theme.textGhost,
                      borderColor: `${theme.primary}30`,
                      backgroundColor: `${theme.primary}12`,
                    }}
                    title="Enviar mensaje"
                  >
                    <Send size={12} />
                  </button>
                </motion.form>
              ) : null}
            </AnimatePresence>
          </motion.aside>
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {collapsed ? (
          <motion.button
            key="overlay-pill"
            type="button"
            onClick={() => setCollapsed(false)}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="absolute bottom-32 z-30 flex items-center gap-2 rounded-full border px-3 py-2"
            style={{
              [side]: 12,
              backgroundColor: '#05060edd',
              borderColor: `${theme.primary}22`,
              backdropFilter: 'blur(18px)',
            }}
            data-overlay-interactive="true"
          >
            <motion.span
              className="flex h-5 w-5 items-center justify-center rounded-md"
              style={{ background: `linear-gradient(135deg, ${theme.primary}, ${theme.primaryDeep})` }}
              animate={isListening ? { boxShadow: ['0 0 0 #00000000', `0 0 14px ${theme.primaryGlow}`, '0 0 0 #00000000'] } : {}}
              transition={{ duration: MOTION_TEMPO.pulseMedium, repeat: Number.POSITIVE_INFINITY }}
            >
              <Zap size={10} className="text-white" />
            </motion.span>
            <span className="orbitron text-[9px] tracking-[0.2em]" style={{ color: theme.textPrimary }}>
              KIVA
            </span>
            {isListening ? <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: theme.success }} /> : null}
            <span className="mono rounded-full border px-2 py-[2px] text-[8px]" style={{ borderColor: `${theme.primary}25`, color: theme.primary }}>
              {msgs.length}
            </span>
            <Maximize2 size={12} style={{ color: theme.textGhost }} />
          </motion.button>
        ) : null}
      </AnimatePresence>

      {!compactViewport ? (
        <div
          className="absolute top-12 z-20 space-y-1 rounded-lg border px-2 py-1.5"
          style={{
            [side === 'right' ? 'left' : 'right']: 10,
            backgroundColor: `${theme.bgDeep}ed`,
            borderColor: `${theme.primary}55`,
            backdropFilter: 'blur(14px)',
            boxShadow: `0 0 16px ${theme.primary}14`,
          }}
          title={`${apiStatusText} · ${watchdogSnapshot.message} · api:${apiConnection} · stt:${sttMs}ms · apiMs:${apiMs}ms · tok:${tokens} · words:${words} · sid:${(backendSessionId || '--------').slice(0, 8)} · cid:${(conversationId || '--------').slice(0, 8)}`}
          data-overlay-interactive="true"
        >
          <div className="mono text-[8px] font-semibold" style={{ color: theme.textPrimary }}>
            SYS <span style={{ color: sysAudio ? theme.primary : theme.textMuted }}>{sysAudio ? 'ON' : 'OFF'}</span>
          </div>
          <div className="mono text-[8px] font-semibold" style={{ color: theme.textPrimary }}>
            MIC <span style={{ color: micOn ? theme.secondary : theme.textMuted }}>{micOn ? 'ON' : 'OFF'}</span>
          </div>
          <div className="mono text-[8px] font-semibold" style={{ color: theme.textPrimary }}>
            MODE <span style={{ color: theme.success }}>{overlayModeLabel}</span>
          </div>
        </div>
      ) : null}
    </div>
  )
}
