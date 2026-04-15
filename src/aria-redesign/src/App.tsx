import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import {
  Activity,
  Briefcase,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Copy,
  Cpu,
  Eye,
  Globe,
  LoaderCircle,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  Network,
  Play,
  Plus,
  RadioTower,
  RefreshCw,
  SendHorizontal,
  Settings,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import {
  ApiRequestError,
  AriaApiClient,
  resolveDynamicString,
} from './lib/ariaApi'
import {
  DEFAULT_AUDIO_RUNTIME_OPTIONS,
  DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS,
  loadRuntimeConfig,
  loadSessionBundle,
  transcribeWaveBytes,
  type AudioRuntimeOptions,
  type TranscriptionRuntimeOptions,
} from './lib/runtimeBridge'

type ViewMode = 'panel' | 'overlay'
type MessageRole = 'audio' | 'aria'
type Side = 'left' | 'right'
type ModeId = 'interview' | 'english' | 'meeting' | 'code-review'
type SimModeId = Exclude<ModeId, 'code-review'>
type ApiConnectionState = 'connecting' | 'online' | 'offline'

type SegmentType = 'text' | 'bold' | 'code'

interface RichSegment {
  type: SegmentType
  value: string
}

interface ModeDefinition {
  id: ModeId
  name: string
  description: string
  icon: LucideIcon
  color: string
  badge?: string
  language: 'ES' | 'EN'
  disabled?: boolean
}

interface MessageEntry {
  id: string
  role: MessageRole
  text: string
  timestamp: number
  copied: boolean
}

interface ConversationPair {
  prompt: string
  response: string
}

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

const ENTRY_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1]

const PRESETS = ['Efficient', 'Warm', 'Enthusiastic', 'No Headers', 'No Emoji']

const MODES: ModeDefinition[] = [
  {
    id: 'interview',
    name: 'Interview Assistant',
    description: 'Respuestas cortas para entrevistas',
    icon: Briefcase,
    color: '#00d4ff',
    language: 'ES',
  },
  {
    id: 'english',
    name: 'English Practice',
    description: 'Simula feedback de speaking',
    icon: Globe,
    color: '#a78bfa',
    language: 'EN',
  },
  {
    id: 'meeting',
    name: 'Meeting Notes',
    description: 'Sintetiza acuerdos y riesgos',
    icon: MessageSquare,
    color: '#34d399',
    badge: 'New',
    language: 'ES',
  },
  {
    id: 'code-review',
    name: 'Code Review',
    description: 'Pipeline de revision avanzada',
    icon: Network,
    color: '#fb923c',
    badge: 'Soon',
    language: 'ES',
    disabled: true,
  },
]

const MODE_SEQUENCES: Record<SimModeId, ConversationPair[]> = {
  interview: [
    {
      prompt: 'En Spring Boot, como separas un microservicio de pagos para que escale sin romper consistencia?',
      response:
        'Empieza por bounded contexts y usa transacciones locales + eventos. Para consistencia eventual, patron Outbox + consumidor idempotente. Si el flujo cruza servicios, compensa con Saga orquestada y guarda correlation-id en cada evento.',
    },
    {
      prompt: 'Que responderias si te preguntan sobre resiliencia en llamadas REST entre microservicios?',
      response:
        'Aplicaria timeout corto, retry con backoff y circuit breaker por dependencia. En Java usaria Resilience4j con bulkhead para aislar hilos y evitar que una dependencia lenta congele toda la API.',
    },
    {
      prompt: 'Como justificas usar Clean Architecture frente a una arquitectura por capas clasica?',
      response:
        'Porque mantiene reglas de negocio independientes del framework. Las dependencias apuntan hacia el dominio, lo que mejora testabilidad y facilita cambiar persistencia o transporte sin reescribir casos de uso.',
    },
  ],
  english: [
    {
      prompt: 'Can you explain when to use synchronous vs asynchronous communication in microservices?',
      response:
        'Use synchronous requests for immediate user feedback and strict validations. Use asynchronous events for workflows that tolerate delay, reduce coupling, and scale independently. A practical mix is command via REST and state propagation via events.',
    },
    {
      prompt: 'Give me a concise answer about API versioning strategy in production.',
      response:
        'Prefer backward-compatible changes by default. For breaking changes, publish a new versioned contract and run both versions during migration. Track deprecation windows and expose usage metrics to remove old versions safely.',
    },
    {
      prompt: 'How would you answer a design-pattern question for a backend interview?',
      response:
        'I would start with the problem context, then pick a pattern with trade-offs. For example, Strategy for pluggable pricing rules, Factory for controlled object creation, and Decorator when behavior must be extended without modifying core classes.',
    },
  ],
  meeting: [
    {
      prompt: 'Necesito resumen de la reunion: migracion a microservicios sin detener operaciones.',
      response:
        'Acuerdos: extraer primero autenticacion y catalogo, mantener monolito como source of truth temporal, y activar trazabilidad distribuida desde el dia uno. Riesgo principal: deuda de contratos sin versionado claro.',
    },
    {
      prompt: 'Que tareas tecnicas concretas quedan para la siguiente semana?',
      response:
        'Pendientes: definir esquema de eventos, crear plantilla base Spring Boot con observabilidad, preparar pruebas de carga para endpoint de ordenes y cerrar politica de retries entre servicios.',
    },
    {
      prompt: 'Dame un cierre ejecutivo de 20 segundos para compartir con liderazgo.',
      response:
        'Plan validado en tres fases con riesgo controlado: desacoplar dominios criticos, estandarizar contratos y medir latencia extremo a extremo. Se espera reducir cuellos de despliegue y mejorar resiliencia sin interrumpir negocio.',
    },
  ],
}

const MODE_METRICS = [
  { id: 'p95', label: 'p95', icon: Activity, color: '#00d4ff' },
  { id: 'stt', label: 'STT', icon: Clock3, color: '#a78bfa' },
  { id: 'api', label: 'API', icon: Cpu, color: '#10b981' },
]

const getNow = () => Date.now()

const randomHex = () =>
  Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join('').toUpperCase()

const randomSttLatency = () => 2600 + Math.floor(Math.random() * 1800)

const percentile = (values: number[], rank: number, fallback: number) => {
  if (values.length === 0) {
    return fallback
  }

  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * rank) - 1))
  return sorted[index]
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

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup()
      resolve()
    }, ms)

    const onAbort = () => {
      window.clearTimeout(timer)
      cleanup()
      reject(new DOMException('Aborted', 'AbortError'))
    }

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort)
    }

    signal?.addEventListener('abort', onAbort, { once: true })
  })

const formatClock = (timestamp: number) =>
  new Intl.DateTimeFormat('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(timestamp)

const formatDuration = (seconds: number) => {
  const mm = Math.floor(seconds / 60)
  const ss = seconds % 60
  return `${mm.toString().padStart(2, '0')}:${ss.toString().padStart(2, '0')}`
}

const parseRichText = (value: string): RichSegment[] => {
  const segments = value.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean)
  return segments.map((segment) => {
    if (segment.startsWith('**') && segment.endsWith('**')) {
      return { type: 'bold', value: segment.slice(2, -2) }
    }

    if (segment.startsWith('`') && segment.endsWith('`')) {
      return { type: 'code', value: segment.slice(1, -1) }
    }

    return { type: 'text', value: segment }
  })
}

const UrlLikeRegex = /(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?\b/gi
const CaptionBoilerplateRegex = /\b(?:suscr[ii]bete|subscribe(?:\s+now)?|amara\.org|subtitles?|subtitulos?|subt[ii]tulos?|caption(?:s)?|closed\s+captions?|turn\s+on\s+notifications?)\b/gi
const BracketedNoiseRegex = /\[(?:\s*(?:music|musica|applause|laughter|noise|silence|inaudible|sfx|ruido|sonido)\s*)\]/gi
const AngleNoiseRegex = /<(?:\s*(?:music|applause|laughter|noise|silence|inaudible|sfx|ruido|sonido)\s*)>/gi
const SymbolOnlyRegex = /^[\p{P}\p{S}\s]+$/u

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

const normalizeTranscript = (raw: string) => {
  const trimmed = raw.trim()
  if (!trimmed) {
    return ''
  }

  const cleaned = trimmed
    .replace(BracketedNoiseRegex, ' ')
    .replace(AngleNoiseRegex, ' ')
    .replace(UrlLikeRegex, ' ')
    .replace(CaptionBoilerplateRegex, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  if (!cleaned) {
    return ''
  }

  if (cleaned.length <= 3) {
    return ''
  }

  if (SymbolOnlyRegex.test(cleaned)) {
    return ''
  }

  return cleaned
}

const HudCorners = ({ color }: { color: string }) => (
  <>
    <span className="pointer-events-none absolute left-0 top-0 h-3.5 w-3.5" style={{ borderLeft: `1px solid ${color}`, borderTop: `1px solid ${color}` }} />
    <span className="pointer-events-none absolute bottom-0 right-0 h-3.5 w-3.5" style={{ borderBottom: `1px solid ${color}`, borderRight: `1px solid ${color}` }} />
  </>
)

function App() {
  const [view, setView] = useState<ViewMode>('panel')
  const [activeMode, setActiveMode] = useState<ModeId>('interview')
  const [selectedPresets, setSelectedPresets] = useState<string[]>(['Efficient', 'No Emoji'])
  const [messages, setMessages] = useState<MessageEntry[]>([])
  const [draft, setDraft] = useState('')
  const [isListening, setIsListening] = useState(false)
  const [isThinking, setIsThinking] = useState(false)
  const [typingMessageId, setTypingMessageId] = useState<string | null>(null)
  const [systemEnabled, setSystemEnabled] = useState(true)
  const [micEnabled, setMicEnabled] = useState(false)
  const [overlaySide, setOverlaySide] = useState<Side>('right')
  const [overlayWidth, setOverlayWidth] = useState(320)
  const [overlayOpacity, setOverlayOpacity] = useState(82)
  const [overlayCollapsed, setOverlayCollapsed] = useState(false)
  const [sessionSeconds, setSessionSeconds] = useState(0)
  const [audioRuntime, setAudioRuntime] = useState<AudioRuntimeOptions>(DEFAULT_AUDIO_RUNTIME_OPTIONS)
  const [transcriptionRuntime, setTranscriptionRuntime] =
    useState<TranscriptionRuntimeOptions>(DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS)
  const [settingsPath, setSettingsPath] = useState('')
  const [apiConnection, setApiConnection] = useState<ApiConnectionState>('connecting')
  const [apiStatusText, setApiStatusText] = useState('Iniciando conexion con backend...')
  const [backendSessionId, setBackendSessionId] = useState('')
  const [conversationId, setConversationId] = useState('')
  const [apiLatencySamples, setApiLatencySamples] = useState<number[]>([])
  const [lastApiLatencyMs, setLastApiLatencyMs] = useState(4335)
  const [sttLatencyMs, setSttLatencyMs] = useState(3619)

  const chatEndRef = useRef<HTMLDivElement | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const apiClientRef = useRef<AriaApiClient | null>(null)
  const sessionIdRef = useRef('')
  const conversationIdRef = useRef('')
  const captureRuntimeRef = useRef<ActiveCaptureRuntime | null>(null)
  const turnProcessingQueueRef = useRef(Promise.resolve())
  const localSessionSeed = useMemo(() => randomHex(), [])

  const activeModeInfo = useMemo(
    () => MODES.find((item) => item.id === activeMode) ?? MODES[0],
    [activeMode],
  )

  const messageCountLabel = useMemo(() => `${messages.length}`, [messages.length])
  const shownSessionId = useMemo(
    () => (backendSessionId || localSessionSeed).slice(0, 12).toUpperCase(),
    [backendSessionId, localSessionSeed],
  )
  const p95LatencyMs = useMemo(
    () => Math.round(percentile(apiLatencySamples, 0.95, 9181)),
    [apiLatencySamples],
  )
  const metricValues = useMemo(
    () => ({
      p95: `${p95LatencyMs}ms`,
      stt: `${Math.round(sttLatencyMs)}ms`,
      api: `${Math.round(lastApiLatencyMs)}ms`,
    }),
    [p95LatencyMs, sttLatencyMs, lastApiLatencyMs],
  )
  const apiBadge = useMemo(() => {
    if (apiConnection === 'online') {
      return { label: 'API ONLINE', dot: '#10b981', border: 'rgba(16,185,129,0.22)', bg: 'rgba(16,185,129,0.08)', text: '#10b981' }
    }

    if (apiConnection === 'connecting') {
      return { label: 'API CONNECTING', dot: '#fb923c', border: 'rgba(251,146,60,0.25)', bg: 'rgba(251,146,60,0.08)', text: '#fb923c' }
    }

    return { label: 'API OFFLINE', dot: '#ef4444', border: 'rgba(239,68,68,0.24)', bg: 'rgba(239,68,68,0.08)', text: '#ef4444' }
  }, [apiConnection])

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages, isThinking, view, overlayCollapsed])

  useEffect(() => {
    const handleShortcut = (event: globalThis.KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'o') {
        event.preventDefault()
        setView((prev) => (prev === 'panel' ? 'overlay' : 'panel'))
      }
    }

    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [])

  useEffect(() => {
    if (!isListening) {
      return
    }

    const timer = window.setInterval(() => {
      setSessionSeconds((prev) => prev + 1)
    }, 1000)

    return () => window.clearInterval(timer)
  }, [isListening])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  const pushApiSample = (value: number) => {
    setApiLatencySamples((prev) => [...prev.slice(-49), value])
  }

  const syncSessionState = useCallback((sessionId: string, conversation: string) => {
    sessionIdRef.current = sessionId
    conversationIdRef.current = conversation
    setBackendSessionId(sessionId)
    setConversationId(conversation)
  }, [])

  const ensureConversation = useCallback(async (
    client: AriaApiClient,
    sessionId: string,
    signal?: AbortSignal,
  ) => {
    try {
      const listed = await client.listConversations(
        sessionId,
        {
          limit: 1,
          offset: 0,
          includeArchived: false,
          autoRecover: true,
        },
        signal,
      )

      const existing = listed.items[0]?.id
      if (existing) {
        return existing
      }
    } catch {
      // Continua a creacion nueva como fallback.
    }

    try {
      const created = await client.startNewConversation(sessionId, true, signal)
      const createdConversation =
        resolveDynamicString(created, ['conversation_id', 'conversationId', 'id']) || ''
      if (createdConversation) {
        return createdConversation
      }
    } catch {
      // Reintento final con listado posterior.
    }

    try {
      const listedAfterCreate = await client.listConversations(
        sessionId,
        {
          limit: 1,
          offset: 0,
          includeArchived: false,
          autoRecover: true,
        },
        signal,
      )

      return listedAfterCreate.items[0]?.id || ''
    } catch {
      return ''
    }
  }, [])

  const initializeBackend = useCallback(async (signal?: AbortSignal) => {
    setApiConnection('connecting')
    setApiStatusText('Conectando con API...')

    try {
      const runtime = await loadRuntimeConfig()
      if (signal?.aborted) {
        return false
      }

      setAudioRuntime(runtime.audio)
      setTranscriptionRuntime(runtime.transcription)
      setSettingsPath(runtime.settingsPath || '')

      const client = new AriaApiClient(runtime.config)
      apiClientRef.current = client

      const health = await client.getHealth(signal)
      if (!health.ok) {
        throw new Error('Endpoint /health reporta ok=false')
      }

      let sessions = await client.listSessions(signal)
      let sessionId = sessions.sessions[0] || ''

      if (!sessionId && runtime.config.autoImportBundleOnEmptySessions) {
        const bundle = await loadSessionBundle(runtime.config.sessionBundlePath)
        if (bundle) {
          try {
            const imported = await client.importSessionBundle(
              {
                bundle,
                strict_check: runtime.config.sessionImportStrictCheck,
              },
              signal,
            )

            sessionId =
              resolveDynamicString(imported, ['session_id', 'sessionId', 'id']) || ''
          } catch {
            // Si falla import, continua con bootstrap.
          }
        }
      }

      if (!sessionId) {
        try {
          const bootstrapped = await client.bootstrapSession(
            {
              capture_file: runtime.config.bootstrapCaptureFile,
              refresh_sentinel: true,
              refresh_conduit: true,
              allow_mode_fallback: true,
              strict_check: runtime.config.sessionImportStrictCheck,
            },
            signal,
          )

          sessionId =
            resolveDynamicString(bootstrapped, ['session_id', 'sessionId', 'id']) || ''
        } catch {
          // Reintento final leyendo /sessions.
        }
      }

      if (!sessionId) {
        sessions = await client.listSessions(signal)
        sessionId = sessions.sessions[0] || ''
      }

      if (!sessionId) {
        throw new Error('API conectada pero sessions=0')
      }

      const conversation = await ensureConversation(client, sessionId, signal)
      syncSessionState(sessionId, conversation)

      let watchdogSeconds = 0
      try {
        const watchdog = await client.getSessionWatchdog(sessionId, 900, signal)
        watchdogSeconds = Math.max(0, Number(watchdog.watchdog?.bearer_seconds_left) || 0)
      } catch {
        watchdogSeconds = 0
      }

      const statusPieces = [
        'API conectada',
        `sesion ${sessionId.slice(0, 8)}`,
      ]

      if (conversation) {
        statusPieces.push(`conv ${conversation.slice(0, 8)}`)
      }

      if (watchdogSeconds > 0) {
        statusPieces.push(`token ${watchdogSeconds}s`)
      }

      if (runtime.settingsPath) {
        statusPieces.push('cfg local detectada')
      }

      setApiConnection('online')
      setApiStatusText(statusPieces.join(' · '))
      return true
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return false
      }

      setApiConnection('offline')
      setApiStatusText('Backend no disponible. Continuando en modo fallback.')
      return false
    }
  }, [ensureConversation, syncSessionState])

  useEffect(() => {
    const controller = new AbortController()
    void initializeBackend(controller.signal)

    return () => {
      controller.abort()
    }
  }, [initializeBackend])

  const addMessage = (role: MessageRole, text: string) => {
    const newEntry: MessageEntry = {
      id: crypto.randomUUID(),
      role,
      text,
      timestamp: getNow(),
      copied: false,
    }

    setMessages((prev) => [...prev, newEntry])
    return newEntry.id
  }

  const updateMessageText = (id: string, text: string) => {
    setMessages((prev) =>
      prev.map((entry) =>
        entry.id === id
          ? {
              ...entry,
              text,
            }
          : entry,
      ),
    )
  }

  const setCopiedFlag = (id: string, copied: boolean) => {
    setMessages((prev) =>
      prev.map((entry) =>
        entry.id === id
          ? {
              ...entry,
              copied,
            }
          : entry,
      ),
    )
  }

  const appendMessageDelta = (id: string, deltaText: string) => {
    if (!deltaText) {
      return
    }

    setMessages((prev) =>
      prev.map((entry) =>
        entry.id === id
          ? {
              ...entry,
              text: `${entry.text}${deltaText}`,
            }
          : entry,
      ),
    )
  }

  const resolveTypewriterDelayMs = (fullText: string, apiLatencyMs?: number) => {
    let delayMs = 5

    if (typeof apiLatencyMs === 'number' && apiLatencyMs >= 2500) {
      delayMs = 3
    }

    if (fullText.length >= 260) {
      delayMs = Math.min(delayMs, 3)
    }

    if (fullText.length >= 420) {
      delayMs = Math.min(delayMs, 2)
    }

    return delayMs
  }

  const typewriterReply = async (fullText: string, signal?: AbortSignal, apiLatencyMs?: number) => {
    const id = addMessage('aria', '')
    setTypingMessageId(id)

    if (fullText.length === 0) {
      setTypingMessageId(null)
      return
    }

    const delayMs = resolveTypewriterDelayMs(fullText, apiLatencyMs)
    for (let index = 1; index <= fullText.length; index += 1) {
      updateMessageText(id, fullText.slice(0, index))
      const currentChar = fullText[index - 1]
      const shouldDelay =
        index < fullText.length &&
        currentChar !== ' ' &&
        currentChar !== '\n'

      if (shouldDelay) {
        await sleep(delayMs, signal)
      }
    }

    setTypingMessageId(null)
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

  const stopListening = () => {
    abortRef.current?.abort()
    abortRef.current = null
    void releaseCaptureRuntime()
    setIsListening(false)
    setIsThinking(false)
    setTypingMessageId(null)
  }

  const sendPromptWithBackend = async (
    prompt: string,
    fallbackText: string,
    signal?: AbortSignal,
    allowRecovery = true,
  ) => {
    setIsThinking(true)
    const networkStartedAt = performance.now()

    try {
      if (!apiClientRef.current || !sessionIdRef.current) {
        await initializeBackend(signal)
      }

      const client = apiClientRef.current
      const activeSessionId = sessionIdRef.current
      let messageToType = ''
      let streamMessageId = ''
      let streamedText = ''

      if (!client || !activeSessionId) {
        await typewriterReply(fallbackText, signal)
        return
      }

      const response = await client.sendMessageStreaming(
        activeSessionId,
        {
          text: prompt,
          auto_recover: true,
        },
        {
          onTextDelta: (deltaText) => {
            if (!deltaText) {
              return
            }

            if (!streamMessageId) {
              streamMessageId = addMessage('aria', '')
              setTypingMessageId(streamMessageId)
            }

            streamedText += deltaText
            appendMessageDelta(streamMessageId, deltaText)
          },
        },
        signal,
      )

      messageToType = response.text || fallbackText

      const networkMs = Math.max(1, Math.round(performance.now() - networkStartedAt))
      setLastApiLatencyMs(networkMs)
      pushApiSample(networkMs)
      setApiConnection('online')

      const summary = [
        'API conectada',
        `sesion ${activeSessionId.slice(0, 8)}`,
      ]

      if (conversationIdRef.current) {
        summary.push(`conv ${conversationIdRef.current.slice(0, 8)}`)
      }

      setApiStatusText(summary.join(' · '))

      if (streamMessageId) {
        if (messageToType.startsWith(streamedText) && messageToType.length > streamedText.length) {
          appendMessageDelta(streamMessageId, messageToType.slice(streamedText.length))
        }
      } else if (messageToType) {
        await typewriterReply(messageToType, signal, networkMs)
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return
      }

      if (allowRecovery && looksLikeMissingSession(error)) {
        const recovered = await initializeBackend(signal)
        if (recovered) {
          await sendPromptWithBackend(prompt, fallbackText, signal, false)
          return
        }
      }

      setApiConnection('offline')
      setApiStatusText('Error de API. Respuesta temporal en modo fallback.')
      await typewriterReply(fallbackText, signal)
    } finally {
      setTypingMessageId(null)
      setIsThinking(false)
    }
  }

  const runSequence = async (modeId: SimModeId, signal: AbortSignal) => {
    const sequence = MODE_SEQUENCES[modeId]

    for (let index = 0; index < sequence.length; index += 1) {
      const pair = sequence[index]

      await sleep(index === 0 ? 120 : 160, signal)
      addMessage('audio', pair.prompt)
      setSttLatencyMs(randomSttLatency())

      await sleep(40, signal)
      await sendPromptWithBackend(pair.prompt, pair.response, signal)
      await sleep(60, signal)
    }
  }

  const buildFallbackReply = () =>
    activeMode === 'english'
      ? 'Great point. Focus on one metric and one trade-off in your answer, then close with a concrete example from production.'
      : 'Buen input. Te sugiero responder en 3 pasos: contexto, decision y trade-off. Cierra con resultado medible para que suene senior.'

  const startRealAudioListening = async (signal: AbortSignal) => {
    if (!systemEnabled && !micEnabled) {
      setApiStatusText('Activa Sistema o Mic para iniciar escucha real.')
      return false
    }

    const streams: MediaStream[] = []

    if (systemEnabled) {
      try {
        const systemStream = await navigator.mediaDevices.getDisplayMedia({
          audio: true,
          video: true,
        })

        streams.push(systemStream)
      } catch {
        setApiStatusText('No se pudo capturar audio del sistema. Revisa permisos de pantalla/audio.')
      }
    }

    if (micEnabled) {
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
      } catch {
        setApiStatusText('No se pudo capturar microfono. Revisa permisos del dispositivo.')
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
            const rawTranscript = await transcribeWaveBytes(waveBytes)
            const sttMs = Math.max(1, Math.round(performance.now() - sttStartedAt))
            setSttLatencyMs(sttMs)

            const transcript = normalizeTranscript(rawTranscript)
            if (!transcript) {
              return
            }

            addMessage('audio', transcript)
            await sendPromptWithBackend(transcript, buildFallbackReply(), signal)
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
      `Escuchando audio real (${systemEnabled ? 'SYS' : ''}${systemEnabled && micEnabled ? '+' : ''}${micEnabled ? 'MIC' : ''})`,
    )

    await waitUntilAbort(signal)
    return true
  }

  const startListening = () => {
    if (isListening) {
      stopListening()
      return
    }

    const sequenceMode: SimModeId = activeMode === 'code-review' ? 'interview' : activeMode
    const shouldUseRealAudio = typeof window.ariaDesktop !== 'undefined'

    setMessages([])
    setIsThinking(false)
    setTypingMessageId(null)
    setSessionSeconds(0)
    setIsListening(true)
    setOverlayCollapsed(false)

    const controller = new AbortController()
    abortRef.current = controller

    void (async () => {
      try {
        if (shouldUseRealAudio) {
          const started = await startRealAudioListening(controller.signal)
          if (!started) {
            setIsListening(false)
            return
          }
        } else {
          await runSequence(sequenceMode, controller.signal)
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
          setIsThinking(false)
          setTypingMessageId(null)
        }
      }
    })()
  }

  const clearConversation = () => {
    setMessages([])
    setIsThinking(false)
    setTypingMessageId(null)
  }

  const sendDraftMessage = () => {
    const cleaned = draft.trim()
    if (!cleaned) {
      return
    }

    setDraft('')
    addMessage('audio', cleaned)
    setSttLatencyMs(randomSttLatency())

    if (isListening) {
      return
    }

    void sendPromptWithBackend(cleaned, buildFallbackReply())
  }

  const onInputKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      sendDraftMessage()
    }
  }

  const togglePreset = (value: string) => {
    setSelectedPresets((prev) =>
      prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value],
    )
  }

  const onCopyMessage = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // Fallback silencioso para navegadores sin permiso de clipboard.
    }

    setCopiedFlag(id, true)
    window.setTimeout(() => setCopiedFlag(id, false), 1000)
  }

  const accentLineStyle: CSSProperties =
    overlaySide === 'right'
      ? {
          left: 0,
          background:
            'linear-gradient(180deg, transparent 0%, rgba(0,212,255,0.35) 48%, transparent 100%)',
        }
      : {
          right: 0,
          background:
            'linear-gradient(180deg, transparent 0%, rgba(0,212,255,0.35) 48%, transparent 100%)',
        }

  return (
    <div className="relative h-screen overflow-hidden bg-[var(--bg-0)] text-[var(--text-main)]">
      <div className="pointer-events-none absolute inset-0 cyber-grid-40 opacity-80" />
      <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(640px 420px at 70% 12%, rgba(0,212,255,0.06), transparent 70%)' }} />

      <div className="relative z-30 flex h-12 items-center gap-2 border-b border-[rgba(0,212,255,0.08)] bg-[rgba(4,7,14,0.88)] px-2 backdrop-blur-[18px]">
        <motion.button
          type="button"
          whileTap={{ scale: 0.98 }}
          onClick={() => setView('panel')}
          className="rounded-lg border px-3 py-1.5"
          style={{
            borderColor: view === 'panel' ? 'rgba(0,212,255,0.3)' : 'rgba(255,255,255,0.06)',
            backgroundColor: view === 'panel' ? 'rgba(0,212,255,0.14)' : 'rgba(255,255,255,0.02)',
            fontSize: 11,
            fontWeight: 700,
            color: view === 'panel' ? '#00d4ff' : 'var(--text-muted)',
          }}
        >
          Panel Principal
        </motion.button>

        <motion.button
          type="button"
          whileTap={{ scale: 0.98 }}
          onClick={() => setView('overlay')}
          className="rounded-lg border px-3 py-1.5"
          style={{
            borderColor: view === 'overlay' ? 'rgba(0,212,255,0.3)' : 'rgba(255,255,255,0.06)',
            backgroundColor: view === 'overlay' ? 'rgba(0,212,255,0.14)' : 'rgba(255,255,255,0.02)',
            fontSize: 11,
            fontWeight: 700,
            color: view === 'overlay' ? '#00d4ff' : 'var(--text-muted)',
          }}
        >
          Vista Overlay
        </motion.button>

        <div className="hidden items-center gap-2 md:flex">
          <span className="h-1.5 w-1.5 rounded-full bg-[rgba(0,212,255,0.8)]" />
          <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--text-ghost)' }}>
            AI Assistant Interface Redesign — ARIA v2.1
          </span>
        </div>
      </div>

      <div className="relative h-[calc(100%-48px)]">
      <AnimatePresence mode="wait" initial={false}>
        {view === 'panel' ? (
          <motion.div
            key="panel-view"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.28, ease: ENTRY_EASE }}
            className="relative flex h-full flex-col"
          >
            <header className="relative z-20 flex h-10 items-center justify-between border-b border-[rgba(0,212,255,0.07)] bg-[#060a14] px-3">
              <motion.div
                className="pointer-events-none absolute left-0 right-0 top-0 h-px"
                style={{ background: 'linear-gradient(90deg, transparent, rgba(0,212,255,0.4), transparent)' }}
                animate={{ opacity: [0.3, 0.92, 0.3] }}
                transition={{ duration: 3, repeat: Number.POSITIVE_INFINITY, ease: 'easeInOut' }}
              />

              <div className="flex min-w-0 items-center gap-2.5">
                <motion.div
                  className="relative flex h-7 w-7 items-center justify-center rounded-lg"
                  style={{ background: 'linear-gradient(140deg, #00d4ff, #0044cc)', boxShadow: '0 0 22px rgba(0,212,255,0.28)' }}
                  animate={{ boxShadow: ['0 0 12px rgba(0,212,255,0.18)', '0 0 28px rgba(0,212,255,0.36)', '0 0 12px rgba(0,212,255,0.18)'] }}
                  transition={{ duration: 2.4, repeat: Number.POSITIVE_INFINITY, ease: 'easeInOut' }}
                >
                  <Zap size={14} color="#f8fcff" />
                </motion.div>

                <div className="flex min-w-0 flex-col leading-none">
                  <div className="flex items-center gap-1.5">
                    <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.18em' }}>ARIA</span>
                    <span className="rounded-md border border-[rgba(0,212,255,0.2)] bg-[rgba(0,212,255,0.1)] px-1.5 py-0.5" style={{ fontSize: 9, fontWeight: 500 }}>v2.1</span>
                  </div>
                  <span style={{ fontSize: 9, fontWeight: 500, letterSpacing: '0.18em', color: 'var(--text-ghost)' }}>AI ASSISTANT</span>
                </div>

                <div className="h-5 w-px bg-[rgba(255,255,255,0.06)]" />
                <div className="mono rounded-md border border-[rgba(0,212,255,0.12)] bg-[rgba(255,255,255,0.02)] px-2 py-1" style={{ fontSize: 9, fontWeight: 500, color: 'var(--text-secondary)' }}>
                  0x{shownSessionId}
                </div>
              </div>

              <div className="hidden items-center gap-2 md:flex">
                {MODE_METRICS.map((metric) => {
                  const MetricIcon = metric.icon
                  return (
                    <div
                      key={metric.id}
                      className="flex items-center gap-1.5 rounded-md border px-2 py-1"
                      style={{
                        backgroundColor: `${metric.color}14`,
                        borderColor: `${metric.color}35`,
                      }}
                    >
                      <MetricIcon size={10} color={metric.color} />
                      <span style={{ fontSize: 9, fontWeight: 500, color: 'var(--text-ghost)' }}>{metric.label}</span>
                      <span className="mono" style={{ fontSize: 9, fontWeight: 600, color: metric.color }}>{metricValues[metric.id as keyof typeof metricValues]}</span>
                    </div>
                  )
                })}
              </div>

              <div className="flex items-center gap-2.5">
                <div className="flex items-center gap-1.5 rounded-md border px-2 py-1" style={{ borderColor: apiBadge.border, backgroundColor: apiBadge.bg }}>
                  <motion.span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: apiBadge.dot }}
                    animate={{ opacity: [0.4, 1, 0.4], scale: [0.86, 1.2, 0.86] }}
                    transition={{ duration: 2.2, repeat: Number.POSITIVE_INFINITY, ease: 'easeInOut' }}
                  />
                  <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: '0.15em', color: apiBadge.text }}>{apiBadge.label}</span>
                </div>

                <div className="flex items-center gap-1">
                  {[
                    { color: '#fb923c', hover: 1.05 },
                    { color: '#10b981', hover: 1.05 },
                    { color: '#ef4444', hover: 1.05 },
                  ].map((dot, index) => (
                    <motion.button
                      key={`window-dot-${index}`}
                      type="button"
                      whileHover={{ scale: dot.hover }}
                      whileTap={{ scale: 0.92 }}
                      className="h-3 w-3 rounded-full border border-black/20"
                      style={{ backgroundColor: dot.color }}
                      aria-label="window-dot"
                    />
                  ))}
                </div>
              </div>
            </header>

            <div className="relative z-10 flex min-h-0 flex-1">
              <aside className="flex w-[208px] flex-col border-r border-[rgba(0,212,255,0.06)] bg-[#060a14] p-3">
                <section className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <RadioTower size={12} color="var(--text-secondary)" />
                    <span className="ghost-label" style={{ fontSize: 9, fontWeight: 600 }}>Modos activos</span>
                  </div>

                  <LayoutGroup>
                    <div className="space-y-1.5">
                      {MODES.map((mode) => {
                        const ModeIcon = mode.icon
                        const isActive = mode.id === activeMode
                        return (
                          <motion.button
                            key={mode.id}
                            type="button"
                            onClick={() => {
                              if (!mode.disabled) {
                                setActiveMode(mode.id)
                              }
                            }}
                            whileHover={mode.disabled ? undefined : { x: 2 }}
                            whileTap={mode.disabled ? undefined : { scale: 0.985 }}
                            disabled={mode.disabled}
                            className="relative flex w-full items-center gap-2 rounded-xl border px-2 py-2 text-left"
                            style={{
                              opacity: mode.disabled ? 0.4 : 1,
                              cursor: mode.disabled ? 'not-allowed' : 'pointer',
                              borderColor: isActive ? `${mode.color}46` : 'rgba(255,255,255,0.04)',
                              background: isActive
                                ? `radial-gradient(70% 130% at 0% 50%, ${mode.color}1a 0%, rgba(255,255,255,0.02) 75%)`
                                : 'rgba(255,255,255,0.02)',
                            }}
                          >
                            {isActive && !mode.disabled ? (
                              <motion.div
                                layoutId="modeGlow"
                                className="absolute inset-0 rounded-xl"
                                style={{ boxShadow: `0 0 28px ${mode.color}22` }}
                              />
                            ) : null}

                            <div className="relative z-10 flex h-6 w-6 items-center justify-center rounded-lg border" style={{ borderColor: isActive ? `${mode.color}66` : 'rgba(255,255,255,0.08)', backgroundColor: 'rgba(3,8,17,0.86)' }}>
                              <ModeIcon size={13} color={isActive ? mode.color : 'var(--text-muted)'} />
                            </div>

                            <div className="relative z-10 min-w-0 flex-1">
                              <div style={{ fontSize: 10, fontWeight: 600, color: isActive ? mode.color : 'var(--text-secondary)' }}>{mode.name}</div>
                              <div style={{ fontSize: 9, fontWeight: 500, color: 'var(--text-muted)' }}>{mode.description}</div>
                            </div>

                            {mode.badge ? (
                              <span
                                className="relative z-10 rounded-md border px-1.5 py-0.5"
                                style={{
                                  fontSize: 8,
                                  fontWeight: 700,
                                  letterSpacing: '0.12em',
                                  color: isActive ? mode.color : 'var(--text-muted)',
                                  borderColor: isActive ? `${mode.color}44` : 'rgba(255,255,255,0.08)',
                                  backgroundColor: isActive ? `${mode.color}12` : 'rgba(255,255,255,0.02)',
                                }}
                              >
                                {mode.badge}
                              </span>
                            ) : null}
                          </motion.button>
                        )
                      })}
                    </div>
                  </LayoutGroup>

                  <motion.button
                    type="button"
                    whileHover={{ x: 2 }}
                    whileTap={{ scale: 0.98 }}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[rgba(0,212,255,0.18)] bg-[rgba(255,255,255,0.01)] py-2"
                  >
                    <Plus size={12} color="var(--text-ghost)" />
                    <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-ghost)' }}>Nuevo modo</span>
                  </motion.button>
                </section>

                <section className="mt-4 space-y-2">
                  <div className="flex items-center gap-2">
                    <Sparkles size={12} color="var(--text-secondary)" />
                    <span className="ghost-label" style={{ fontSize: 9, fontWeight: 600 }}>Preset respuesta</span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {PRESETS.map((preset) => {
                      const selected = selectedPresets.includes(preset)
                      return (
                        <motion.button
                          key={preset}
                          type="button"
                          whileTap={{ scale: 0.97 }}
                          onClick={() => togglePreset(preset)}
                          className="rounded-md border px-2 py-1"
                          style={{
                            fontSize: 9,
                            fontWeight: 600,
                            color: selected ? '#00d4ff' : 'var(--text-ghost)',
                            borderColor: selected ? 'rgba(0,212,255,0.22)' : 'rgba(255,255,255,0.06)',
                            backgroundColor: selected ? 'rgba(0,212,255,0.1)' : 'rgba(255,255,255,0.02)',
                          }}
                        >
                          {preset}
                        </motion.button>
                      )
                    })}
                  </div>
                </section>

                <section className="mt-4">
                  <motion.button
                    type="button"
                    whileHover={{ x: 2 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => setView('overlay')}
                    className="flex w-full items-center justify-between rounded-xl border px-3 py-2"
                    style={{
                      background:
                        'linear-gradient(140deg, rgba(0,212,255,0.06), rgba(0,102,255,0.04))',
                      borderColor: 'rgba(0,212,255,0.12)',
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <Eye size={13} color="#00d4ff" />
                      <span style={{ fontSize: 10, fontWeight: 600, color: '#c2ddf0' }}>Vista Overlay</span>
                    </div>
                    <ChevronRight size={13} color="var(--text-secondary)" />
                  </motion.button>
                </section>

                <section className="mt-4 space-y-2">
                  <span className="ghost-label" style={{ fontSize: 9, fontWeight: 600 }}>Exportar sesion</span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {['JSON', 'CSV', 'TXT'].map((format) => (
                      <motion.button
                        key={format}
                        type="button"
                        whileTap={{ scale: 0.97 }}
                        className="rounded-lg border border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.02)] py-1"
                        style={{ fontSize: 9, fontWeight: 600, color: 'var(--text-ghost)' }}
                      >
                        {format}
                      </motion.button>
                    ))}
                  </div>
                </section>

                <div className="mt-auto border-t border-[rgba(0,212,255,0.08)] pt-3">
                  <motion.button
                    type="button"
                    whileHover={{ x: 2 }}
                    whileTap={{ scale: 0.98 }}
                    className="flex w-full items-center gap-2 rounded-xl border border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.02)] px-3 py-2"
                  >
                    <Settings size={13} color="var(--text-secondary)" />
                    <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-secondary)' }}>Configuracion</span>
                  </motion.button>
                </div>
              </aside>

              <main className="flex min-w-0 flex-1 flex-col">
                <section className="relative border-b border-[rgba(0,212,255,0.08)] px-4 py-3">
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background: `radial-gradient(65% 140% at 40% 0%, ${activeModeInfo.color}14 0%, transparent 65%)`,
                    }}
                  />

                  <div className="relative flex items-center gap-3">
                    <div
                      className="relative flex items-center gap-2 rounded-lg border px-2.5 py-1.5"
                      style={{
                        borderColor: `${activeModeInfo.color}66`,
                        backgroundColor: `${activeModeInfo.color}14`,
                      }}
                    >
                      <HudCorners color={`${activeModeInfo.color}AA`} />
                      <activeModeInfo.icon size={12} color={activeModeInfo.color} />
                      <span style={{ fontSize: 10, fontWeight: 700, color: activeModeInfo.color }}>{activeModeInfo.name}</span>
                      <span className="mono rounded border border-[rgba(255,255,255,0.09)] px-1.5 py-0.5" style={{ fontSize: 8, fontWeight: 600, color: 'var(--text-secondary)' }}>
                        {activeModeInfo.language}
                      </span>
                    </div>

                    <SourceToggle
                      label="Sistema"
                      active={systemEnabled}
                      onClick={() => setSystemEnabled((prev) => !prev)}
                      color="#00d4ff"
                      icon={<Monitor size={12} color={systemEnabled ? '#00d4ff' : 'var(--text-muted)'} />}
                    />

                    <SourceToggle
                      label="Mic"
                      active={micEnabled}
                      onClick={() => setMicEnabled((prev) => !prev)}
                      color="#a78bfa"
                      icon={
                        micEnabled ? (
                          <Mic size={12} color="#a78bfa" />
                        ) : (
                          <MicOff size={12} color="var(--text-muted)" />
                        )
                      }
                    />

                    <div className="flex min-w-0 flex-1 items-end gap-[3px] px-3">
                      {Array.from({ length: 40 }).map((_, index) => {
                        const peak = 6 + ((index * 11) % 20)
                        return (
                          <motion.span
                            key={`wave-${index}`}
                            className="inline-block w-[2px] rounded-full"
                            style={{ backgroundColor: isListening ? '#00d4ff' : '#0d2035' }}
                            animate={
                              isListening
                                ? {
                                    height: [3, peak, 3],
                                    opacity: [0.48, 1, 0.48],
                                  }
                                : {
                                    height: 2,
                                    opacity: 0.2,
                                  }
                            }
                            transition={
                              isListening
                                ? {
                                    duration: 1.08,
                                    delay: index * 0.03,
                                    repeat: Number.POSITIVE_INFINITY,
                                    ease: 'easeInOut',
                                  }
                                : {
                                    duration: 0.2,
                                  }
                            }
                          />
                        )
                      })}
                    </div>

                    <AnimatePresence>
                      {isListening ? (
                        <motion.div
                          key="timer-pill"
                          initial={{ opacity: 0, scale: 0.8 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.82 }}
                          transition={{ duration: 0.2, ease: ENTRY_EASE }}
                          className="mono flex items-center gap-1.5 rounded-lg border border-[rgba(239,68,68,0.4)] bg-[rgba(239,68,68,0.08)] px-2 py-1"
                        >
                          <motion.span
                            className="h-1.5 w-1.5 rounded-full bg-[#ef4444]"
                            animate={{ opacity: [0.5, 1, 0.5], scale: [0.84, 1.2, 0.84] }}
                            transition={{ duration: 1.2, repeat: Number.POSITIVE_INFINITY }}
                          />
                          <span style={{ fontSize: 10, fontWeight: 600, color: '#fda4af' }}>{formatDuration(sessionSeconds)}</span>
                        </motion.div>
                      ) : null}
                    </AnimatePresence>

                    <div className="flex items-center gap-2">
                      <motion.button
                        type="button"
                        onClick={startListening}
                        whileTap={{ scale: 0.97 }}
                        className="relative overflow-hidden rounded-lg border px-3 py-1.5"
                        style={{
                          borderColor: isListening ? 'rgba(239,68,68,0.42)' : 'rgba(0,212,255,0.52)',
                          background: isListening
                            ? 'linear-gradient(145deg, rgba(239,68,68,0.18), rgba(120,16,16,0.16))'
                            : 'linear-gradient(145deg, rgba(0,212,255,0.22), rgba(0,68,204,0.3))',
                        }}
                      >
                        {!isListening ? (
                          <motion.span
                            className="pointer-events-none absolute inset-0"
                            animate={{ opacity: [0, 0.15, 0] }}
                            transition={{ duration: 2, repeat: Number.POSITIVE_INFINITY, ease: 'easeInOut' }}
                            style={{ background: 'linear-gradient(120deg, transparent, rgba(0,212,255,0.45), transparent)' }}
                          />
                        ) : null}
                        <span className="relative z-10 flex items-center gap-1.5">
                          {isListening ? <Square size={12} color="#fecaca" /> : <Play size={12} color="#dbeafe" />}
                          <span style={{ fontSize: 10, fontWeight: 700, color: isListening ? '#fecaca' : '#e2ebff' }}>
                            {isListening ? 'Detener' : 'Iniciar escucha'}
                          </span>
                        </span>
                      </motion.button>

                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.96 }}
                        onClick={clearConversation}
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.02)]"
                      >
                        <Trash2 size={13} color="var(--text-secondary)" />
                      </motion.button>

                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.96 }}
                        onClick={() => {
                          stopListening()
                          clearConversation()
                          void initializeBackend()
                        }}
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.02)]"
                      >
                        <RefreshCw size={13} color="var(--text-secondary)" />
                      </motion.button>
                    </div>
                  </div>
                </section>

                <section className="relative min-h-0 flex-1 overflow-hidden">
                  <div className="absolute inset-0 cyber-grid-32 opacity-80" />
                  <div className="relative flex h-full flex-col p-4">
                    <div className="scrollbar-cyber flex-1 space-y-3 overflow-y-auto pr-1">
                      <AnimatePresence mode="popLayout">
                        {messages.length === 0 ? (
                          <motion.div
                            key="empty-main"
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -10 }}
                            transition={{ duration: 0.26, ease: ENTRY_EASE }}
                            className="flex h-full flex-col items-center justify-center"
                          >
                            <motion.div
                              className="mb-3 flex h-16 w-16 items-center justify-center rounded-2xl border border-[rgba(0,212,255,0.22)]"
                              style={{ background: 'linear-gradient(145deg, rgba(0,212,255,0.16), rgba(0,68,204,0.12))' }}
                              animate={{
                                boxShadow: [
                                  '0 0 14px rgba(0,212,255,0.16)',
                                  '0 0 30px rgba(0,212,255,0.28)',
                                  '0 0 14px rgba(0,212,255,0.16)',
                                ],
                              }}
                              transition={{ duration: 2.5, repeat: Number.POSITIVE_INFINITY, ease: 'easeInOut' }}
                            >
                              <Zap size={24} color="#8be9ff" />
                            </motion.div>
                            <p style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-ghost)' }}>
                              Inicia la escucha para comenzar
                            </p>
                          </motion.div>
                        ) : (
                          <motion.div key="messages-main" className="space-y-3">
                            {messages.map((message) => (
                              <ChatBubble
                                key={message.id}
                                entry={message}
                                compact={false}
                                isTyping={typingMessageId === message.id}
                                onCopy={onCopyMessage}
                              />
                            ))}

                            <AnimatePresence>
                              {isThinking ? <ThinkingIndicator key="thinking-main" compact={false} /> : null}
                            </AnimatePresence>
                          </motion.div>
                        )}
                      </AnimatePresence>
                      <div ref={chatEndRef} />
                    </div>
                  </div>
                </section>

                <section className="border-t border-[rgba(0,212,255,0.08)] p-3">
                  <div className="rounded-xl border border-[rgba(0,212,255,0.08)] bg-[rgba(255,255,255,0.02)] p-3">
                    <div className="flex items-end gap-2">
                      <textarea
                        rows={2}
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={onInputKeyDown}
                        placeholder="Escribe una pregunta para ARIA..."
                        className="scrollbar-cyber min-h-[54px] flex-1 resize-none rounded-lg border border-[rgba(255,255,255,0.08)] bg-[rgba(0,0,0,0.22)] px-3 py-2 text-[var(--text-main)] outline-none"
                        style={{
                          fontSize: 12,
                          fontWeight: 500,
                          lineHeight: 1.45,
                        }}
                      />

                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.97 }}
                        onClick={sendDraftMessage}
                        disabled={!draft.trim()}
                        className="flex items-center gap-1.5 rounded-lg border px-3 py-2 disabled:opacity-45"
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          color: draft.trim() ? '#e2ebff' : 'var(--text-ghost)',
                          borderColor: draft.trim() ? 'rgba(0,212,255,0.46)' : 'rgba(255,255,255,0.08)',
                          background: draft.trim()
                            ? 'linear-gradient(145deg, rgba(0,212,255,0.22), rgba(0,68,204,0.26))'
                            : 'rgba(255,255,255,0.02)',
                        }}
                      >
                        <SendHorizontal size={13} color={draft.trim() ? '#e2ebff' : 'var(--text-muted)'} />
                        Enviar
                      </motion.button>
                    </div>

                    <div className="mt-2" style={{ fontSize: 8, fontWeight: 500, color: 'var(--text-ghost)' }}>
                      {apiStatusText}
                    </div>
                    <div className="mt-1" style={{ fontSize: 8, fontWeight: 500, color: 'var(--text-ghost)' }}>
                      Enter enviar · Shift+Enter nueva linea · Ctrl+Shift+O overlay{conversationId ? ` · conv ${conversationId.slice(0, 8)}` : ''}{settingsPath ? ' · appsettings cargado' : ''}
                    </div>
                  </div>
                </section>
              </main>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="overlay-view"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            transition={{ duration: 0.26, ease: ENTRY_EASE }}
            className="relative h-full overflow-hidden"
          >
            <div className="desktop-backdrop absolute inset-0" />
            <div className="pointer-events-none absolute inset-0 cyber-grid-40 opacity-95" />

            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              onClick={() => setView('panel')}
              className="absolute left-3 top-3 z-30 flex items-center gap-1.5 rounded-md border border-[rgba(0,212,255,0.18)] bg-[rgba(6,9,18,0.75)] px-2 py-1"
            >
              <ChevronLeft size={11} color="#7adcf4" />
              <span style={{ fontSize: 10, fontWeight: 600, color: '#7adcf4' }}>Panel</span>
            </motion.button>

            <motion.div
              className="absolute left-1/2 top-3 z-30 flex -translate-x-1/2 overflow-hidden rounded-xl border border-[rgba(0,212,255,0.12)] bg-[rgba(6,9,18,0.82)] backdrop-blur-[16px]"
              style={{ boxShadow: '0 4px 24px rgba(0,0,0,0.5)' }}
            >
              <ToolbarSection>
                <div className="flex items-center gap-2 px-3 py-2">
                  <div
                    className="flex h-4 w-4 items-center justify-center rounded-md"
                    style={{ background: 'linear-gradient(140deg, #00d4ff, #0044cc)' }}
                  >
                    <Zap size={10} color="#fff" />
                  </div>
                  <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.16em' }}>ARIA</span>
                  {isListening ? (
                    <motion.span
                      className="h-1.5 w-1.5 rounded-full bg-[#10b981]"
                      animate={{ opacity: [0.4, 1, 0.4], scale: [0.9, 1.2, 0.9] }}
                      transition={{ duration: 2, repeat: Number.POSITIVE_INFINITY }}
                    />
                  ) : null}
                </div>
              </ToolbarSection>

              <ToolbarSection>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  onClick={startListening}
                  className="flex items-center gap-1.5 px-3 py-2"
                  style={{ backgroundColor: isListening ? 'rgba(239,68,68,0.16)' : 'transparent' }}
                >
                  {isListening ? <Square size={11} color="#fca5a5" /> : <Play size={11} color="#9ecdf1" />}
                  <span style={{ fontSize: 10, fontWeight: 600, color: isListening ? '#fca5a5' : 'var(--text-secondary)' }}>
                    {isListening ? 'Detener' : 'Escuchar'}
                  </span>
                </motion.button>
              </ToolbarSection>

              <ToolbarSection>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  onClick={() => setSystemEnabled((prev) => !prev)}
                  className="flex items-center gap-1.5 px-3 py-2"
                >
                  <Monitor size={11} color={systemEnabled ? '#00d4ff' : 'var(--text-muted)'} />
                  <span style={{ fontSize: 10, fontWeight: 600, color: systemEnabled ? '#00d4ff' : 'var(--text-muted)' }}>Sistema</span>
                </motion.button>
              </ToolbarSection>

              <ToolbarSection>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  onClick={() => setMicEnabled((prev) => !prev)}
                  className="flex items-center gap-1.5 px-3 py-2"
                >
                  {micEnabled ? <Mic size={11} color="#a78bfa" /> : <MicOff size={11} color="var(--text-muted)" />}
                  <span style={{ fontSize: 10, fontWeight: 600, color: micEnabled ? '#a78bfa' : 'var(--text-muted)' }}>Mic</span>
                </motion.button>
              </ToolbarSection>

              <ToolbarSection>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  onClick={() => setOverlaySide((prev) => (prev === 'right' ? 'left' : 'right'))}
                  className="flex items-center gap-1.5 px-3 py-2"
                >
                  {overlaySide === 'right' ? <ChevronLeft size={11} color="#9ecdf1" /> : <ChevronRight size={11} color="#9ecdf1" />}
                  <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-secondary)' }}>{overlaySide === 'right' ? '← Izq' : 'Der →'}</span>
                </motion.button>
              </ToolbarSection>

              <ToolbarSection>
                <div className="flex items-center gap-1.5 px-3 py-2">
                  <span className="mono" style={{ fontSize: 9, fontWeight: 600, color: 'var(--text-ghost)' }}>W {overlayWidth}</span>
                  <input
                    type="range"
                    min={220}
                    max={480}
                    value={overlayWidth}
                    onChange={(event) => setOverlayWidth(Number(event.target.value))}
                    style={{ accentColor: '#00d4ff' }}
                  />
                </div>
              </ToolbarSection>

              <ToolbarSection>
                <div className="flex items-center gap-1.5 px-3 py-2">
                  <span className="mono" style={{ fontSize: 9, fontWeight: 600, color: 'var(--text-ghost)' }}>a {overlayOpacity}%</span>
                  <input
                    type="range"
                    min={30}
                    max={100}
                    value={overlayOpacity}
                    onChange={(event) => setOverlayOpacity(Number(event.target.value))}
                    style={{ accentColor: '#a78bfa' }}
                  />
                </div>
              </ToolbarSection>

              <ToolbarSection>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  onClick={() => setOverlayCollapsed((prev) => !prev)}
                  className="px-3 py-2"
                >
                  {overlayCollapsed ? <Maximize2 size={12} color="var(--text-secondary)" /> : <Minimize2 size={12} color="var(--text-secondary)" />}
                </motion.button>
              </ToolbarSection>
            </motion.div>

            <AnimatePresence>
              {!overlayCollapsed ? (
                <motion.aside
                  key="overlay-chat-panel"
                  initial={{ opacity: 0, x: overlaySide === 'right' ? 30 : -30 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: overlaySide === 'right' ? 30 : -30 }}
                  transition={{ duration: 0.25, ease: ENTRY_EASE }}
                  className="absolute bottom-0 top-0 z-20 flex flex-col"
                  style={{
                    width: overlayWidth,
                    backgroundColor: `rgba(6,9,20,${(overlayOpacity / 100) * 0.78})`,
                    backdropFilter: 'blur(18px)',
                    right: overlaySide === 'right' ? 0 : 'auto',
                    left: overlaySide === 'left' ? 0 : 'auto',
                  }}
                >
                  <div className="pointer-events-none absolute bottom-0 top-0 w-px" style={accentLineStyle} />

                  <div className="flex items-center justify-between border-b border-[rgba(0,212,255,0.07)] px-2.5 py-2">
                    <div className="flex items-center gap-2">
                      <motion.span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: isListening ? '#10b981' : '#718096' }}
                        animate={
                          isListening
                            ? { opacity: [0.4, 1, 0.4], scale: [0.88, 1.2, 0.88] }
                            : { opacity: 0.6, scale: 1 }
                        }
                        transition={{ duration: 1.9, repeat: isListening ? Number.POSITIVE_INFINITY : 0 }}
                      />
                      <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-secondary)' }}>
                        {isListening ? 'Escuchando' : 'En espera'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {systemEnabled ? (
                        <span className="rounded border border-[rgba(0,212,255,0.25)] bg-[rgba(0,212,255,0.1)] px-1.5 py-0.5" style={{ fontSize: 8, fontWeight: 700, color: '#00d4ff' }}>
                          SYS
                        </span>
                      ) : null}
                      {micEnabled ? (
                        <span className="rounded border border-[rgba(167,139,250,0.28)] bg-[rgba(167,139,250,0.12)] px-1.5 py-0.5" style={{ fontSize: 8, fontWeight: 700, color: '#a78bfa' }}>
                          MIC
                        </span>
                      ) : null}
                      <motion.button type="button" whileTap={{ scale: 0.94 }} onClick={() => setOverlayCollapsed(true)}>
                        <Minimize2 size={12} color="var(--text-muted)" />
                      </motion.button>
                    </div>
                  </div>

                  <div className="scrollbar-cyber flex-1 space-y-2.5 overflow-y-auto p-2">
                    <AnimatePresence mode="popLayout">
                      {messages.length === 0 ? (
                        <motion.div
                          key="overlay-empty"
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -10 }}
                          transition={{ duration: 0.22, ease: ENTRY_EASE }}
                          className="flex h-full flex-col items-center justify-center"
                        >
                          <motion.div
                            className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl border border-[rgba(0,212,255,0.24)] bg-[rgba(0,212,255,0.08)]"
                            animate={{
                              boxShadow: [
                                '0 0 12px rgba(0,212,255,0.14)',
                                '0 0 25px rgba(0,212,255,0.24)',
                                '0 0 12px rgba(0,212,255,0.14)',
                              ],
                            }}
                            transition={{ duration: 2.4, repeat: Number.POSITIVE_INFINITY, ease: 'easeInOut' }}
                          >
                            <Zap size={18} color="#91eaff" />
                          </motion.div>
                          <p style={{ fontSize: 10, fontWeight: 500, color: 'var(--text-ghost)' }}>
                            Presiona Escuchar para iniciar la simulacion
                          </p>
                        </motion.div>
                      ) : (
                        <motion.div key="overlay-messages" className="space-y-2.5">
                          {messages.map((message) => (
                            <ChatBubble
                              key={message.id}
                              entry={message}
                              compact
                              isTyping={typingMessageId === message.id}
                              onCopy={onCopyMessage}
                            />
                          ))}

                          <AnimatePresence>
                            {isThinking ? <ThinkingIndicator key="thinking-overlay" compact /> : null}
                          </AnimatePresence>
                        </motion.div>
                      )}
                    </AnimatePresence>
                    <div ref={chatEndRef} />
                  </div>

                  <AnimatePresence>
                    {messages.length > 0 ? (
                      <motion.div
                        key="overlay-footer"
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 8 }}
                        transition={{ duration: 0.2, ease: ENTRY_EASE }}
                        className="flex items-center justify-between border-t border-[rgba(255,255,255,0.05)] px-2.5 py-2"
                      >
                        <span style={{ fontSize: 9, fontWeight: 600, color: 'var(--text-ghost)' }}>{messages.length} mensajes</span>
                        <motion.button
                          type="button"
                          whileTap={{ scale: 0.95 }}
                          onClick={clearConversation}
                          className="rounded-md border border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.02)] px-2 py-1"
                          style={{ fontSize: 9, fontWeight: 600, color: 'var(--text-ghost)' }}
                        >
                          Limpiar
                        </motion.button>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                </motion.aside>
              ) : null}
            </AnimatePresence>

            <AnimatePresence>
              {overlayCollapsed ? (
                <motion.button
                  key="overlay-collapsed-pill"
                  type="button"
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 16 }}
                  transition={{ duration: 0.22, ease: ENTRY_EASE }}
                  onClick={() => setOverlayCollapsed(false)}
                  className="absolute bottom-8 z-30 flex items-center gap-2 rounded-full border px-3 py-2"
                  style={{
                    left: overlaySide === 'left' ? 12 : 'auto',
                    right: overlaySide === 'right' ? 12 : 'auto',
                    borderColor: 'rgba(0,212,255,0.22)',
                    background: 'rgba(6,9,20,0.88)',
                    backdropFilter: 'blur(16px)',
                    boxShadow: '0 0 20px rgba(0,212,255,0.1)',
                  }}
                >
                  <motion.div
                    className="flex h-4 w-4 items-center justify-center rounded-md"
                    style={{ background: 'linear-gradient(140deg, #00d4ff, #0044cc)' }}
                    animate={
                      isListening
                        ? {
                            boxShadow: [
                              '0 0 8px rgba(0,212,255,0.2)',
                              '0 0 16px rgba(0,212,255,0.36)',
                              '0 0 8px rgba(0,212,255,0.2)',
                            ],
                          }
                        : {}
                    }
                    transition={{ duration: 2.4, repeat: Number.POSITIVE_INFINITY }}
                  >
                    <Zap size={10} color="#fff" />
                  </motion.div>
                  <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.15em' }}>ARIA</span>
                  {isListening ? <span className="h-1.5 w-1.5 rounded-full bg-[#10b981]" /> : null}
                  <span className="mono rounded-full border border-[rgba(0,212,255,0.25)] px-2 py-0.5" style={{ fontSize: 8, fontWeight: 700, color: '#00d4ff' }}>
                    {messageCountLabel}
                  </span>
                  <Maximize2 size={12} color="var(--text-secondary)" />
                </motion.button>
              ) : null}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
      </div>
    </div>
  )
}

function ToolbarSection({ children }: { children: React.ReactNode }) {
  return <div className="border-r border-[rgba(255,255,255,0.05)] last:border-r-0">{children}</div>
}

function SourceToggle({
  label,
  active,
  onClick,
  color,
  icon,
}: {
  label: string
  active: boolean
  onClick: () => void
  color: string
  icon: React.ReactNode
}) {
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.98 }}
      onClick={onClick}
      className="flex items-center gap-2 rounded-lg border px-2 py-1"
      style={{
        borderColor: active ? `${color}5f` : 'rgba(255,255,255,0.08)',
        backgroundColor: active ? `${color}15` : 'rgba(255,255,255,0.02)',
      }}
    >
      {icon}
      <span style={{ fontSize: 10, fontWeight: 600, color: active ? color : 'var(--text-muted)' }}>{label}</span>
      <span className="relative inline-flex h-2.5 w-5 items-center rounded-full" style={{ backgroundColor: active ? `${color}55` : 'rgba(255,255,255,0.15)' }}>
        <motion.span
          className="absolute h-2 w-2 rounded-full bg-white"
          animate={{ x: active ? 10 : 1 }}
          transition={{ duration: 0.18, ease: ENTRY_EASE }}
        />
      </span>
    </motion.button>
  )
}

function ThinkingIndicator({ compact }: { compact: boolean }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.22, ease: ENTRY_EASE }}
      className="rounded-xl border px-3 py-2"
      style={{
        borderColor: 'rgba(0,212,255,0.1)',
        backgroundColor: 'rgba(0,212,255,0.04)',
      }}
    >
      <div className="flex items-center gap-2">
        <div className="flex h-4 w-4 items-center justify-center rounded-md bg-[rgba(0,212,255,0.08)]">
          <motion.div
            animate={{ rotate: 360 }}
            transition={{ duration: 0.9, repeat: Number.POSITIVE_INFINITY, ease: 'linear' }}
          >
            <LoaderCircle size={11} color="#00d4ff" />
          </motion.div>
        </div>

        <div className="flex items-center gap-1">
          {[0, 1, 2].map((index) => (
            <motion.span
              key={`thinking-dot-${index}`}
              className="h-1 w-1 rounded-full bg-[#00d4ff]"
              animate={{ scale: [0.8, 1.2, 0.8], opacity: [0.5, 1, 0.5] }}
              transition={{ duration: 0.9, delay: index * 0.2, repeat: Number.POSITIVE_INFINITY }}
            />
          ))}
        </div>

        <span style={{ fontSize: compact ? 9 : 10, fontWeight: 600, color: 'var(--text-ghost)' }}>ARIA procesando...</span>
      </div>
    </motion.div>
  )
}

function ChatBubble({
  entry,
  compact,
  isTyping,
  onCopy,
}: {
  entry: MessageEntry
  compact: boolean
  isTyping: boolean
  onCopy: (id: string, text: string) => void
}) {
  const [hovered, setHovered] = useState(false)

  const isAudio = entry.role === 'audio'
  const accent = isAudio ? '#a78bfa' : '#00d4ff'
  const label = isAudio ? 'AUDIO' : 'ARIA'

  const bubbleBackground = compact
    ? isAudio
      ? 'rgba(167,139,250,0.04)'
      : 'rgba(0,212,255,0.05)'
    : 'rgba(255,255,255,0.03)'

  const bubbleBorder = compact
    ? isAudio
      ? 'rgba(167,139,250,0.1)'
      : 'rgba(0,212,255,0.13)'
    : 'rgba(0,212,255,0.12)'

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 10, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -8, scale: 0.98 }}
      transition={{ duration: 0.28, ease: ENTRY_EASE }}
      onHoverStart={() => setHovered(true)}
      onHoverEnd={() => setHovered(false)}
      className="relative"
    >
      <div className="mb-1 flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded border" style={{ borderColor: `${accent}44`, backgroundColor: `${accent}18` }}>
            {isAudio ? <Volume2 size={9} color={accent} /> : <Zap size={9} color={accent} />}
          </span>
          <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: '0.15em', color: accent }}>{label}</span>
        </div>
        <span className="mono" style={{ fontSize: 8, fontWeight: 500, color: 'var(--text-ghost)' }}>
          {formatClock(entry.timestamp)}
        </span>
      </div>

      <div
        className="relative rounded-xl border px-3.5 py-3"
        style={{
          backgroundColor: bubbleBackground,
          borderColor: bubbleBorder,
        }}
      >
        <div className="absolute bottom-0 left-0 top-0 w-px" style={{ backgroundColor: accent }} />

        <p
          className="whitespace-pre-wrap pr-6"
          style={{
            fontSize: compact ? 11 : 12,
            fontWeight: 500,
            lineHeight: 1.55,
            color: isAudio ? '#b8aad8' : '#c2ddf0',
          }}
        >
          {parseRichText(entry.text).map((segment, index) => {
            if (segment.type === 'bold') {
              return (
                <strong key={`${entry.id}-bold-${index}`} style={{ color: '#00d4ff', fontWeight: 700 }}>
                  {segment.value}
                </strong>
              )
            }

            if (segment.type === 'code') {
              return (
                <code
                  key={`${entry.id}-code-${index}`}
                  className="mono rounded border border-[rgba(0,212,255,0.18)] bg-[rgba(0,212,255,0.08)] px-1 py-0.5"
                  style={{ fontSize: compact ? 10 : 11, fontWeight: 500, color: '#9befff' }}
                >
                  {segment.value}
                </code>
              )
            }

            return <span key={`${entry.id}-text-${index}`}>{segment.value}</span>
          })}

          {isTyping ? (
            <motion.span
              className="ml-1 inline-block h-3 w-[2px] align-middle"
              style={{ backgroundColor: '#00d4ff' }}
              animate={{ opacity: [1, 0] }}
              transition={{ duration: 0.6, repeat: Number.POSITIVE_INFINITY, ease: 'linear' }}
            />
          ) : null}
        </p>

        <AnimatePresence>
          {hovered ? (
            <motion.button
              type="button"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => onCopy(entry.id, entry.text)}
              className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-md border border-[rgba(0,212,255,0.16)] bg-black/40"
            >
              {entry.copied ? <Check size={11} color="#10b981" /> : <Copy size={10} color="var(--text-secondary)" />}
            </motion.button>
          ) : null}
        </AnimatePresence>
      </div>
    </motion.article>
  )
}

export default App
