/* Vista del HUD: exporta el componente + constantes/glyphs compartidos con la
   consola (convención del proyecto). Fast-refresh de HMR no aplica aquí. */
/* eslint-disable react-refresh/only-export-components */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTheme } from '../ThemeContext'
import { Readout, useLiveTelemetry } from './ConsoleAmbientField'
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
import { sendWithOpenAiProviderStreaming } from '../../lib/chatProvider'
import { consolidateTurn } from '../../lib/memoryBridge'
import { SentenceTTSScheduler } from '../../lib/sentenceTTS'
import { ConsentDialog } from './ConsentDialog'
import { HudSendStopButton } from './TransparentHudView'
import CognitiveCore from './CognitiveCore'
import TransparentHudView from './TransparentHudView'
import { KivaMark } from './KivaMark'
import ListenControl from './ListenControl'
import { faultColor, type Fault } from './SystemAlert'
import { LENS_META, listenLabel, STATE_UI } from '../lensMeta'
import { useProactiveLog, configureProactiveTenant } from '../../lib/proactive'
import { conversationVisibleToOperator } from '../../lib/modeConversations'
import { configureChatHistoryOperator } from '../../lib/chatProvider'
import { toast } from '../../lib/toast'

interface OverlayPanelProps {
  onBackToPanel: () => void
  transparentDesktop?: boolean
  overlayScalePct: number
  onOverlayZoomOut: () => void
  onOverlayZoomIn: () => void
  onOverlayZoomReset: () => void
}

type OverlayRole = 'audio' | 'ai'


interface StoredOverlayPreferences {
  sysAudio: boolean
  micOn: boolean
  opacity: number
}

const OVERLAY_PREFERENCES_KEY = 'aria-overlay-preferences-v1'
const FOCUS_STORAGE_KEY = 'aria-main-focus-lens-v1'

const readOverlayPreferences = (): Partial<StoredOverlayPreferences> => {
  if (typeof window === 'undefined') return {}
  try {
    const value = JSON.parse(window.localStorage.getItem(OVERLAY_PREFERENCES_KEY) || '{}')
    return value && typeof value === 'object' ? value as Partial<StoredOverlayPreferences> : {}
  } catch {
    return {}
  }
}

// Telemetría REAL del turno: el reloj monótono se lee en los límites del
// turno (inicio y consolidación), nunca durante el render del componente.
const monotonicNowMs = () => performance.now()
const turnElapsedMs = (startedAt: number) => Math.max(1, Math.round(performance.now() - startedAt))
const turnElapsedSeconds = (startedAt: number) => Math.max((performance.now() - startedAt) / 1000, 0.001)

const readOverlayAutoFocus = () => {
  if (typeof window === 'undefined') {
    return true
  }

  try {
    return window.localStorage.getItem(FOCUS_STORAGE_KEY) === null
      || window.localStorage.getItem(FOCUS_STORAGE_KEY) === 'auto'
  } catch {
    return true
  }
}

export interface OverlayMessage {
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


const nowClock = () => {
  return new Date().toLocaleTimeString('en', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}


interface ReferenceOverlayViewProps {
  overlayMode: PromptMode
  isListening: boolean
  audioAmplitude: number
  thinking: boolean
  msgs: OverlayMessage[]
  isAuto: boolean
  sysAudio: boolean
  micOn: boolean
  textInput: string
  onListenToggle: () => void
  onSetSource: (sys: boolean, mic: boolean) => void
  onModeChange: (mode: PromptMode) => void
  onTextInput: (value: string) => void
  onSendText: () => void
  onBackToPanel: () => void
  /** active system fault — drives FAULT/DEGRADED telemetry (default null) */
  fault?: Fault | null
  /** unacted proactive observations — renders the radar badge (default 0) */
  pendingCount?: number
  /** open KIVA's proactive center; falls back to rotating the resting pulse */
  onOpenProactive?: () => void
  /** observaciones proactivas REALES compuestas por el padre (memoria/enlace/última respuesta) */
  proactiveItems?: OverlayProactiveEntry[]
  /** interlocutor REAL del runtime (footer) */
  operatorLabel?: string
  /** meta REAL del motor de memoria (footer: dims · local/remoto) */
  memoryMeta?: { dimensions: number; onnx: boolean } | null
  /** proyecta tarjetas del dock al campo holográfico (datos reales del bridge) */
  onDockAction?: (id: string) => void
  /** fija la observación proactiva actual como tarjeta (mock: Fijar en tu campo) */
  onPinProactive?: (item: { tag: string; text: string; color: string }) => void
  /** latencia REAL del último turno del HUD (telemetría) */
  telemetryLatencyMs?: number | null
  /** throughput REAL medido del último turno (telemetría) */
  telemetryThru?: number | null
    /** rectángulo visual del panel — ancla los rayos de proyección */
  onPanelRectChange?: (rect: { x: number; y: number; width: number; height: number } | null) => void
  /** return the focus to Adaptativo (auto) */
  onSetAuto?: () => void
  /** collect (clear) the turns gathered this listen session */
  onCollectNotes?: () => void
  /** Voz actual del HUD (busy del botón Send/Stop). */
  speaking?: boolean
  /** Paridad con TransparentHudView: stop real + captura adjunta (V3). */
  onStopText?: () => void
  capturePreview?: string | null
  onAttachCapture?: () => void
  onRemoveCapture?: () => void

  showWaitingIndicator?: boolean
  enableAnimations?: boolean
}

export const REFERENCE_OVERLAY_MODE_LABELS: Record<string, string> = {
  interview: 'Entrevista',
  english: 'Inglés',
  meeting: 'Reunión',
  code: 'Código',
  debug: 'Debug',
  writing: 'Escritura',
  general: 'Libre',
}

/** Context window per lens (seconds) — the footer `ctx` readout. */
export const REFERENCE_OVERLAY_MODE_TTL: Record<string, string> = {
  interview: '30 d',
  english: '14 d',
  meeting: '14 d',
  code: '4 d',
  debug: '4 d',
  writing: '30 d',
  general: '2 d',
}

/** Resting presence — KIVA speaks first while the panel waits (rotates 5.2s). */
/* Observación proactiva en reposo del HUD. Sin historias inventadas: el padre
   compone las entradas desde estado REAL (memoria del bridge, enlace activo,
   última respuesta); esta es solo la pieza de reposo cuando no hay nada. */
export type OverlayProactiveEntry = { tag: string; color: string; text: string }
export const PROACTIVE_RESTING: OverlayProactiveEntry = {
  tag: 'EN REPOSO',
  color: '#adadb6',
  text: 'A la espera de directivas — todo se conduce desde el composer.',
}

export const REFERENCE_ICON_PROPS = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
}

/* ── Campo holográfico (mock HudOverlay) ────────────────────────────────
   Todo lo que KIVA surface — memorias, perfil, tareas, bitácora, grafo,
   respuestas — se proyecta como tarjeta arrastrable sobre la pantalla real.
   No una lista que se scrollea: un espacio que se habita con el copiloto. */
export type OverlayFieldCard = {
  id: number
  x: number
  y: number
  fresh: boolean
  tag: string
  color: string
  text: string
  use?: string
}

export const FIELD_CARD_W = 252

/** Aterrizaje: columnas alternas izquierda/derecha, distribuido por filas.
    Las tarjetas se portalan a document.body (fuera del wrapper de zoom), así
    que las coordenadas son píxeles reales de ventana. */
export const spawnFieldPos = (idx: number): { x: number; y: number } => {
  const width = typeof window !== 'undefined' ? window.innerWidth : 1440
  const height = typeof window !== 'undefined' ? window.innerHeight : 900
  const col = idx % 2
  const row = Math.floor(idx / 2)
  const x = col === 0 ? 28 : Math.max(28, width - FIELD_CARD_W - 28)
  const y = Math.min(112 + row * 148 + (Math.random() * 14 - 7), Math.max(120, height - 170))
  return { x, y }
}

/** Botón de chrome del HUD (nivel de módulo: no se recrea por render). */
function ChromeBtn({ onClick, active, title, children }: { onClick: () => void; active?: boolean; title: string; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={active}
      className="flex size-6 items-center justify-center rounded-md text-ink-600 opacity-45 transition-all duration-200 hover:bg-white/[0.06] hover:text-ink-100 hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-sky-core/60 focus-visible:outline-none active:scale-90"
      style={active ? { color: 'var(--color-sky-core)', backgroundColor: 'rgba(56,189,248,0.12)', opacity: 1 } : undefined}
    >
      {children}
    </button>
  )
}

export function ReferenceModeGlyph({ id, size = 12 }: { id: PromptMode; size?: number }) {
  const props = { width: size, height: size, viewBox: '0 0 24 24', ...REFERENCE_ICON_PROPS }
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

export function ReferenceChevron({ open = false }: { open?: boolean }) {
  return <svg width="10" height="10" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS} style={{ transform: open ? 'rotate(180deg)' : undefined, transition: 'transform 200ms' }}><path d="M6 9l6 6 6-6" /></svg>
}

export function ReferenceDockIcon({ id }: { id: string }) {
  switch (id) {
    case 'memory': return <svg width="16" height="16" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><path d="M12 3a4 4 0 0 0-4 4 3 3 0 0 0-2 5 3 3 0 0 0 2 5 4 4 0 0 0 8 0 3 3 0 0 0 2-5 3 3 0 0 0-2-5 4 4 0 0 0-4-4Z" /><path d="M12 7v10" /></svg>
    case 'profile': return <svg width="16" height="16" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><circle cx="12" cy="8" r="3.5" /><path d="M5 20c0-3.5 3-6 7-6s7 2.5 7 6" /></svg>
    case 'tasks': return <svg width="16" height="16" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><path d="M4 6h16M4 12h16M4 18h10" /><path d="M18 16l2 2 3-3" /></svg>
    case 'log': return <svg width="16" height="16" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 4v16M8 9h12M8 14h12" /></svg>
    default: return <svg width="16" height="16" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><circle cx="6" cy="6" r="2.2" /><circle cx="18" cy="8" r="2.2" /><circle cx="10" cy="18" r="2.2" /><path d="M7.6 7.4l8.8 0.6M8.4 8.1L9.5 15.9M16.4 9.4L11.2 16.6" /></svg>
  }
}

function ReferenceOverlayView({
  overlayMode,
  isListening,
  audioAmplitude,
  thinking,
  msgs,
  isAuto,
  sysAudio,
  micOn,
  textInput,
  onListenToggle,
  onSetSource,
  onModeChange,
  onTextInput,
  onSendText,
  onBackToPanel,
  fault = null,
  pendingCount = 0,
  onOpenProactive,
  proactiveItems = [],
  telemetryLatencyMs = null,
  telemetryThru = null,
  operatorLabel = 'owner',
  memoryMeta = null,
  onDockAction,
  onPinProactive,
  onPanelRectChange,
  onSetAuto,
  onCollectNotes,
  speaking = false,
  onStopText,
  capturePreview,
  onAttachCapture,
  onRemoveCapture,

  showWaitingIndicator = true,
  enableAnimations = true,
}: ReferenceOverlayViewProps) {
  const { theme } = useTheme()
  const [keyboardOpen, setKeyboardOpen] = useState(false)
  const [pulse, setPulse] = useState(0)
  const [modeOpen, setModeOpen] = useState(false)
  const [anchor, setAnchor] = useState<'right' | 'left'>('right')
  const [panelOpacity, setPanelOpacity] = useState(1)
  const [ghost, setGhost] = useState(false)
  // Escape SALE del modo fantasma (FASE 3.9): sin esto el panel quedaba
  // click-through hasta tocar el botón otra vez.
  useEffect(() => {
    if (!ghost) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setGhost(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [ghost])
  const state = isListening ? 'listening' : thinking ? 'thinking' : 'idle'
  const stateColor = isListening ? theme.success : thinking ? theme.warning : theme.primary
  const stateLabel = STATE_UI[state].label
  const lens = LENS_META[overlayMode]
  // Listening is a *general* capability — the lens only shapes what KIVA does
  // with what it hears: assist/coach whisper live notes, dictate is plain dictation.
  const copiloting = lens.listen !== 'dictate'
  const listenSource = sysAudio && micOn ? 'Sala + voz' : sysAudio ? 'La sala' : micOn ? 'Tu voz' : 'En vivo'
  const resting = !isListening && !thinking && msgs.length === 0

  // Rectángulo visual del panel (getBoundingClientRect ya incluye el zoom del
  // wrapper): ancla los rayos de proyección de las tarjetas frescas.
  useEffect(() => {
    if (!onPanelRectChange) return
    const report = () => {
      const rect = panelRef.current?.getBoundingClientRect()
      onPanelRectChange(rect ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height } : null)
    }
    report()
    const id = window.setInterval(report, 700)
    window.addEventListener('resize', report)
    return () => {
      window.clearInterval(id)
      window.removeEventListener('resize', report)
      onPanelRectChange(null)
    }
  }, [onPanelRectChange])
  const telemetry = useLiveTelemetry(telemetryLatencyMs, telemetryThru, null)
  const linkFault = fault && (fault.kind === 'uplink' || fault.kind === 'memory') ? fault : null

  useEffect(() => {
    if (!resting || proactiveItems.length < 2) return
    const timer = window.setInterval(() => setPulse((value) => (value + 1) % proactiveItems.length), 5200)
    return () => window.clearInterval(timer)
  }, [resting, proactiveItems.length])
  const proactive = proactiveItems.length > 0 ? proactiveItems[pulse % proactiveItems.length] : PROACTIVE_RESTING
  const caption = isListening
    ? textInput || 'te escucho…'
    : thinking
      ? 'consultando el grafo causal…'
      : ''

  // ── Free-floating panel: drag from any non-interactive surface, lock on
  // release. Coordinates live in the container's local space — the overlay
  // renders inside a scale() zoom wrapper, so screen deltas are normalized.
  const WIDTH = 372
  const MARGIN = 20
  const POS_KEY = 'kiva-hud-pos'
  const rootRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const [panelSize, setPanelSize] = useState({ w: 1280, h: 720 })
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const [appeared, setAppeared] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [justDropped, setJustDropped] = useState(false)
  const grab = useRef({ dx: 0, dy: 0 })
  const panelW = Math.min(WIDTH, Math.max(240, panelSize.w - 16))

  // Open where it was last left; otherwise dead center. Always clamp on-screen.
  useEffect(() => {
    const root = rootRef.current
    const bw = root?.clientWidth ?? window.innerWidth
    const bh = root?.clientHeight ?? window.innerHeight
    // inicialización de layout diferida un frame: setState síncrono en el
    // cuerpo del effect dispara renders en cascada (react-hooks/set-state-in-effect)
    const init = requestAnimationFrame(() => {
      setPanelSize({ w: bw, h: bh })
    const w = panelRef.current?.offsetWidth ?? WIDTH
    const h = panelRef.current?.offsetHeight ?? 560
    const clamp = (p: { x: number; y: number }) => ({
      x: Math.min(Math.max(8, p.x), Math.max(8, bw - w - 8)),
      y: Math.min(Math.max(8, p.y), Math.max(8, bh - h - 8)),
    })
    let next = { x: (bw - w) / 2, y: Math.max(MARGIN, (bh - h) / 2) }
    try {
      const raw = window.localStorage.getItem(POS_KEY)
      if (raw) {
        const saved: unknown = JSON.parse(raw)
        if (
          saved && typeof saved === 'object'
          && typeof (saved as { x?: unknown }).x === 'number'
          && typeof (saved as { y?: unknown }).y === 'number'
        ) {
          next = clamp(saved as { x: number; y: number })
        }
      }
    } catch {
      /* ignore malformed */
    }
      setPos(next)
      // Let layout settle a frame, then play the gentle entrance.
      requestAnimationFrame(() => setAppeared(true))
    })
    return () => cancelAnimationFrame(init)
  }, [])

  // Keep the panel on-screen if the container resizes.
  useEffect(() => {
    const onResize = () => {
      const root = rootRef.current
      const bw = root?.clientWidth ?? window.innerWidth
      const bh = root?.clientHeight ?? window.innerHeight
      setPanelSize({ w: bw, h: bh })
      setPos((p) => {
        if (!p) return p
        const w = panelRef.current?.offsetWidth ?? WIDTH
        const h = panelRef.current?.offsetHeight ?? 560
        return {
          x: Math.min(p.x, Math.max(8, bw - w - 8)),
          y: Math.min(p.y, Math.max(8, bh - h - 8)),
        }
      })
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Drag lifecycle — grab offset captured on pointerdown, clamped on move.
  useEffect(() => {
    if (!dragging) return
    const onMove = (e: PointerEvent) => {
      const root = rootRef.current
      const rootRect = root?.getBoundingClientRect()
      if (!root || !rootRect || root.clientWidth <= 0) return
      const s = rootRect.width / root.clientWidth
      const w = panelRef.current?.offsetWidth ?? WIDTH
      const h = panelRef.current?.offsetHeight ?? 560
      const px = (e.clientX - rootRect.left) / s
      const py = (e.clientY - rootRect.top) / s
      setPos({
        x: Math.min(Math.max(8, px - grab.current.dx), Math.max(8, root.clientWidth - w - 8)),
        y: Math.min(Math.max(8, py - grab.current.dy), Math.max(8, root.clientHeight - h - 8)),
      })
    }
    const onUp = () => {
      setDragging(false)
      setJustDropped(true)
      setPos((p) => {
        if (p) {
          try {
            window.localStorage.setItem(POS_KEY, JSON.stringify(p))
          } catch {
            /* storage unavailable */
          }
        }
        return p
      })
      window.setTimeout(() => setJustDropped(false), 520)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [dragging])

  const onPanelPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    // Only non-interactive surfaces initiate a drag; chat, menus & controls opt out.
    if ((e.target as HTMLElement).closest('[data-no-drag]')) return
    const root = rootRef.current
    const rect = panelRef.current?.getBoundingClientRect()
    const rootRect = root?.getBoundingClientRect()
    if (!root || !rect || !rootRect || root.clientWidth <= 0) return
    const s = rootRect.width / root.clientWidth
    grab.current = {
      dx: ((e.clientX - rootRect.left) - (rect.left - rootRect.left)) / s,
      dy: ((e.clientY - rootRect.top) - (rect.top - rootRect.top)) / s,
    }
    setModeOpen(false)
    setDragging(true)
  }

  // Lens menu floats anchored to the chip, flipping upward when there's no room
  // below. Coordinates are relative to the overlay container — never the viewport:
  // the panel lives inside a scale() wrapper, so body-portaled fixed menus would
  // land outside the zoom space.
  const menuRef = useRef<HTMLDivElement | null>(null)
  const chipRef = useRef<HTMLButtonElement | null>(null)
  const [menuPos, setMenuPos] = useState<{ left: number; top?: number; bottom?: number; maxH: number } | null>(null)

  const toggleModeMenu = () => {
    if (modeOpen) {
      setModeOpen(false)
      return
    }
    const chip = chipRef.current
    const root = rootRef.current
    if (chip && root) {
      const cr = chip.getBoundingClientRect()
      const rr = root.getBoundingClientRect()
      const spaceBelow = rr.bottom - cr.bottom - 16
      const spaceAbove = cr.top - rr.top - 16
      const flip = spaceBelow < 260 && spaceAbove > spaceBelow
      setMenuPos({
        left: cr.left + cr.width / 2 - rr.left,
        top: flip ? undefined : cr.bottom - rr.top + 8,
        bottom: flip ? rr.bottom - cr.top + 8 : undefined,
        maxH: Math.max(180, Math.min(360, flip ? spaceAbove : spaceBelow)),
      })
    }
    setModeOpen(true)
  }

  useEffect(() => {
    if (!modeOpen) return
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node
      if (menuRef.current?.contains(t) || chipRef.current?.contains(t)) return
      setModeOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModeOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      window.removeEventListener('keydown', onKey)
    }
  }, [modeOpen])

  const snap = (side: 'right' | 'left') => {
    setAnchor(side)
    const bw = rootRef.current?.clientWidth ?? panelSize.w
    const w = panelRef.current?.offsetWidth ?? Math.min(WIDTH, Math.max(240, bw - 16))
    setPos((p) => {
      const next = { x: side === 'right' ? bw - w - MARGIN : MARGIN, y: p?.y ?? MARGIN }
      try {
        window.localStorage.setItem(POS_KEY, JSON.stringify(next))
      } catch {
        /* storage unavailable */
      }
      return next
    })
  }

  return (
    <div ref={rootRef} className="relative h-full w-full overflow-hidden bg-[var(--color-obsidian)]">
      <div className="pointer-events-none fixed inset-0" style={{ background: 'radial-gradient(80% 55% at 50% 0%, rgba(56,189,248,0.05), transparent 60%)' }} />
      <div
        className="pointer-events-none fixed inset-0"
        style={{
          backgroundImage: 'radial-gradient(currentColor 1px, transparent 1px)',
          backgroundSize: '40px 40px',
          color: 'var(--color-ink-100)',
          opacity: 0.02,
          WebkitMaskImage: 'radial-gradient(75% 65% at 50% 42%, #000, transparent 100%)',
          maskImage: 'radial-gradient(75% 65% at 50% 42%, #000, transparent 100%)',
        }}
      />
      <div className="pointer-events-none fixed inset-3 z-0" style={{ animation: 'reticle-breathe 6s ease-in-out infinite' }}>
        {([['top-0 left-0', 'M0 16 L0 0 L16 0'], ['top-0 right-0', 'M0 0 L16 0 L16 16'], ['bottom-0 left-0', 'M0 0 L0 16 L16 16'], ['bottom-0 right-0', 'M16 0 L16 16 L0 16']] as const).map(([position, path]) => (
          <svg key={position} className={`absolute ${position}`} width="16" height="16" viewBox="0 0 16 16">
            <path d={path} fill="none" stroke={stateColor} strokeWidth={1.25} strokeLinecap="round" opacity={0.4} />
          </svg>
        ))}
      </div>

      <div className="pointer-events-none fixed top-6 left-6 z-0 flex flex-col gap-2">
        <Readout
          label="UPLINK"
          value={linkFault ? (linkFault.severity === 'down' ? 'FAULT' : 'DEGRADED') : 'LOCAL'}
          color={linkFault ? faultColor(linkFault.severity) : stateColor}
        />
        <Readout label="LAT" value={telemetry.lat} color={stateColor} />
        <Readout label="THRU" value={telemetry.thru} color={stateColor} />
      </div>
      <div className="pointer-events-none fixed bottom-6 left-6 z-0 flex flex-col gap-2">
        <Readout
          label="MEM·v6"
          value={fault?.kind === 'memory' ? 'READ-ONLY' : 'HOCMA · DUAL-TENANT'}
          color={fault?.kind === 'memory' ? faultColor(fault.severity) : '#a78bfa'}
        />
        <Readout label="COH" value={telemetry.coh} color="#10b981" />
        <Readout label="CHRONO" value={telemetry.clock} color={stateColor} />
      </div>

      <div
        ref={panelRef}
        onPointerDown={onPanelPointerDown}
        className="group/hud absolute z-10 flex flex-col overflow-hidden rounded-[26px] border bg-surface/75 backdrop-blur-2xl select-none"
        style={{
          width: panelW,
          maxHeight: 'calc(100% - 24px)',
          left: pos?.x ?? -9999,
          top: pos?.y ?? -9999,
          visibility: pos ? 'visible' : 'hidden',
          cursor: dragging ? 'grabbing' : 'grab',
          opacity: !appeared ? 0 : ghost ? 0.5 : panelOpacity,
          borderColor: dragging ? `color-mix(in srgb, ${stateColor} 40%, transparent)` : 'var(--color-hairline)',
          boxShadow: dragging
            ? `0 60px 160px -20px var(--shadow-drop), 0 0 0 1px color-mix(in srgb, ${stateColor} 27%, transparent)`
            : '0 50px 140px -24px rgba(0,0,0,0.92)',
          transform: `scale(${dragging ? 1.015 : appeared ? 1 : 0.96})`,
          transition: dragging
            ? 'transform 260ms cubic-bezier(0.22,1,0.36,1), box-shadow 300ms ease, border-color 300ms ease'
            : 'left 520ms cubic-bezier(0.22,1,0.36,1), top 520ms cubic-bezier(0.22,1,0.36,1), transform 560ms cubic-bezier(0.22,1,0.36,1), opacity 520ms ease, box-shadow 400ms ease, border-color 400ms ease',
          animation: dragging || justDropped || !appeared ? 'none' : 'hud-float 9s ease-in-out 620ms infinite',
        }}
      >
        {/* holographic top sheen */}
        <div className="pointer-events-none absolute inset-x-6 top-0 h-px" style={{ background: `linear-gradient(90deg, transparent, ${stateColor}, transparent)`, opacity: 0.6 }} />
        {ghost && (
          <div className="absolute top-2.5 left-1/2 z-10 -translate-x-1/2 rounded-full border border-hairline bg-obsidian/70 px-2 py-0.5 font-mono text-[8px] tracking-[0.24em] text-ink-400 backdrop-blur">
            GHOST · CLICK-THROUGH
          </div>
        )}

        {/* recede-able chrome: identity + window controls (dim until hover) */}
        <div className="flex items-center justify-between px-4 pt-3">
          <div className="flex items-center gap-2 font-mono text-[10px] tracking-[0.22em] text-ink-400">
            <KivaMark size={16} color={stateColor} flat />
            KIVA
            {/* drag affordance — hints the panel is grabbable, brightens on hover/drag */}
            <span
              className="flex gap-[3px] transition-opacity duration-300"
              style={{ opacity: dragging ? 1 : undefined }}
              title="Arrastra desde cualquier zona libre · suéltalo para fijar"
            >
              <span className="grid grid-cols-2 gap-[2.5px] opacity-40 group-hover/hud:opacity-70">
                {Array.from({ length: 6 }).map((_, index) => (
                  <span key={index} className="size-[2px] rounded-full bg-ink-400" />
                ))}
              </span>
            </span>
          </div>
          <div data-no-drag className="flex items-center gap-0.5 opacity-60 transition-opacity duration-300 group-hover/hud:opacity-100">
            <ChromeBtn onClick={() => snap(anchor === 'right' ? 'left' : 'right')} title={`Anclar a la ${anchor === 'right' ? 'izquierda' : 'derecha'}`}>
              <svg width="13" height="13" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}>
                {anchor === 'right' ? (<><rect x="3" y="5" width="14" height="14" rx="2" /><path d="M21 5v14" /></>) : (<><rect x="7" y="5" width="14" height="14" rx="2" /><path d="M3 5v14" /></>)}
              </svg>
            </ChromeBtn>
            <div className="relative">
              <ChromeBtn
                onClick={() => {
                  if (onOpenProactive) onOpenProactive()
                  else setPulse((value) => (value + 1) % Math.max(1, proactiveItems.length))
                }}
                title={pendingCount > 0 ? `Centro proactivo · ${pendingCount} sin accionar` : 'Centro proactivo'}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}>
                  <circle cx="12" cy="12" r="2" />
                  <path d="M12 12 20 6" />
                  <path d="M12 4a8 8 0 0 1 8 8" opacity="0.55" />
                  <path d="M12 7a5 5 0 0 1 5 5" opacity="0.8" />
                </svg>
              </ChromeBtn>
              {pendingCount > 0 && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute -top-0.5 -right-0.5 flex h-[13px] min-w-[13px] items-center justify-center rounded-full px-[3px] font-mono text-[8px] font-semibold leading-[13px] text-obsidian tabular-nums"
                  style={{ backgroundColor: 'var(--color-sky-core)', boxShadow: '0 0 8px rgba(56,189,248,0.8)' }}
                >
                  {pendingCount > 9 ? '9+' : pendingCount}
                </span>
              )}
            </div>
            <ChromeBtn onClick={() => setPanelOpacity((value) => (value <= 0.7 ? 1 : Math.round((value - 0.15) * 100) / 100))} title="Opacidad del panel">
              <svg width="13" height="13" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 0 0 0 16Z" fill="currentColor" stroke="none" /></svg>
            </ChromeBtn>
            <ChromeBtn onClick={() => setGhost((value) => !value)} active={ghost} title="Modo fantasma (click-through)">
              <svg width="13" height="13" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><path d="M6 20V9a6 6 0 0 1 12 0v11l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5Z" /><path d="M9.5 10h.01M14.5 10h.01" /></svg>
            </ChromeBtn>
            <ChromeBtn onClick={onBackToPanel} title="Expandir a consola">
              <svg width="13" height="13" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" /></svg>
            </ChromeBtn>
          </div>
        </div>

        {/* THE PRESENCE — core with a breathing state halo */}
        <div className="relative flex flex-col items-center px-6 pt-2 pb-1">
          <div className="pointer-events-none absolute top-0 size-36 rounded-full" style={{ background: `radial-gradient(circle, color-mix(in srgb, ${stateColor} 13%, transparent), transparent 68%)`, animation: 'halo-pulse 3.4s ease-in-out infinite' }} />
          <CognitiveCore size={88} state={state} amplitude={audioAmplitude} />

          {/* mode chip + live state, read at a glance */}
          <div data-no-drag className="relative z-10 mt-3 flex items-center gap-2">
            <button
              ref={chipRef}
              type="button"
              onClick={toggleModeMenu}
              className="flex items-center gap-1.5 rounded-full border border-hairline py-1 pr-2 pl-2.5 font-mono text-[10px] tracking-[0.1em] transition-all duration-200 hover:border-hairline-strong hover:bg-white/[0.05] active:scale-95"
            >
              <span style={{ color: lens.accent }}><ReferenceModeGlyph id={overlayMode} /></span>
              {isAuto && <span className="text-ink-600">Auto ·</span>}
              <span className="text-ink-100">{lens.label}</span>
              <span className="text-ink-600"><ReferenceChevron open={modeOpen} /></span>
            </button>
            <span className="flex items-center gap-1.5 font-mono text-[9px] tracking-[0.22em] uppercase" style={{ color: stateColor }}>
              <span className="size-1 rounded-full" style={{ backgroundColor: stateColor, boxShadow: `0 0 6px ${stateColor}` }} />
              {stateLabel}
            </span>
          </div>
        </div>

        {/* glanceable status strip — one line that changes with KIVA's state */}
        <div data-no-drag className="flex min-h-[46px] items-center justify-center px-5 pb-1 text-center" style={{ cursor: 'auto' }}>
          {isListening ? (
            <p key={caption || 'listen'} className="flex max-w-full items-center justify-center gap-2 font-mono text-[12px] leading-snug tracking-[0.01em]" style={{ animation: 'caption-rise 240ms ease both' }}>
              <span className="flex h-3 items-end gap-[2px]" aria-hidden="true">
                {[0, 1, 2, 3, 4].map((index) => (
                  <span key={index} className="w-[2px] rounded-full" style={{ height: '100%', transformOrigin: 'bottom', backgroundColor: copiloting ? lens.accent : 'var(--color-emerald-ok)', opacity: 0.85, animation: `eq-bounce ${0.5 + index * 0.13}s ease-in-out infinite` }} />
                ))}
              </span>
              {copiloting && (
                <span className="shrink-0 tracking-[0.16em] uppercase" style={{ color: lens.accent, fontSize: '9px' }}>{listenSource} ›</span>
              )}
              <span className="min-w-0 truncate" style={{ color: 'var(--color-ink-100)' }}>{caption}</span>
            </p>
          ) : thinking && showWaitingIndicator ? (
            <p className="font-mono text-[11px] tracking-[0.1em] text-ink-400" style={{ animation: enableAnimations ? 'caption-rise 240ms ease both' : 'none' }}>
              consultando el grafo causal…
            </p>
          ) : (
            // proactive presence — KIVA speaks first, rotating what matters now
            <button
              key={pulse}
              type="button"
              onClick={() => (onPinProactive ? onPinProactive(proactive) : setPulse((value) => (value + 1) % Math.max(1, proactiveItems.length)))}
              title={onPinProactive ? 'Fijar en tu campo' : 'Siguiente observación'}
              className="group/pro flex max-w-full items-center gap-2 rounded-full px-2 py-1 transition-colors duration-200 hover:bg-white/[0.04]"
              style={{ animation: 'caption-rise 420ms ease both' }}
            >
              <span className="relative flex size-1.5 shrink-0">
                <span className="absolute inline-flex size-full animate-ping rounded-full opacity-60" style={{ backgroundColor: proactive.color }} />
                <span className="relative inline-flex size-1.5 rounded-full" style={{ backgroundColor: proactive.color }} />
              </span>
              <span className="shrink-0 font-mono text-[8px] tracking-[0.18em]" style={{ color: proactive.color }}>{proactive.tag}</span>
              <span className="truncate text-[12px] text-ink-300 group-hover/pro:text-ink-100">{proactive.text}</span>
            </button>
          )}
        </div>

        {/* live listen ribbon — while hearing, a slim readout + collect action */}
        {isListening && (
          <div data-no-drag className="flex items-center justify-center gap-2 px-5 pb-1.5 font-mono text-[9px] tracking-[0.14em] text-ink-600" style={{ cursor: 'auto' }}>
            <span style={{ color: copiloting ? lens.accent : 'var(--color-emerald-ok)' }}>
              {copiloting ? `${listenLabel(lens.listen).toUpperCase()} · A LA ESCUCHA` : 'DICTADO EN CURSO'}
            </span>
            {msgs.length > 0 && onCollectNotes && (
              <>
                <span className="text-ink-700">·</span>
                <span className="text-ink-400">{msgs.length} nota{msgs.length > 1 ? 's' : ''}</span>
                <button type="button" onClick={onCollectNotes} className="rounded-md px-1.5 py-0.5 text-ink-600 transition-colors hover:bg-white/[0.06] hover:text-ink-100">RECOGER</button>
              </>
            )}
          </div>
        )}

        {/* system dock — every subsystem, one tap */}
        <div data-no-drag className="flex items-center justify-between gap-1 border-t border-hairline px-3 py-2" style={{ cursor: 'auto' }}>
          {([['memory', 'Memoria', '#38bdf8'], ['profile', 'Perfil', '#a78bfa'], ['tasks', 'Tareas', '#f59e0b'], ['log', 'Bitácora', '#10b981'], ['graph', 'Grafo causal', '#f472b6']] as const).map(([id, label, color]) => (
            <button
              key={id}
              type="button"
              title={label}
              aria-label={label}
              onClick={() => onDockAction?.(id)}
              className="group/dock flex flex-1 flex-col items-center gap-1 rounded-xl py-1.5 text-ink-600 transition-all duration-200 hover:bg-white/[0.05] active:scale-90"
            >
              <span className="transition-colors duration-200 group-hover/dock:text-[var(--dc)]" style={{ '--dc': color } as CSSProperties}><ReferenceDockIcon id={id} /></span>
              <span className="font-mono text-[8px] tracking-[0.12em] transition-colors duration-200 group-hover/dock:text-ink-100">{label}</span>
            </button>
          ))}
        </div>

        {/* voice-first input — push-to-talk primary, keyboard on demand */}
        {capturePreview ? (
          <div data-no-drag className="flex items-center gap-3 border-b border-hairline px-3 py-2" style={{ cursor: 'auto' }}>
            <img src={`data:image/png;base64,${capturePreview}`} alt="Captura adjunta para el próximo turno" className="h-10 w-16 rounded object-cover" />
            <p className="font-mono text-[9px] tracking-[0.14em] text-sky-core">CAPTURA ADJUNTA · Solo el próximo turno</p>
            <button type="button" onClick={onRemoveCapture} aria-label="Retirar captura adjunta" className="ml-auto flex size-9 items-center justify-center rounded-lg text-ink-600 hover:text-rose-warn">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
            </button>
          </div>
        ) : null}

        <div data-no-drag className="border-t border-hairline p-3" style={{ cursor: 'auto' }}>
          {keyboardOpen ? (
            <form
              onSubmit={(event) => {
                event.preventDefault()
                const busy = thinking || speaking
                if (!busy && textInput.trim()) onSendText()
              }}
              className="rounded-2xl border border-hairline bg-surface-deep/60 px-3 py-2 transition-colors duration-200 focus-within:border-sky-core/40"
            >
              <div className={textInput.length === 0 ? 'grid grid-cols-[minmax(0,1fr)_2.25rem_2.25rem] items-center gap-2' : 'flex flex-col gap-1.5'}>
              <textarea
                autoFocus
                rows={1}
                value={textInput}
                onChange={(event) => onTextInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setKeyboardOpen(false)
                  if (!event.nativeEvent.isComposing && event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault()
                    const busy = thinking || speaking
                    if (!busy && textInput.trim()) onSendText()
                  }
                }}
                placeholder={`Consulta · ${lens.label}…`}
                ref={(el) => {
                  if (!el) return
                  el.style.height = '0px'
                  el.style.height = `${Math.min(window.innerWidth >= 640 ? 128 : 96, Math.max(36, el.scrollHeight))}px`
                }}
                wrap={textInput.length === 0 ? 'off' : 'soft'}
                className="min-h-[36px] w-full resize-none bg-transparent py-1.5 text-[13px] leading-relaxed text-ink-100 placeholder:text-ink-600 focus:outline-none"
                aria-label="Mensaje para KIVA"
              />
              <button type="button" onClick={() => setKeyboardOpen(false)} title="Volver a voz" aria-label="Volver a voz" className="flex size-7 shrink-0 items-center justify-center rounded-lg text-ink-600 transition-all hover:bg-white/[0.06] hover:text-ink-100 active:scale-90">
                <svg width="14" height="14" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><path d="M12 18v3M8 21h8M5 6h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z" /><path d="M8 9h.01M12 9h.01M16 9h.01M8 12h8" /></svg>
              </button>
              <HudSendStopButton busy={thinking || speaking} hasText={textInput.trim().length > 0} onStopText={onStopText} />
              </div>
            </form>
          ) : (
            <div className="flex items-center gap-2">
              {onAttachCapture ? (
                <button type="button" onClick={onAttachCapture} disabled={thinking || speaking} title="Adjuntar captura con consentimiento" aria-label="Adjuntar captura de pantalla" className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-hairline text-ink-400 transition-all hover:border-sky-core/40 hover:text-sky-core active:scale-95">
                  <svg width="16" height="16" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><path d="M4 7h3l2-2h6l2 2h3v12H4V7z" strokeLinejoin="round" /><circle cx="12" cy="13" r="3.2" /></svg>
                </button>
              ) : null}
              {/* one intelligent listen control — press to talk; the caret is the
                  quiet source override */}
              <ListenControl variant="full" listening={isListening} onToggle={onListenToggle} sys={sysAudio} mic={micOn} onSetSource={onSetSource} />
              <button type="button" onClick={() => setKeyboardOpen(true)} title="Escribir" aria-label="Escribir" className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-hairline text-ink-400 transition-all duration-200 hover:border-hairline-strong hover:bg-white/[0.05] hover:text-ink-100 active:scale-95">
                <svg width="16" height="16" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><rect x="2" y="6" width="20" height="12" rx="2" /><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" /></svg>
              </button>
            </div>
          )}
        </div>

        {/* telemetry footer */}
        <div className="flex items-center justify-between border-t border-hairline px-4 py-1.5 font-mono text-[9px] tracking-[0.14em] text-ink-600">
          <span>ctx {REFERENCE_OVERLAY_MODE_TTL[overlayMode] ?? '2 d'} · {lens.lang}</span>
          <span className="flex items-center gap-1"><span className="size-1 rounded-full" style={{ backgroundColor: '#38bdf8' }} />{operatorLabel}</span>
          <span>{memoryMeta ? `${memoryMeta.dimensions}d · ${memoryMeta.onnx ? 'local' : 'remoto'}` : 'mem · —'}</span>
        </div>
      </div>

      {/* lens menu — floats anchored to the chip, flips upward when cramped */}
      {modeOpen && menuPos && (
        <div
          ref={menuRef}
          data-no-drag
          className="absolute z-[60] flex w-60 -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-hairline bg-surface/95 shadow-e3 backdrop-blur-2xl"
          style={{ left: menuPos.left, top: menuPos.top, bottom: menuPos.bottom, maxHeight: menuPos.maxH, animation: 'rise-in 180ms ease' }}
        >
          {/* Adaptive default — pinned; KIVA detects the register itself */}
          <div className="shrink-0 p-1">
            <button
              type="button"
              onClick={() => { onSetAuto?.(); setModeOpen(false) }}
              className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left transition-colors duration-150 hover:bg-white/[0.05]"
              style={{ backgroundColor: isAuto ? 'rgba(56,189,248,0.10)' : 'transparent' }}
            >
              <span className="text-sky-core">
                <svg width="12" height="12" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3Z" /></svg>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[11px] text-ink-100">Adaptativo</span>
                <span className="block truncate font-mono text-[9px] tracking-[0.04em] text-ink-600">KIVA detecta el dominio · recomendado</span>
              </span>
              {isAuto && <span className="size-1.5 rounded-full bg-sky-core" style={{ boxShadow: '0 0 6px var(--color-sky-core)' }} />}
            </button>
          </div>

          <div className="mx-3 flex shrink-0 items-center gap-2 pb-1">
            <span className="font-mono text-[8px] tracking-[0.16em] text-ink-600">LENTES DE ENFOQUE</span>
            <span className="h-px flex-1 bg-hairline" />
          </div>

          {/* Every lens is selectable. A tiny ear glyph marks the ones where
              KIVA whispers live notes while listening (assist/coach); the rest
              take plain dictation. Listening itself works in all of them. */}
          <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-1">
            {Object.values(LENS_META).map((m) => {
              const on = !isAuto && m.id === overlayMode
              const whispers = m.listen !== 'dictate'
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => { onModeChange(m.id); setModeOpen(false) }}
                  className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left transition-colors duration-150 hover:bg-white/[0.05]"
                  style={{ backgroundColor: on ? 'rgba(255,255,255,0.05)' : 'transparent' }}
                >
                  <span style={{ color: m.accent }}><ReferenceModeGlyph id={m.id} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[11px] text-ink-100">{m.label}</span>
                      {whispers && (
                        <span title="Copiloto en vivo — deja notas mientras escucha" style={{ color: m.accent }}>
                          <svg width="10" height="10" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><path d="M6 9a6 6 0 0 1 12 0c0 3-2 4-2 7a2 2 0 0 1-4 0" /><path d="M6 9c-1.5 0-2 1-2 2.5S5 14 6 14" /></svg>
                        </span>
                      )}
                    </span>
                    <span className="block truncate font-mono text-[9px] tracking-[0.04em] text-ink-600">{m.subtitle}</span>
                  </span>
                  {on && <span className="size-1.5 rounded-full" style={{ backgroundColor: m.accent, boxShadow: `0 0 6px ${m.accent}` }} />}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

export default function OverlayPanel({
  onBackToPanel,
  transparentDesktop = false,
  onOverlayZoomReset,
}: OverlayPanelProps) {
  const initialBackendSession = getCachedBackendSession()
  const initialMicEnabled =
    initialBackendSession?.runtime.audio.targetSource === 'Microphone'

  // Preferencias guardadas: fuente de estado (no ref) para poder leerlas en
  // render sin violar react-hooks/refs.
  const [storedPreferences] = useState(readOverlayPreferences)

  const [overlayMode, setOverlayMode] = useState<PromptMode>(getSharedPromptMode)
  const [overlayIsAuto, setOverlayIsAuto] = useState(readOverlayAutoFocus)
  const [isListening, setIsListening] = useState(false)
  const [audioAmplitude, setAudioAmplitude] = useState(0)
  const [sysAudio, setSysAudio] = useState(
    typeof storedPreferences.sysAudio === 'boolean' ? storedPreferences.sysAudio : !initialMicEnabled,
  )
  const [micOn, setMicOn] = useState(
    typeof storedPreferences.micOn === 'boolean' ? storedPreferences.micOn : initialMicEnabled,
  )
  const [opacity, setOpacity] = useState(
    Math.max(30, Math.min(100, Number(storedPreferences.opacity) || Math.round((initialBackendSession?.runtime.overlay.opacity ?? 0.9) * 100))),
  )
  const [maxMessages, setMaxMessages] = useState(
    initialBackendSession?.runtime.overlay.maxMessages ?? 14,
  )
  const [isToolbarDragging, setIsToolbarDragging] = useState(false)
  // Preferencias Settings › OVERLAY aplicadas EN VIVO (revisión U3).
  const [overlayPrefs, setOverlayPrefs] = useState({
    dockSide: 'right' as 'left' | 'right',
    messageFontSize: 13,
    enableAnimations: true,
    enableRoleColors: true,
    showWaitingIndicator: true,
  })
  const [hudGhost, setHudGhost] = useState(false)
  // Escape SALE del modo fantasma del HUD (revisión U3): si el passthrough
  // falla al salir, se revierte y se avisa con toast.
  useEffect(() => {
    if (!hudGhost) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setHudGhost(false)
      void (async () => {
        const res = await window.ariaDesktop?.setOverlayMousePassthrough?.(false)
        if (res && res.ok === false) {
          setHudGhost(true)
          toast('No se pudo desactivar el click-through; reintenta.', { tone: 'warn', accent: '#f59e0b' })
        }
      })()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hudGhost])
  const [textInput, setTextInput] = useState('')
  const [msgs, setMsgs] = useState<OverlayMessage[]>([])
  const [thinking, setThinking] = useState(false)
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
  // t/s REALES del último turno (tokens medidos / tiempo medido)
  const [overlayThru, setOverlayThru] = useState<number | null>(null)
  const [words, setWords] = useState(0)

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
  // TTS por oración del HUD (FASE 3.9): mismo contrato que la consola.
  const hudSentenceTTSRef = useRef<SentenceTTSScheduler | null>(null)
  // Captura adjunta con consentimiento (revisión U3): misma tira revisable
  // que la consola; la imagen viaja SOLO en el próximo turno del HUD.
  const [hudCapture, setHudCapture] = useState<string | null>(null)
  const [hudCaptureConsentOpen, setHudCaptureConsentOpen] = useState(false)
  const [hudCaptureBusy, setHudCaptureBusy] = useState(false)
  const [hudCaptureError, setHudCaptureError] = useState<string | null>(null)

  const attachHudCapture = async () => {
    setHudCaptureBusy(true)
    setHudCaptureError(null)
    try {
      const rt = await loadRuntimeConfig()
      if (rt.chat.provider !== 'OpenAiCompatible' || !/chat\/completions/i.test(rt.chat.endpoint)) {
        setHudCaptureError('La captura requiere el proveedor OpenAiCompatible con endpoint chat/completions.')
        return
      }
      await window.ariaDesktop?.armDisplayCapture?.()
      const shot = await window.ariaDesktop?.visionCapture?.()
      if (!shot?.ok || !shot.imageBase64) {
        setHudCaptureError(shot?.error || 'No se pudo capturar la pantalla.')
        return
      }
      setHudCapture(shot.imageBase64)
      setHudCaptureConsentOpen(false)
      setTextInput((prev) => (prev.trim() ? prev : 'Analiza esta captura y dime qué observas.'))
      toast('Captura adjunta · solo para el próximo turno', { accent: '#38bdf8' })
    } catch (error) {
      setHudCaptureError(error instanceof Error ? error.message : String(error))
    } finally {
      setHudCaptureBusy(false)
    }
  }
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
      // HTMLAudioElement.volume solo admite 0..1: clamp + GainNode para el
      // rango extendido (mismo patrón que la consola), fallback a 1.
      const requestedVolume = Math.min(2, Math.max(0.1, runtime.voice.volume || 1.0))
      player.volume = Math.min(1, requestedVolume)
      if (requestedVolume > 1 && typeof AudioContext !== 'undefined') {
        try {
          const audioContext = new AudioContext()
          const source = audioContext.createMediaElementSource(player)
          const gain = audioContext.createGain()
          gain.gain.value = requestedVolume
          source.connect(gain)
          gain.connect(audioContext.destination)
          void audioContext.resume()
        } catch {
          player.volume = 1
        }
      }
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
  const abortRef = useRef<AbortController | null>(null)
  const apiClientRef = useRef<AriaApiClient | null>(
    initialBackendSession?.client ?? null,
  )
  const sessionIdRef = useRef(initialBackendSession?.sessionId || '')
  const conversationIdRef = useRef(initialBackendSession?.conversationId || '')
  const captureRuntimeRef = useRef<ActiveCaptureRuntime | null>(null)
  const turnProcessingQueueRef = useRef(Promise.resolve())
  const lastPassthroughRef = useRef<boolean | null>(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [msgs, thinking])

  useEffect(() => {
    const preferences: StoredOverlayPreferences = {
      sysAudio,
      micOn,
      opacity: Math.max(30, Math.min(100, opacity)),
    }

    try {
      window.localStorage.setItem(OVERLAY_PREFERENCES_KEY, JSON.stringify(preferences))
    } catch {
      // El overlay sigue funcionando si el almacenamiento está restringido.
    }
  }, [micOn, opacity, sysAudio])

  useEffect(() => {
    const syncMode = (event: StorageEvent) => {
      if (event.key === 'aria-main-active-mode' && event.newValue) {
        setOverlayMode(setSharedPromptMode(event.newValue))
      }

      if (event.key === FOCUS_STORAGE_KEY && event.newValue) {
        setOverlayIsAuto(event.newValue === 'auto')
      }
    }

    window.addEventListener('storage', syncMode)
    return () => window.removeEventListener('storage', syncMode)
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
        // V3: sin puente de backend, las preferencias OVERLAY también llegan
        // desde el runtime — si no, el HUD OpenAiCompatible corría con los
        // valores por defecto aunque Settings guardara otros.
        const stored = readOverlayPreferences()
        setMaxMessages(runtime.overlay.maxMessages)
        setOverlayPrefs({
          dockSide: runtime.overlay.dockSide === 'Left' ? 'left' : 'right',
          messageFontSize: runtime.overlay.messageFontSize,
          enableAnimations: runtime.overlay.enableAnimations !== false,
          enableRoleColors: runtime.overlay.enableRoleColors !== false,
          showWaitingIndicator: runtime.overlay.showWaitingIndicator !== false,
        })
        if (typeof stored.opacity !== 'number') setOpacity(Math.round(runtime.overlay.opacity * 100))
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
      setOverlayPrefs({
        dockSide: backend.runtime.overlay.dockSide === 'Left' ? 'left' : 'right',
        messageFontSize: backend.runtime.overlay.messageFontSize,
        enableAnimations: backend.runtime.overlay.enableAnimations !== false,
        enableRoleColors: backend.runtime.overlay.enableRoleColors !== false,
        showWaitingIndicator: backend.runtime.overlay.showWaitingIndicator !== false,
      })

      const saved = storedPreferences
      if (typeof saved.opacity !== 'number') setOpacity(Math.round(backend.runtime.overlay.opacity * 100))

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
  }, [storedPreferences, syncSessionState])

  useEffect(() => {
    // Arranque de I/O en tarea async: el efecto no dispara setState en su cuerpo.
    void (async () => {
      void initializeBackend()
    })()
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
    imageBase64?: string,
  ) => {
    const startedAt = monotonicNowMs()
    setThinking(true)

    try {
      const runtime = await loadRuntimeConfig()
      if (runtime.chat.provider === 'OpenAiCompatible') {
        // Streaming REAL por oración (FASE 3.9): primer token ~1-2s, el
        // scheduler ES la voz, y el turno consolida en memoria como en consola.
        const createdId = pushMessageWithId({ role: 'ai', content: '', time: nowClock() })
        hudSentenceTTSRef.current?.stop()
        if (runtime.voice.enabled) {
          hudSentenceTTSRef.current = new SentenceTTSScheduler(
            (text) => synthesizeVoiceReply({ text }),
            Math.min(1, Math.max(0.1, runtime.voice.volume || 1.0)),
            (state) => {
              if (state === 'speaking') setOverlaySpeakingMessageId(createdId)
              else setOverlaySpeakingMessageId(null)
            },
          )
        }
        let streamedText = ''
        const finalText = await sendWithOpenAiProviderStreaming(overlayMode, prompt, (delta) => {
          streamedText += delta
          appendMessageDelta(createdId, delta)
          hudSentenceTTSRef.current?.feed(delta)
        }, signal, undefined, imageBase64 ?? hudCapture ?? undefined)
        hudSentenceTTSRef.current?.flush(finalText.slice(streamedText.length))
        void playIncomingAiSound()
        void consolidateTurn(prompt, finalText)
        setApiMs(turnElapsedMs(startedAt))
        setOverlayThru(Math.round(messageTokens(finalText) / turnElapsedSeconds(startedAt)))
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

      setApiMs(turnElapsedMs(startedAt))
      setOverlayThru(Math.round(messageTokens(finalText) / turnElapsedSeconds(startedAt)))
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
    abortRef.current?.abort()
    abortRef.current = null
    void releaseCaptureRuntime()
    setIsListening(false)
    setThinking(false)
  }, [releaseCaptureRuntime])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      void releaseCaptureRuntime()
    }
  }, [releaseCaptureRuntime])


  const startRealAudioListening = async (signal: AbortSignal) => {
    if (!sysAudio && !micOn) {
      setApiStatusText('Activa SYS o MIC para iniciar escucha real.')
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

  const onListenToggle = () => {
    if (isListening) {
      stopListening()
      return
    }

    setMsgs([])
    setIsListening(true)
    setThinking(false)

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
          // The browser renderer has no trusted desktop capture bridge. Never
          // fabricate transcripts or replies just to make the HUD look active.
          setApiStatusText('La escucha real requiere la aplicación Electron.')
          setIsListening(false)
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

  /** Stop REAL del HUD (FASE 3.9): cancela el stream del proveedor, la
   *  síntesis en vuelo del main y el scheduler por oración del HUD. */
  const stopOverlayTurn = () => {
    const lastStreamId = (window as unknown as Record<string, unknown>).__activeChatStreamId as string | undefined
    if (lastStreamId) {
      void window.ariaDesktop?.chatStreamAbort?.(lastStreamId)
      ;(window as unknown as Record<string, unknown>).__activeChatStreamId = undefined
    }
    abortRef.current?.abort()
    abortRef.current = null
    hudSentenceTTSRef.current?.stop()
    const player = overlayVoicePlayerRef.current
    if (player) {
      player.pause()
      overlayVoicePlayerRef.current = null
    }
    overlayVoiceMessageIdRef.current = null
    void window.ariaDesktop?.voiceStop?.()
    setThinking(false)
    setOverlaySpeakingMessageId(null)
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
    // La captura adjunta viaja SOLO en este turno y se retira al enviarlo.
    await sendPromptWithBackend(prompt, buildFallbackReply(promptMode, text), undefined, true, hudCapture ?? undefined)
    setHudCapture(null)
  }

  const onSetReferenceSource = (nextSys: boolean, nextMic: boolean) => {
    setSysAudio(nextSys)
    setMicOn(nextMic)
  }

  const onReferenceModeChange = (nextMode: PromptMode) => {
    const normalizedMode = setSharedPromptMode(nextMode)
    setOverlayMode(normalizedMode)
    setOverlayIsAuto(false)
    window.localStorage.setItem('aria-main-active-mode', normalizedMode)
    window.localStorage.setItem(FOCUS_STORAGE_KEY, normalizedMode)
  }

  // Volver al enfoque Adaptativo — mismo contrato de storage que el panel
  // principal (MainWindow lee 'aria-main-focus-lens-v1').
  const onSetOverlayAuto = useCallback(() => {
    setOverlayIsAuto(true)
    try {
      window.localStorage.setItem(FOCUS_STORAGE_KEY, 'auto')
    } catch {
      // Sin storage, el modo auto sigue activo en esta vista.
    }
  }, [])

  // RECOGER del ribbon de escucha: limpia los turnos recogidos en la sesión.
  const collectOverlayNotes = useCallback(() => {
    setMsgs([])
  }, [])

  // Falla real del enlace activo: la sonda/watchdog marca offline cuando el
  // proveedor de chat activo no responde. Alimenta UPLINK FAULT/DEGRADED.
  const overlayFault: Fault | null = apiConnection === 'offline'
    ? { kind: 'uplink', severity: 'down', message: apiStatusText, action: '' }
    : null

  // ── Campo holográfico (mock HudOverlay) — tarjetas con datos REALES ──
  // Identidad real del interlocutor + meta real del motor de memoria (footer).
  const [hudOperator, setHudOperator] = useState('')
  const [fieldCards, setFieldCards] = useState<OverlayFieldCard[]>([])
  const fieldCardIdRef = useRef(0)
  const [fieldDragId, setFieldDragId] = useState<number | null>(null)
  const fieldCardGrabRef = useRef({ dx: 0, dy: 0 })
  const [panelRect, setPanelRect] = useState<{ x: number; y: number; width: number; height: number } | null>(null)

  const spawnFieldCards = useCallback((items: Array<{ tag: string; color: string; text: string; use?: string }>) => {
    if (items.length === 0) return
    setFieldCards((prev) => {
      const base = prev.length
      const made = items.map((it, i) => ({ id: fieldCardIdRef.current++, ...spawnFieldPos(base + i), fresh: true, ...it }))
      // maxMessages de Settings › OVERLAY también recorta las tarjetas (U3)
      return [...prev, ...made].slice(-Math.max(1, maxMessages))
    })
  }, [maxMessages])

  // Fade del brillo "fresh" poco después de aterrizar.
  useEffect(() => {
    if (!fieldCards.some((c) => c.fresh)) return
    const t = window.setTimeout(() => setFieldCards((cs) => cs.map((c) => ({ ...c, fresh: false }))), 1800)
    return () => window.clearTimeout(t)
  }, [fieldCards])

  // Drag por tarjeta — agarra desde cualquier zona salvo sus botones.
  useEffect(() => {
    if (fieldDragId == null) return
    const move = (event: PointerEvent) => {
      const x = Math.min(Math.max(8, event.clientX - fieldCardGrabRef.current.dx), window.innerWidth - FIELD_CARD_W - 8)
      const y = Math.min(Math.max(8, event.clientY - fieldCardGrabRef.current.dy), window.innerHeight - 60)
      setFieldCards((cs) => cs.map((c) => (c.id === fieldDragId ? { ...c, x, y } : c)))
    }
    const up = () => setFieldDragId(null)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
  }, [fieldDragId])

  const dismissFieldCard = useCallback((id: number) => setFieldCards((cs) => cs.filter((c) => c.id !== id)), [])

  // Dock: cada subsistema trae su estado REAL del bridge y lo proyecta.
  const spawnDockCards = useCallback(async (id: string) => {
    const bridge = window.ariaDesktop
    try {
      if (id === 'memory') {
        const res = await bridge?.memoryList?.({ kind: 'episodic', limit: 2 })
        const rows = (res?.ok && Array.isArray(res.data) ? res.data : []) as Array<{ summary?: string }>
        spawnFieldCards(rows.length
          ? rows.map((r) => ({ tag: 'MEMORIA · L2', color: '#38bdf8', text: r.summary ?? '—' }))
          : [{ tag: 'MEMORIA · L2', color: '#38bdf8', text: 'Sin memorias episódicas todavía — se llenan al conversar.' }])
      } else if (id === 'profile') {
        const res = await bridge?.memoryList?.({ kind: 'profile', limit: 2 })
        const rows = (res?.ok && Array.isArray(res.data) ? res.data : []) as Array<{ factValue?: string }>
        spawnFieldCards(rows.length
          ? rows.map((f) => ({ tag: 'PERFIL', color: '#a78bfa', text: f.factValue ?? '—' }))
          : [{ tag: 'PERFIL', color: '#a78bfa', text: 'Perfil vacío — lo que me cuentes queda aquí.' }])
      } else if (id === 'tasks') {
        const res = await bridge?.memoryTaskGet?.({})
        const rows = (res?.ok && Array.isArray(res.data) ? res.data : []) as Array<{ keyName?: string; valueJson?: string }>
        spawnFieldCards(rows.length
          ? rows.slice(0, 2).map((t) => ({ tag: `TAREA · ${(t.keyName ?? 'L1').toUpperCase()}`, color: '#f59e0b', text: (t.valueJson ?? '').slice(0, 220) || '—' }))
          : [{ tag: 'TAREA · L1', color: '#f59e0b', text: 'Sin tarea activa — se llena sola al conversar.' }])
      } else if (id === 'log') {
        const client = apiClientRef.current
        const sessionId = sessionIdRef.current
        if (client && sessionId) {
          const response = await client.listConversations(sessionId, { limit: 2, autoRecover: false })
          const raw = (response.items ?? []) as Array<{ id?: string; title?: string; turns?: number }>
          // Filtro de tenant ESTRICTO en el dock de Bitácora (FASE 3.9):
          // conversaciones de otro operador jamás se proyectan en el HUD.
          const items = raw.filter((s) => !s.id || conversationVisibleToOperator(String(s.id), hudOperator || 'owner'))
          spawnFieldCards(items.length
            ? items.map((s) => ({ tag: 'BITÁCORA', color: '#10b981', text: `${s.title || 'Sesión sin título'}${typeof s.turns === 'number' ? ` · ${s.turns} intercambios` : ''}` }))
            : [{ tag: 'BITÁCORA', color: '#10b981', text: 'Sin capítulos para este interlocutor todavía.' }])
        } else {
          spawnFieldCards([{ tag: 'BITÁCORA', color: '#10b981', text: 'Sin sesión activa — abre la consola para inicializar el puente.' }])
        }
      } else if (id === 'graph') {
        const status = await bridge?.memoryStatus?.()
        const artifacts = status?.ok && status.data ? Number(status.data.forensicArtifacts ?? 0) : 0
        spawnFieldCards([{ tag: 'GRAFO CAUSAL', color: '#f472b6', text: `${artifacts} artefactos forenses enlazados · el gate de confianza L2 media cada vínculo según el interlocutor.` }])
      }
    } catch {
      // El dock nunca rompe el HUD.
    }
  }, [spawnFieldCards, hudOperator])

  // Respuestas de KIVA se materializan como tarjetas en el campo (mock).
  const lastReplyIdRef = useRef<number | null>(null)
  const replyInitRef = useRef(false)
  useEffect(() => {
    const lastReply = [...msgs].reverse().find((m) => m.role === 'ai')
    if (!replyInitRef.current) {
      replyInitRef.current = true
      lastReplyIdRef.current = lastReply?.id ?? null
      return
    }
    if (!lastReply || lastReplyIdRef.current === lastReply.id || !lastReply.content) return
    lastReplyIdRef.current = lastReply.id
    spawnFieldCards([{ tag: 'KIVA · RESPUESTA', color: '#38bdf8', text: lastReply.content.slice(0, 400) }])
  }, [msgs, spawnFieldCards])

  // Pill en reposo: fija la observación actual en el campo (mock: Fijar en tu campo).
  const pinProactiveCard = useCallback((item: { tag: string; text: string; color: string }) => {
    spawnFieldCards([{ tag: item.tag, color: item.color, text: item.text }])
  }, [spawnFieldCards])

  // Radar del HUD: abre el centro proactivo de la CONSOLA cruzando ventanas.
  const openConsoleProactive = useCallback(() => {
    void window.ariaDesktop?.openProactiveCenter?.()
  }, [])

  const fieldLayer = (
    <>
      {/* Rayos de proyección — el núcleo "lanza" las tarjetas frescas */}
      {panelRect && fieldCards.some((c) => c.fresh) && createPortal(
        <svg className="pointer-events-none fixed inset-0 z-[54] hidden sm:block" width="100%" height="100%">
          {(() => {
            const ox = panelRect.x + panelRect.width / 2
            const oy = panelRect.y + Math.min(120, panelRect.height / 3)
            return fieldCards.filter((c) => c.fresh).map((c) => {
              const tx = c.x + FIELD_CARD_W / 2
              const ty = c.y + 22
              return (
                <g key={c.id}>
                  <line
                    x1={ox} y1={oy} x2={tx} y2={ty}
                    stroke={c.color} strokeWidth={1} strokeOpacity={0.32}
                    strokeDasharray="3 7" strokeLinecap="round"
                    style={{ animation: 'beam-flow 0.7s linear infinite' }}
                  />
                  <circle r={2.2} fill={c.color} opacity={0.9}>
                    <animateMotion dur="0.85s" repeatCount="indefinite" path={`M${ox},${oy} L${tx},${ty}`} />
                  </circle>
                </g>
              )
            })
          })()}
        </svg>,
        document.body,
      )}
      {/* Bandeja apilada <640px (revisión U3): las tarjetas NO se posicionan
          flotantes fuera de pantalla en móvil — se apilan dentro del panel. */}
      {fieldCards.length > 0 ? (
        <div className="border-t border-hairline px-3 py-2 sm:hidden" data-overlay-interactive="true">
          <div className="flex items-center gap-2">
            <p className="font-mono text-[9.5px] tracking-[0.16em] text-ink-600">CONTEXTO · {fieldCards.length}</p>
            <button type="button" onClick={collectOverlayNotes} className="ml-auto rounded-md border border-hairline px-2 py-0.5 font-mono text-[9px] tracking-[0.12em] text-ink-400">
              RECOGER
            </button>
          </div>
          <div className="mt-1.5 flex max-h-40 flex-col gap-1.5 overflow-y-auto">
            {fieldCards.map((c) => (
              <div key={c.id} className="rounded-lg border border-hairline bg-surface-deep/40 p-2">
                <p className="font-mono text-[9px] tracking-[0.16em]" style={{ color: c.color }}>{c.tag}</p>
                <p className="mt-0.5 break-words text-[12px] leading-relaxed text-ink-300" style={{ fontSize: Math.max(11, Math.min(16, overlayPrefs.messageFontSize)) }}>{c.text}</p>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Tarjetas proyectadas — arrastrables, descartables, click-through seguro */}
      {fieldCards.length > 0 && createPortal(
        <div className="pointer-events-none fixed inset-0 z-[55] hidden sm:block">
          {fieldCards.map((c) => {
            const held = fieldDragId === c.id
            return (
              <div
                key={c.id}
                data-overlay-interactive="true"
                onPointerDown={(event) => {
                  if ((event.target as HTMLElement).closest('button')) return
                  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
                  fieldCardGrabRef.current = { dx: event.clientX - rect.left, dy: event.clientY - rect.top }
                  setFieldDragId(c.id)
                }}
                className="group/card pointer-events-auto absolute overflow-hidden rounded-2xl border bg-surface/85 backdrop-blur-2xl select-none"
                style={{
                  left: c.x,
                  top: c.y,
                  width: FIELD_CARD_W,
                  cursor: held ? 'grabbing' : 'grab',
                  borderColor: c.fresh ? `color-mix(in srgb, ${c.color} 53%, transparent)` : 'var(--color-hairline)',
                  boxShadow: held
                    ? `0 40px 110px -20px rgba(0,0,0,0.95), 0 0 0 1px color-mix(in srgb, ${c.color} 40%, transparent)`
                    : c.fresh
                      ? `0 26px 70px -22px rgba(0,0,0,0.9), 0 0 22px -4px color-mix(in srgb, ${c.color} 33%, transparent)`
                      : '0 22px 60px -24px rgba(0,0,0,0.85)',
                  transform: `scale(${held ? 1.03 : 1})`,
                  transition: held ? 'box-shadow 200ms ease, border-color 200ms ease' : 'box-shadow 320ms ease, border-color 600ms ease, transform 220ms cubic-bezier(0.22,1,0.36,1)',
                  animation: held ? 'none' : 'cue-in 380ms cubic-bezier(0.22,1,0.36,1) both',
                }}
              >
                {/* acento lateral según el tipo de tarjeta */}
                <div className="absolute inset-y-0 left-0 w-[3px]" style={{ background: `linear-gradient(180deg, ${c.color}, transparent)`, opacity: 0.8 }} />
                <div className="px-3.5 py-3 pl-4">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <span className="size-1.5 rounded-full" style={{ backgroundColor: c.color, boxShadow: `0 0 6px ${c.color}` }} />
                      <span className="font-mono text-[9px] tracking-[0.2em]" style={{ color: c.color }}>{c.tag}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => dismissFieldCard(c.id)}
                      title="Descartar"
                      className="flex size-5 items-center justify-center rounded-md text-ink-600 opacity-100 transition-all duration-200 hover:bg-white/[0.08] hover:text-ink-100 active:scale-90 sm:opacity-0 sm:group-hover/card:opacity-100"
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" {...REFERENCE_ICON_PROPS}><path d="M6 6l12 12M18 6L6 18" /></svg>
                    </button>
                  </div>
                  <p className="text-[13.5px] leading-relaxed text-ink-100">{c.text}</p>
                  {c.use && (
                    <button
                      type="button"
                      onClick={() => { const use = c.use; if (use) setTextInput(use) }}
                      className="mt-2.5 rounded-lg border px-2.5 py-1 font-mono text-[9px] tracking-[0.16em] transition-all duration-200 hover:brightness-125 active:scale-95"
                      style={{ color: c.color, borderColor: `color-mix(in srgb, ${c.color} 33%, transparent)` }}
                    >
                      USAR ESTO
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>,
        document.body,
      )}
    </>
  )

  const [memoryMeta, setMemoryMeta] = useState<{ dimensions: number; onnx: boolean } | null>(null)
  useEffect(() => {
    let alive = true
    void loadRuntimeConfig()
      .then((runtime) => {
        if (!alive) return
        const operator = runtime.memory.active_operator || 'owner'
        setHudOperator(operator)
        // Copias de módulo del HUD alineadas con la autoridad de arranque.
        configureProactiveTenant(operator)
        configureChatHistoryOperator(operator)
      })
      .catch(() => {
        // Sin puente (web preview): el footer queda en reposo honesto.
      })
    return () => {
      alive = false
    }
  }, [])

  // A5: el HUD escucha aria:operator-changed — sin esto mantenía msgs, las
  // tarjetas holográficas y hudOperator del operador ANTERIOR cuando el
  // cambio se hizo desde la consola.
  const lastHudOperatorRef = useRef('')
  useEffect(() => {
    const unsubscribe = window.ariaDesktop?.onOperatorChanged?.((ev) => {
      if (lastHudOperatorRef.current === ev.operator) return
      lastHudOperatorRef.current = ev.operator
      // operaciones en vuelo del operador saliente: stream, voz y escucha
      abortRef.current?.abort()
      abortRef.current = null
      const player = overlayVoicePlayerRef.current
      if (player) {
        player.pause()
        overlayVoicePlayerRef.current = null
      }
      overlayVoiceMessageIdRef.current = null
      void window.ariaDesktop?.voiceStop?.()
      setIsListening(false)
      setThinking(false)
      setOverlaySpeakingMessageId(null)
      // contexto del operador saliente fuera de la vista del HUD
      setMsgs([])
      // Las tarjetas holográficas proyectadas contienen memorias L2, hechos
      // de perfil y respuestas del operador saliente: se vacían, no se
      // desvanecen (revisión PASO 0.2).
      setFieldCards([])
      setTextInput('')
      setHudOperator(ev.operator)
      configureProactiveTenant(ev.operator)
      // El HUD corre en su propio BrowserWindow (módulos independientes):
      // su copia de chatProvider también sigue la autoridad de sesión.
      configureChatHistoryOperator(ev.operator)
    })
    return () => unsubscribe?.()
  }, [])
  // Log proactivo compartido por localStorage entre ventanas → badge REAL del radar.
  const proactiveEntries = useProactiveLog()

  // ── Observaciones proactivas del HUD: compuestas desde estado REAL ──
  // Memoria del bridge, enlace activo y última respuesta. Sin historias
  // inventadas; si no hay nada que decir, la pieza de reposo honesta.
  const [overlayProactive, setOverlayProactive] = useState<OverlayProactiveEntry[]>([])
  useEffect(() => {
    let alive = true
    const build = async () => {
      const entries: OverlayProactiveEntry[] = []
      const bridge = window.ariaDesktop
      try {
        const status = await bridge?.memoryStatus?.()
        if (alive && status?.ok && status.data) {
          setMemoryMeta({ dimensions: status.data.dimensions, onnx: !!status.data.onnx })
          entries.push({
            tag: 'MEMORIA',
            color: '#a78bfa',
            text: `${status.data.episodicActive} memorias activas · ${status.data.profileFacts} hechos · ${status.data.onnx ? 'ONNX local' : 'fallback'} ${status.data.dimensions}d`,
          })
        }
      } catch {
        // El HUD degrada sin memoria; nunca rompe.
      }
      if (alive) {
        entries.push({
          tag: 'ENLACE',
          color: apiConnection === 'online' ? '#10b981' : apiConnection === 'offline' ? '#f472b6' : '#38bdf8',
          text: apiStatusText || 'Consultando enlace…',
        })
        const lastReply = [...msgs].reverse().find((m) => m.role === 'ai' && m.content.trim())
        if (lastReply) {
          entries.push({ tag: 'ÚLTIMA RESPUESTA', color: '#38bdf8', text: lastReply.content.slice(0, 160) })
        }
        setOverlayProactive(entries.length > 0 ? entries : [PROACTIVE_RESTING])
      }
    }
    void build()
    const id = window.setInterval(build, 30000)
    return () => {
      alive = false
      window.clearInterval(id)
    }
  }, [apiStatusText, apiConnection, msgs])

  const onReturnToPanel = () => {
    void applyMousePassthrough(false)
    onBackToPanel()
  }

  if (!transparentDesktop) {
    return (
      <>
        {fieldLayer}
        <ReferenceOverlayView
          overlayMode={overlayMode}
          isListening={isListening}
          audioAmplitude={audioAmplitude}
          thinking={thinking}
          msgs={msgs}
          isAuto={overlayIsAuto}
          sysAudio={sysAudio}
          micOn={micOn}
          textInput={textInput}
          onListenToggle={onListenToggle}
          onSetSource={onSetReferenceSource}
          onModeChange={onReferenceModeChange}
          onTextInput={setTextInput}
          onSendText={() => void sendTextMessage()}
          onBackToPanel={onReturnToPanel}
          fault={overlayFault}
          onOpenProactive={openConsoleProactive}
          proactiveItems={overlayProactive}
          telemetryLatencyMs={apiMs > 0 ? apiMs : null}
          telemetryThru={overlayThru}
          operatorLabel={hudOperator || 'owner'}
          memoryMeta={memoryMeta}
          pendingCount={proactiveEntries.filter((entry) => !entry.acted).length}
          onDockAction={(id) => void spawnDockCards(id)}
          onPinProactive={pinProactiveCard}
          onPanelRectChange={setPanelRect}
          onSetAuto={onSetOverlayAuto}
          onCollectNotes={collectOverlayNotes}
          speaking={overlaySpeakingMessageId !== null}
          showWaitingIndicator={overlayPrefs.showWaitingIndicator}
          enableAnimations={overlayPrefs.enableAnimations}
          onStopText={stopOverlayTurn}
          capturePreview={hudCapture}
          onAttachCapture={() => setHudCaptureConsentOpen(true)}
          onRemoveCapture={() => setHudCapture(null)}
        />
      </>
    )
  }

  const hudRuntimeTitle = `${apiStatusText} · ${watchdogSnapshot.message} · api:${apiConnection} · stt:${sttMs}ms · apiMs:${apiMs}ms · tok:${tokens} · words:${words} · sid:${(backendSessionId || '--------').slice(0, 8)} · cid:${(conversationId || '--------').slice(0, 8)}`

  const hudCycleOpacity = () => {
    setOpacity((prev) => (prev <= 70 ? 100 : Math.max(70, prev - 15)))
  }

  const hudSpeakLast = () => {
    if (overlaySpeakingMessageId !== null) {
      overlayStopVoiceRef.current()
      return
    }
    const lastAi = [...msgs].reverse().find((entry) => entry.role === 'ai' && entry.content.trim())
    if (lastAi) {
      void overlaySpeakVoiceRef.current(lastAi.content, lastAi.id)
    }
  }

  return (
    <>
      {fieldLayer}
      <TransparentHudView
        overlayMode={overlayMode}
        isAuto={overlayIsAuto}
        onModeChange={onReferenceModeChange}
        isListening={isListening}
        thinking={thinking}
        audioAmplitude={audioAmplitude}
        msgs={msgs}
        sysAudio={sysAudio}
        micOn={micOn}
        onSetSource={onSetReferenceSource}
        onListenToggle={onListenToggle}
        textInput={textInput}
        onTextInput={setTextInput}
        onSendText={() => void sendTextMessage()}
        onStopText={stopOverlayTurn}
        speaking={overlaySpeakingMessageId !== null}
        onSpeakLast={hudSpeakLast}
        opacity={opacity}
        onCycleOpacity={hudCycleOpacity}
        overlayPrefs={overlayPrefs}
        capturePreview={hudCapture}
        onAttachCapture={() => setHudCaptureConsentOpen(true)}
        onRemoveCapture={() => setHudCapture(null)}
        ghost={hudGhost}
        onToggleGhost={() => setHudGhost((value) => !value)}
        onDraggingChange={setIsToolbarDragging}
        runtimeTitle={hudRuntimeTitle}

        onZoomReset={onOverlayZoomReset}
        onBackToPanel={onReturnToPanel}
        fault={overlayFault}
        onOpenProactive={openConsoleProactive}
        proactiveItems={overlayProactive}
        telemetryLatencyMs={apiMs > 0 ? apiMs : null}
        telemetryThru={overlayThru}
        operatorLabel={hudOperator || 'owner'}
        memoryMeta={memoryMeta}
        pendingCount={proactiveEntries.filter((entry) => !entry.acted).length}
        onDockAction={(id) => void spawnDockCards(id)}
        onPinProactive={pinProactiveCard}
        onPanelRectChange={setPanelRect}
        onSetAuto={onSetOverlayAuto}
        onCollectNotes={collectOverlayNotes}
      />
      <ConsentDialog
        open={hudCaptureConsentOpen}
        kind="capture"
        title="Adjuntar captura de pantalla"
        message="KIVA capturará tu pantalla una vez. La imagen se adjunta solo al próximo turno que envíes desde el HUD y puedes retirarla antes de enviarla desde la franja del dock."
        confirmLabel="CAPTURAR Y ADJUNTAR"
        busy={hudCaptureBusy}
        error={hudCaptureError}
        onClose={() => {
          if (!hudCaptureBusy) setHudCaptureConsentOpen(false)
        }}
        onConfirm={() => void attachHudCapture()}
      />
    </>
  )
}
