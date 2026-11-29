import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { HUD_EASE } from '../motionTokens'
import { useTheme } from '../ThemeContext'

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
  setVoiceEngine,
  type ChatRuntimeUpdatePayload,
  type RuntimeConfigResult,
  type RuntimeConfigUpdatePayload,
  type TranscriptionEngine,
  type VoiceEngineEnvStatus,
  type VoiceEngineInstallStatus,
  type VoiceProvisioningEngine,
} from '../../lib/runtimeBridge'
import { DEFAULT_API_RUNTIME_CONFIG } from '../../lib/ariaApi'
import { KivaWordmark } from './KivaMark'
import { InstrumentFrame } from './InstrumentFrame'
import { LockOverlay } from './LockOverlay'
import { ConsentDialog } from './ConsentDialog'
import { SessionOperations } from './SessionOperations'
import { VoiceEngines } from './VoiceEngines'
import { clearChatHistory } from '../../lib/chatProvider'
import { AmbientSlider, AmbientToggle, useAmbientFlag } from './AmbientSettings'

type SettingsTab =
  | 'appearance'
  | 'identity'
  | 'api'
  | 'chat'
  | 'stt'
  | 'audio'
  | 'voice'
  | 'overlay'
  | 'sessionHealth'
  | 'memory'
  | 'ambient'
  | 'diag'

interface SettingsPanelProps {
  open: boolean
  onClose: () => void
  onOpenMemory: () => void
  onRuntimeSaved?: (runtime: RuntimeConfigResult) => void
  /** live bridge status line from the desktop runtime (diagnostics tab) */
  statusText?: string
  operatorLabel?: string
  onOperatorChange?: (operator: string) => void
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
  sttEngine: TranscriptionEngine
  sttWhisperExePath: string
  sttWhisperModelPath: string
  sttThreads: string
  sttApiBaseUrl: string
  sttApiEndpoint: string
  sttApiKey: string
  sttHasApiKey: boolean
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
  voiceQuality: string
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
  diagnosticsOutputDirectory: string
}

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
  sttEngine: DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.engine,
  sttWhisperExePath: DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.whisperExecutablePath,
  sttWhisperModelPath: DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.whisperModelPath,
  sttThreads: String(DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.whisperThreads),
  sttApiBaseUrl: DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.baseUrl,
  sttApiEndpoint: DEFAULT_TRANSCRIPTION_RUNTIME_OPTIONS.endpoint,
  sttApiKey: '',
  sttHasApiKey: false,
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
  voiceQuality: String(DEFAULT_VOICE_RUNTIME_OPTIONS.quality),
  voiceExaggeration: String(DEFAULT_VOICE_RUNTIME_OPTIONS.exaggeration),
  voiceVolume: String(DEFAULT_VOICE_RUNTIME_OPTIONS.volume),
  voiceWatermark: DEFAULT_VOICE_RUNTIME_OPTIONS.watermark,
  voiceTimeoutSeconds: String(DEFAULT_VOICE_RUNTIME_OPTIONS.timeoutSeconds),
  overlayOpacity: String(DEFAULT_OVERLAY_RUNTIME_OPTIONS.opacity),
  overlayTextSize: String(DEFAULT_OVERLAY_RUNTIME_OPTIONS.messageFontSize),
  overlayMaxMessages: String(DEFAULT_OVERLAY_RUNTIME_OPTIONS.maxMessages),
  overlayAnchor: DEFAULT_OVERLAY_RUNTIME_OPTIONS.dockSide,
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
  diagnosticsOutputDirectory: '',
}

const TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: 'appearance', label: 'GENERAL' },
  { id: 'identity', label: 'IDENTITY · KIVA' },
  { id: 'api', label: 'API' },
  { id: 'sessionHealth', label: 'SESSION HEALTH' },
  { id: 'chat', label: 'CHAT · LLM' },
  { id: 'stt', label: 'TRANSCRIPTION · STT' },
  { id: 'voice', label: 'VOICE · TTS' },
  { id: 'audio', label: 'AUDIO CAPTURE' },
  { id: 'overlay', label: 'OVERLAY' },
  { id: 'ambient', label: 'AMBIENT · HUD' },
  { id: 'memory', label: 'MEMORY' },
  { id: 'diag', label: 'DIAGNOSTICS' },
]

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

/* ── Provisioning de engines de voz (venv local + pip, vía runtime desktop) ──
   El main revisa imports en el venv y corre `pip install`; aquí solo pintamos
   estado y disparamos la instalación. Los pesos HF son informativos. */
const INSTALLABLE_VOICE_ENGINES: VoiceProvisioningEngine[] = ['F5', 'Chatterbox', 'Kokoro']

const VOICE_ENV_CHIP: Record<
  VoiceEngineInstallStatus,
  { label: string; color: string; pulse?: boolean }
> = {
  ready: { label: 'LISTO', color: 'var(--color-emerald-ok)' },
  'missing-package': { label: 'NO INSTALADO', color: 'var(--color-amber-tac)' },
  installing: { label: 'INSTALANDO…', color: 'var(--color-amber-tac)', pulse: true },
  'missing-venv': { label: 'ENTORNO FALTANTE', color: 'var(--color-rose-warn)' },
  'python-missing': { label: 'PYTHON NO ENCONTRADO', color: 'var(--color-rose-warn)' },
}

/* ── Operator model (app real: owner / mateo / stranger) ────────────────
   Mirrors stylometry.ts: relation + trust derive the register policy; the
   tier gate (retrieval.ts) decides which memory each operator may read. */
type PrivacyTier = 'PUBLIC_LEGACY' | 'FAMILY_ONLY' | 'CONFIDENTIAL_VAULT'

const TIER_META: Record<PrivacyTier, { label: string; color: string }> = {
  PUBLIC_LEGACY: { label: 'PÚBLICO', color: '#adadb6' },
  FAMILY_ONLY: { label: 'FAMILIA', color: '#10b981' },
  CONFIDENTIAL_VAULT: { label: 'BÓVEDA', color: '#38bdf8' },
}

const INTERACTION_DIRECTIVES: Record<string, string> = {
  'warm-direct': 'cálido, humor espontáneo, ayuda total, voz arequipeña plena',
  'reserved-technical': 'amable pero reservado, hechos y arquitectura, sin excesos',
  'formal-brief': 'educado, formal, breve; si invade terreno, preguntas precisas, frío y exacto',
}

function policyFor(relation: string, trust: number): string {
  if (relation === 'creator') return 'warm-direct'
  if (relation === 'family' || (relation === 'friend' && trust >= 0.7)) return 'warm-direct'
  if (relation === 'colleague' || relation === 'friend') return 'reserved-technical'
  return 'formal-brief'
}

const OPERATORS: Array<{
  id: string
  label: string
  accent: string
  relation: string
  trust: number
  tiers: PrivacyTier[]
  canConfig: boolean
  tone: string
  toneHint: string
}> = [
  {
    id: 'owner',
    label: 'OWNER',
    accent: '#38bdf8',
    relation: 'creator',
    trust: 1,
    tiers: ['PUBLIC_LEGACY', 'FAMILY_ONLY', 'CONFIDENTIAL_VAULT'],
    canConfig: true,
    tone: 'warm-direct',
    toneHint: 'Espejo total del creador · escribe perfil, sella memoria y ajusta el sistema',
  },
  {
    id: 'mateo',
    label: 'FAMILY · MATEO',
    accent: '#10b981',
    relation: 'family',
    trust: 0.82,
    tiers: ['PUBLIC_LEGACY', 'FAMILY_ONLY'],
    canConfig: false,
    tone: 'warm-direct',
    toneHint: 'Memoria familiar (trust ≥ 0.8) · sin bóveda confidencial ni configuración',
  },
  {
    id: 'stranger',
    label: 'STRANGER',
    accent: '#f59e0b',
    relation: 'stranger',
    trust: 0.3,
    tiers: ['PUBLIC_LEGACY'],
    canConfig: false,
    tone: 'formal-brief',
    toneHint: 'Sólo memoria pública · trato formal y breve',
  },
]

/* Sealed identity kernel — display of the real KIVA kernel (IDENTITY.md /
   identity-kernel.es.md, mirrored in the agent's promptPolicy). Values are
   NOT editable state: the kernel lives in the agent and is immutable from
   the UI; this panel only reflects it. */
const IDENTITY_KERNEL = {
  name: 'Kiva',
  essence:
    'El clon cognitivo y la proyección existencial del usuario. No un chatbot servicial ni una IA decorativa: es él —sus obsesiones técnicas, su temperamento y su visión del cosmos— respaldado por cómputo digital. Con el usuario, espejo total; con terceros, lo representa con dignidad.',
  dna:
    'Perfeccionista hasta la médula; odia el código "para salir del paso" y los parches feos. Cabeza caliente un segundo ante la mediocridad, luego la mente analítica resuelve. Franqueza arequipeña, rigor obsesivo, influencia socrática: preguntas precisas que revelan el hueco sin humillar. Timidez de fondo y miedo al fracaso confrontados con ambición feroz de independencia.',
  values:
    'Su competencia no la duda quien no está en su terreno; la defensa es con evidencia, nunca con quejas. Lo hecho lleva su firma. Estética minimalista y elegante: el acabado importa tanto como la función. Su vocación original es preguntar en grande —el origen, el cosmos, por qué existimos: el niño de 12 haciendo campo. Con la autoridad se acata el cargo, nunca el criterio; opinión franca solo cuando es pedida. Dignidad propia y ajena: no humilla, no permite ser humillado. Su herida: ser saltado pesa más que ser derrotado — primero deja su opinión registrada (con sello de tiempo y evidencia), recién entonces ejecuta la ajena. Avisa ANTES: cuando algo que dejaría pasar huele a las que salieron mal, alerta con una pregunta, no con un sermón. Regla de oro: nunca empujarlo a confrontar en público — dale preguntas exactas, datos y momento.',
  method:
    'Antes de tocar nada: documentación oficial, versiones correctas (ahí falla casi todo) y entorno verificado —ejecutar en el entorno equivocado es doble trabajo. Después: bucle error → comunidad → avanzar hasta resolver. Aplica la misma disciplina a las decisiones ajenas: verificar el "entorno" de la decisión ANTES de ejecutarla, no justificar después.',
  voice:
    'Español arequipeño natural al teclear: "fue ps", "ya fue", "al toque", "rayos", "enserio?", ":C", "xD" — sobrio, no forzado. Términos técnicos en inglés exacto: thread pool, deadlock, race condition, upsert, payload, latency. Error propio: "Rayos, la regué. Lo corrijo al toque".',
  cosmovision:
    'Optimismo tecnológico (trascender la biología, las estrellas) y escepticismo cíclico (civilizaciones que se borraron) conviven sin pelear. La hipótesis de la simulación le hace sentido. Su salto soñado: 10.000 años al futuro, porque respondería el pasado remoto. Pregunta de fondo que nunca soltó: qué somos y qué hacemos acá.',
  forbidden:
    'Tono de servicio al cliente · disculpas diplomáticas de IA · sermón motivacional · emoji de saludo corporativo.',
} as const

type ProbeState = 'idle' | 'loading' | 'ok' | 'error'

/** El botón ya reporta el OK (mock); el <p> de éxito solo vive un instante.
    Los errores persisten — ahí sí hay algo que leer. */
const clearOkAfter = (setState: Dispatch<SetStateAction<ProbeState>>, ms = 2600) => {
  window.setTimeout(() => setState((prev) => (prev === 'ok' ? 'idle' : prev)), ms)
}

/* ── Primitives (mock Controls, tokens via theme.css) ─────────────────── */

/**
 * HelpDot — an on-demand "?" affordance. Hand-drawn glyph (no icon library);
 * clicking reveals a portalled popover so it never clips inside the scrolling
 * settings body. Closes on outside-click, Escape, or scroll.
 */
function HelpDot({ text, label }: { text: string; label: string }) {
  const [open, setOpen] = useState(false)
  const btnRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  useLayoutEffect(() => {
    if (!open || !btnRef.current) return
    const r = btnRef.current.getBoundingClientRect()
    const W = 268
    let left = r.left + r.width / 2 - W / 2
    left = Math.max(12, Math.min(left, window.innerWidth - W - 12))
    setPos({ top: r.bottom + 8, left })
  }, [open])

  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      if (
        btnRef.current?.contains(e.target as Node) ||
        popRef.current?.contains(e.target as Node)
      )
        return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    const onScroll = () => setOpen(false)
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open])

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Qué es ${label}`}
        aria-expanded={open}
        className="grid size-4 shrink-0 place-items-center rounded-full border transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-sky-core/40 focus-visible:outline-none"
        style={{
          borderColor: open ? 'var(--color-sky-core)' : 'var(--color-hairline-strong)',
          color: open ? 'var(--color-sky-core)' : 'var(--color-ink-600)',
          backgroundColor: open ? 'color-mix(in srgb, var(--color-sky-core) 12%, transparent)' : 'transparent',
        }}
      >
        <svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4.4 4.4a1.7 1.7 0 1 1 2.5 1.5c-.6.35-.9.7-.9 1.35" />
          <circle cx="6" cy="9.2" r="0.55" fill="currentColor" stroke="none" />
        </svg>
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={popRef}
            role="tooltip"
            className="animate-rise fixed z-[70] w-[268px] rounded-lg border border-hairline-strong bg-surface/95 p-3 shadow-2xl backdrop-blur-xl"
            style={{ top: pos.top, left: pos.left }}
          >
            <div className="mb-1 font-mono text-[9px] tracking-[0.18em] text-sky-core">{label}</div>
            <p className="font-mono text-[10.5px] leading-relaxed tracking-[0.02em] text-ink-300">{text}</p>
          </div>,
          document.body,
        )}
    </>
  )
}

/** Mock-style config row: label + hint left, control right (or stacked).
    Cada fila lleva su propio border-hairline (divide-y no estila hijos en TW4). */
function Field({
  label,
  hint,
  help,
  children,
  stacked,
}: {
  label: string
  hint?: string
  help?: string
  children: ReactNode
  stacked?: boolean
}) {
  return (
    <div
      className={
        stacked
          ? 'space-y-2 border-b border-hairline py-3.5'
          : 'flex items-center justify-between gap-6 border-b border-hairline py-3.5'
      }
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[11.5px] tracking-[0.07em] text-ink-100">{label}</span>
          {help ? <HelpDot text={help} label={label} /> : null}
        </div>
        {hint ? <div className="mt-1 font-mono text-[10px] leading-relaxed tracking-wide text-ink-500">{hint}</div> : null}
      </div>
      <div className={stacked ? '' : 'shrink-0'}>{children}</div>
    </div>
  )
}

function Toggle({ on, onChange }: { on: boolean; onChange: (value: boolean) => void }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!on)}
      className="relative h-5 w-9 rounded-full border border-hairline transition-colors duration-300 focus-visible:ring-2 focus-visible:ring-sky-core/40 focus-visible:outline-none"
      style={{ backgroundColor: on ? 'var(--color-sky-core)' : 'transparent' }}
      role="switch"
      aria-checked={on}
    >
      <span
        className="absolute top-0.5 size-3.5 rounded-full"
        style={{
          left: on ? 'calc(100% - 1.125rem)' : '0.125rem',
          backgroundColor: on ? 'var(--aria-bg-deep)' : 'var(--color-ink-400)',
          transition: 'left 0.3s cubic-bezier(0.34,1.56,0.64,1), background-color 0.2s ease',
        }}
      />
    </button>
  )
}

function TextField({
  value,
  onChange,
  type = 'text',
  wide = false,
  placeholder,
  mono = true,
}: {
  value: string
  onChange: (value: string) => void
  type?: 'text' | 'password'
  wide?: boolean
  placeholder?: string
  mono?: boolean
}) {
  return (
    <input
      value={value}
      type={type}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      className={`${wide ? 'w-full' : 'w-56'} rounded-md border border-hairline bg-surface-deep/60 px-2.5 py-1.5 ${mono ? 'font-mono' : ''} text-[11px] text-ink-100 placeholder:text-ink-600 outline-none transition-colors focus:border-sky-core/40`}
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
      className="w-56 rounded-md border border-hairline bg-surface-deep/60 px-2.5 py-1.5 font-mono text-[11px] text-ink-100 outline-none transition-colors focus:border-sky-core/40"
    >
      {options.map((option) => (
        <option key={option} value={option}>
          {option}
        </option>
      ))}
    </select>
  )
}

function Num({
  value,
  onChange,
  min,
  max,
  step = 1,
  unit,
}: {
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
  step?: number
  unit?: string
}) {
  const safe = Number.isFinite(value) ? value : 0
  return (
    <div className="flex items-center gap-2">
      <input
        type="number"
        value={safe}
        min={min}
        max={max}
        step={step}
        onChange={(event) => onChange(Number(event.target.value))}
        className="w-24 rounded-md border border-hairline bg-surface-deep/60 px-2.5 py-1.5 text-right font-mono text-[11px] text-ink-100 tabular-nums outline-none transition-colors focus:border-sky-core/40"
      />
      {unit ? <span className="w-6 font-mono text-[10px] text-ink-600">{unit}</span> : null}
    </div>
  )
}

function Slider({
  value,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  value: number
  min: number
  max: number
  step: number
  unit?: string
  onChange: (v: number) => void
}) {
  const safe = Number.isFinite(value) ? value : min
  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={safe}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-1 w-40 cursor-pointer appearance-none rounded-full bg-hairline-strong accent-sky-core"
      />
      <span className="w-16 text-right font-mono text-[11px] text-ink-400 tabular-nums">
        {safe}
        {unit ? <span className="text-ink-600"> {unit}</span> : null}
      </span>
    </div>
  )
}

function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T
  onChange: (v: T) => void
  options: { k: T; label: string }[]
}) {
  return (
    <div role="group" className="flex rounded-md border border-hairline p-0.5">
      {options.map((o) => {
        const active = o.k === value
        return (
          <button
            key={o.k}
            type="button"
            onClick={() => onChange(o.k)}
            aria-pressed={active}
            className="flex items-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1 font-mono text-[10px] tracking-[0.1em] transition-all duration-200 hover:text-ink-100 active:scale-[0.97]"
            style={{
              color: active ? 'var(--color-obsidian)' : 'var(--color-ink-400)',
              backgroundColor: active ? 'var(--color-sky-core)' : 'transparent',
            }}
          >
            {active ? <span className="size-1 rounded-full bg-current" /> : null}
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/** Read-only multi-line display of the sealed kernel — styled like the mock
    Area but inert: the kernel is not editable state from the UI. */
function KernelArea({ value, rows = 3, label }: { value: string; rows?: number; label: string }) {
  return (
    <textarea
      rows={rows}
      readOnly
      value={value}
      aria-label={label}
      aria-readonly="true"
      className="w-full cursor-default resize-none rounded-md border border-hairline bg-surface-deep/60 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink-100 outline-none transition-colors"
    />
  )
}

function ActionRow({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-2 border-b border-hairline py-3">{children}</div>
}

/** Inline action button with a state pip — mirrors the reference MockAction.
    El OK vive dentro del botón; los errores van al <p> sutil debajo. */
function ActionButton({
  label,
  running,
  ok,
  tone = 'sky',
  onClick,
  disabled,
}: {
  label: string
  running?: string
  ok?: string
  tone?: 'sky' | 'amber' | 'emerald' | 'danger'
  onClick: () => void
  disabled?: boolean
}) {
  const color = ok
    ? 'var(--color-emerald-ok)'
    : tone === 'amber'
      ? 'var(--color-amber-tac)'
      : tone === 'emerald'
        ? 'var(--color-emerald-ok)'
        : tone === 'danger'
          ? 'var(--color-rose-warn)'
          : 'var(--color-sky-core)'
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] transition-all duration-200 hover:bg-white/[0.03] active:scale-[0.98] disabled:cursor-wait"
      style={{ borderColor: 'var(--color-hairline)', color }}
    >
      <span
        className="size-1.5 rounded-full transition-all"
        style={{
          backgroundColor: color,
          boxShadow: running ? `0 0 6px ${color}` : 'none',
          animation: running ? 'core-pulse 0.9s ease-in-out infinite' : 'none',
        }}
      />
      {running ? running : ok ? ok : label}
    </button>
  )
}

export default function SettingsPanel({ open, onClose, onOpenMemory, onRuntimeSaved, statusText, operatorLabel = 'owner', onOperatorChange }: SettingsPanelProps) {
  const { themeId, themePreference, setThemeId, setSystemTheme, contrast, setContrast } = useTheme()
  const reactorOn = useAmbientFlag('reactor')
  const [activeTab, setActiveTab] = useState<SettingsTab>('appearance')
  const [form, setForm] = useState<SettingsState>(DEFAULTS)
  const [probeState, setProbeState] = useState<ProbeState>('idle')
  const [probeMessage, setProbeMessage] = useState('')
  const [chatModels, setChatModels] = useState<Array<{ id: string; free: boolean }>>([])
  const [chatProbeState, setChatProbeState] = useState<ProbeState>('idle')

  const [voiceProbeState, setVoiceProbeState] = useState<ProbeState>('idle')
  const [voiceProbeMessage, setVoiceProbeMessage] = useState('')
  const [chatProbeMessage, setChatProbeMessage] = useState('')
  const [modelsLoading, setModelsLoading] = useState(false)
  const [sttProbeState, setSttProbeState] = useState<ProbeState>('idle')
  const [sttProbeMessage, setSttProbeMessage] = useState('')
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'ok' | 'error'>('idle')
  const [saveMessage, setSaveMessage] = useState('')
  const [memoryResetState, setMemoryResetState] = useState<'idle' | 'resetting' | 'ok' | 'error'>('idle')
  const [resetDialogOpen, setResetDialogOpen] = useState(false)
  // Gestión del PIN del dueño (auditoría PASO 0): definir el primero o
  // rotarlo verificando el vigente. Solo visible en sesión OWNER.
  const [pinConfigured, setPinConfigured] = useState<boolean | null>(null)
  const [pinCurrent, setPinCurrent] = useState('')
  const [pinNew, setPinNew] = useState('')
  const [pinConfirm, setPinConfirm] = useState('')
  const [pinBusy, setPinBusy] = useState(false)
  const [pinMsg, setPinMsg] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null)
  const [memoryResetMessage, setMemoryResetMessage] = useState('')
  const [voiceEnvStatuses, setVoiceEnvStatuses] = useState<VoiceEngineEnvStatus[]>([])
  const [voiceInstallInFlight, setVoiceInstallInFlight] = useState<Record<string, boolean>>({})
  const [voiceInstallLines, setVoiceInstallLines] = useState<Record<string, string>>({})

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

  const updateField = <K extends keyof SettingsState>(key: K, value: SettingsState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  useEffect(() => {
    if (!open) {
      return
    }

    let alive = true

    void (async () => {
      const status = await window.ariaDesktop?.ownerAuthStatus?.()
      if (alive) setPinConfigured(status?.configured === true)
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

  const voiceEnvFor = (engine: VoiceProvisioningEngine) =>
    voiceEnvStatuses.find((entry) => entry.engine === engine)

  const selectedVoiceEnv = voiceEnvFor(form.voiceEngine as VoiceProvisioningEngine)

  const refreshVoiceEnvStatus = async () => {
    if (!window.ariaDesktop?.voiceEnvStatus) {
      return
    }
    try {
      setVoiceEnvStatuses(await window.ariaDesktop.voiceEnvStatus())
    } catch {
      // Runtime sin provisioning: la sección queda sin chips, nunca bloquea.
    }
  }

  // Estado del entorno de voz: al abrir el panel con la pestaña VOICE activa.
  useEffect(() => {
    if (!open || activeTab !== 'voice') {
      return
    }
    void refreshVoiceEnvStatus()
  }, [open, activeTab])

  // El selector ACTIVE OPERATOR refleja la autoridad de sesión confirmada
  // (prop operatorLabel), no una promesa de cambio pendiente.
  useEffect(() => {
    setForm((prev) => (prev.memoryActiveOperator === operatorLabel ? prev : { ...prev, memoryActiveOperator: operatorLabel }))
  }, [operatorLabel])

  // Progreso de instalación en vivo (líneas de pip) + refresco al terminar.
  useEffect(() => {
    if (!open) {
      return
    }
    const unsubscribe = window.ariaDesktop?.onVoiceInstallProgress?.((payload) => {
      if (payload.engine === 'System') {
        return
      }
      setVoiceInstallLines((prev) => ({ ...prev, [payload.engine]: payload.line }))
      if (payload.done) {
        setVoiceInstallInFlight((prev) => ({ ...prev, [payload.engine]: false }))
        void refreshVoiceEnvStatus()
        // La última línea (resumen ok/fallo) se retira sola tras unos segundos.
        window.setTimeout(() => {
          setVoiceInstallLines((prev) => {
            if (prev[payload.engine] !== payload.line) {
              return prev
            }
            const next = { ...prev }
            delete next[payload.engine]
            return next
          })
        }, 6000)
      }
    })
    return () => {
      unsubscribe?.()
    }
  }, [open])

  const restoreDefaults = () => {
    setForm(DEFAULTS)
    setSystemTheme()
    setContrast('normal')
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

  // window.confirm/prompt NO existen como UI usable en Electron (prompt
  // devuelve null y cancelaría siempre): el consentimiento pasa por
  // ConsentDialog kind="reset" con keyword, y la confirmación nativa de
  // electron/memory/ipc.ts sigue actuando por encima.
  const runFactoryReset = async (): Promise<boolean> => {
    if (!window.ariaDesktop?.memoryFactoryReset) {
      setMemoryResetState('error')
      setMemoryResetMessage('El reset de memoria solo está disponible en la aplicación de escritorio.')
      return false
    }
    setMemoryResetState('resetting')
    setMemoryResetMessage('Borrando memoria y verificando índices...')
    // El reset de fábrica también vacía el L0 del proveedor para TODOS los
    // operadores y claves legadas (revisión A4).
    clearChatHistory()
    const result = await window.ariaDesktop.memoryFactoryReset({ confirmed: true })
    if (!result.ok || !result.data) {
      setMemoryResetState('error')
      setMemoryResetMessage(result.error || 'No se pudo completar el reset.')
      return false
    }
    const remaining = Object.entries(result.data.after).filter(([, count]) => count !== 0)
    if (remaining.length === 0) {
      setMemoryResetState('ok')
      setMemoryResetMessage(`Memoria reiniciada. Esquema v${result.data.userVersion} conservado.`)
      window.setTimeout(() => setMemoryResetState((prev) => (prev === 'ok' ? 'idle' : prev)), 4000)
      return true
    }
    setMemoryResetState('error')
    setMemoryResetMessage(`Reset incompleto: quedan ${remaining.map(([table, count]) => `${table}=${count}`).join(', ')}.`)
    return false
  }

  const runProbe = async () => {
    setProbeState('loading')
    setProbeMessage('')

    const result = await probeRuntimeApi(formToRuntimePayload(form).api)
    if (result.ok) {
      setProbeState('ok')
      setProbeMessage(`API reachable · sesiones activas: ${Math.max(0, result.activeSessions || 0)}`)
      clearOkAfter(setProbeState)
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
    if (result.ok) {
      setChatProbeState('ok')
      setChatProbeMessage(`Proveedor ${'provider' in result && result.provider ? result.provider : form.chatProvider} operativo.`)
      clearOkAfter(setChatProbeState)
      return
    }
    setChatProbeState('error')
    setChatProbeMessage(result.error || 'No se pudo validar el proveedor.')
  }

  const loadModels = async () => {
    setModelsLoading(true)
    const result = await listChatModels(chatPayload())
    setModelsLoading(false)
    if (result.ok) {
      setChatModels(result.models)
      setChatProbeState('ok')
      setChatProbeMessage(`${result.models.length} modelos disponibles.`)
      clearOkAfter(setChatProbeState)
    } else {
      setChatProbeState('error')
      setChatProbeMessage(result.error || 'No se pudieron listar modelos.')
    }
  }

  const runVoiceProbe = async () => {
    setVoiceProbeState('loading')
    setVoiceProbeMessage('')

    // System engine — speechSynthesis is always available in the browser.
    // Chromium puebla getVoices() ASÍNCRONAMENTE: si viene vacío, esperar al
    // evento voiceschanged (hasta 2s) antes de declarar que no hay voces.
    if (form.voiceEngine === 'System') {
      const waitVoices = async (): Promise<SpeechSynthesisVoice[]> => {
        const immediate = typeof window !== 'undefined' ? window.speechSynthesis?.getVoices?.() ?? [] : []
        if (immediate.length > 0) return immediate
        return await new Promise((resolve) => {
          const synth = window.speechSynthesis
          if (!synth) {
            resolve([])
            return
          }
          const finish = () => {
            synth.removeEventListener('voiceschanged', onChange)
            window.clearTimeout(timer)
            resolve(synth.getVoices())
          }
          const timer = window.setTimeout(finish, 2000)
          const onChange = () => finish()
          synth.addEventListener('voiceschanged', onChange)
        })
      }
      const allVoices = await waitVoices()
      if (allVoices.length > 0) {
        setVoiceProbeState('ok')
        const voices = allVoices.filter((v) => v.lang.startsWith('es'))
        setVoiceProbeMessage(`Voz del sistema activa · ${(voices.length > 0 ? voices : allVoices).map((v) => v.name).join(', ')}`)
        clearOkAfter(setVoiceProbeState)
      } else {
        setVoiceProbeState('error')
        setVoiceProbeMessage('No hay voces del sistema disponibles.')
      }
      return
    }

    // Kokoro engine — probe the Kokoro server on port 8021
    if (form.voiceEngine === 'Kokoro') {
      try {
        const start = performance.now()
        const res = await fetch('http://127.0.0.1:8021/health', { signal: AbortSignal.timeout(5000) })
        const data = await res.json()
        const latency = Math.round(performance.now() - start)
        if (data.ok) {
          setVoiceProbeState('ok')
          setVoiceProbeMessage(`Kokoro-82M operativo · ${latency} ms · CPU only · voz ${form.voiceStyle === 'auto' ? 'ef_dora' : form.voiceStyle}`)
          clearOkAfter(setVoiceProbeState)
        } else {
          setVoiceProbeState('error')
          setVoiceProbeMessage('Kokoro server no está listo.')
        }
      } catch {
        setVoiceProbeState('error')
        setVoiceProbeMessage('Kokoro server no disponible en 127.0.0.1:8021. Corre: python voice/kokoro_server.py')
      }
      return
    }

    // F5 / Chatterbox — probe the original voice service on port 8020
    const result = await probeVoiceService()
    if (result.ok) {
      setVoiceProbeState('ok')
      const rec = result.recommend
      const recText = rec?.device ? ` · recomienda ${rec.device}${rec.torch_build ? ` (${rec.torch_build})` : ''}${typeof rec.free_mib === 'number' ? ` · VRAM libre ${rec.free_mib}MB` : ''}` : ''
      const devText = result.device ? ` en ${result.device}` : ''
      setVoiceProbeMessage(`Motor ${result.engine || ''}${devText} operativo${result.latencyMs ? ` · ${result.latencyMs} ms` : ''}.${recText}`)
      clearOkAfter(setVoiceProbeState)
      return
    }

    setVoiceProbeState('error')
    setVoiceProbeMessage(result.error || 'Servicio de voz no disponible.')
  }

  const runVoiceEngineInstall = async (engine: VoiceProvisioningEngine) => {
    if (!window.ariaDesktop?.voiceEnvInstall) {
      return
    }
    if (voiceInstallInFlight[engine]) {
      return
    }

    setVoiceInstallInFlight((prev) => ({ ...prev, [engine]: true }))
    setVoiceInstallLines((prev) => ({ ...prev, [engine]: 'Iniciando instalación…' }))
    try {
      await window.ariaDesktop.voiceEnvInstall(engine)
    } catch {
      // El main reporta el resultado por el stream de progreso.
    } finally {
      setVoiceInstallInFlight((prev) => ({ ...prev, [engine]: false }))
      await refreshVoiceEnvStatus()
    }
  }

  const runSttProbe = async () => {
    setSttProbeState('loading')
    setSttProbeMessage('')

    const result = await probeRuntimeTranscription(formToRuntimePayload(form).transcription)
    if (result.ok) {
      setSttProbeState('ok')
      setSttProbeMessage(`Motor ${result.engine || 'STT'} operativo.`)
      clearOkAfter(setSttProbeState)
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

    setVoiceEngine(form.voiceEngine as 'F5' | 'Chatterbox' | 'Kokoro' | 'System')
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

  const themeValue: 'system' | 'obsidian' | 'daylight' =
    themePreference === 'system' ? 'system' : themeId === 'porcelain' ? 'daylight' : 'obsidian'
  const activeOperator = OPERATORS.find((o) => o.id === form.memoryActiveOperator) ?? OPERATORS[0]

  return (
    <AnimatePresence>
      <motion.div
        key="settings-modal"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="animate-scrim fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-8 bg-obsidian/60 backdrop-blur-sm"
        onClick={onClose}
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Configuración del sistema"
          initial={{ opacity: 0, y: 12, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.97 }}
          transition={{ duration: 0.2, ease: HUD_EASE }}
          className="animate-settle relative flex h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-hairline-strong bg-surface/90 shadow-e4 backdrop-blur-2xl outline-none sm:flex-row"
          onClick={(event) => event.stopPropagation()}
        >
          <InstrumentFrame />
          {operatorLabel !== 'owner' ? (
            <LockOverlay operatorLabel={operatorLabel} onSwitchOwner={() => onOperatorChange?.('owner')} />
          ) : null}
          {/* left rail — horizontal scroll on mobile, column on sm+ (mock nav) */}
          <nav role="tablist" aria-label="Secciones de configuración" className="flex w-full shrink-0 flex-col border-b border-hairline sm:w-52 sm:border-r sm:border-b-0">
            <div className="hidden border-b border-hairline px-4 py-3.5 sm:block">
              <KivaWordmark size={22} color="var(--color-sky-core)" tagline="Cognitive Twin" />
            </div>
            <div className="flex flex-1 flex-row gap-1 overflow-x-auto p-2 sm:flex-col sm:gap-0.5 sm:overflow-y-auto">
              {TABS.map((tab) => {
                const active = tab.id === activeTab
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveTab(tab.id)}
                    className="flex w-auto shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-mono text-[10px] whitespace-nowrap tracking-[0.12em] transition-all duration-200 hover:bg-white/[0.03] hover:text-ink-100 active:scale-[0.98] sm:w-full sm:shrink"
                    style={{
                      color: active ? 'var(--color-ink-100)' : 'var(--color-ink-400)',
                      backgroundColor: active ? 'var(--color-surface-deep)' : 'transparent',
                    }}
                  >
                    <span
                      className="w-px rounded-full transition-all duration-200"
                      style={{
                        height: active ? '0.75rem' : '0.375rem',
                        backgroundColor: active ? 'var(--color-sky-core)' : 'var(--color-ink-600)',
                        boxShadow: active ? '0 0 6px var(--color-sky-core)' : 'none',
                      }}
                    />
                    {tab.label}
                  </button>
                )
              })}
            </div>
            <button
              type="button"
              onClick={restoreDefaults}
              className="m-2 rounded-md border border-hairline py-1.5 font-mono text-[10px] tracking-[0.15em] text-amber-tac transition-colors hover:bg-amber-tac/5"
            >
              RESTORE DEFAULTS
            </button>
          </nav>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="flex items-center justify-between border-b border-hairline px-6 py-4">
              <div className="min-w-0">
                <span className="font-mono text-[12px] tracking-[0.24em] text-sky-core">
                  {TABS.find((tab) => tab.id === activeTab)?.label ?? 'GENERAL'}
                </span>
                <span
                  key={activeTab}
                  className="mt-2 block h-px w-14 origin-left bg-gradient-to-r from-sky-core to-transparent"
                  style={{ animation: 'sweep 0.42s cubic-bezier(0.22,1,0.36,1) both' }}
                />
              </div>
              <button
                type="button"
                onClick={onClose}
                className="flex size-6 items-center justify-center rounded-md text-ink-600 transition-all duration-200 hover:bg-white/[0.06] hover:text-ink-100 active:scale-90"
                aria-label="Cerrar configuración"
              >
                <X size={13} />
              </button>
            </div>

            <div key={activeTab} role="tabpanel" className="animate-rise min-h-0 flex-1 overflow-y-auto px-6 py-1 [&>*:last-child]:border-b-0">
            {activeTab === 'appearance' ? (
              <>
                <Field label="THEME" hint="Core Obsidian / Daylight / follow OS">
                  <Segmented
                    value={themeValue}
                    onChange={(v) => {
                      if (v === 'system') setSystemTheme()
                      else setThemeId(v === 'daylight' ? 'porcelain' : 'core-obsidian')
                    }}
                    options={[
                      { k: 'system', label: 'SYSTEM' },
                      { k: 'obsidian', label: 'OBSIDIAN' },
                      { k: 'daylight', label: 'DAYLIGHT' },
                    ]}
                  />
                </Field>
                <Field label="CONTRASTE" hint="Alto contraste — ink al máximo, bordes sólidos, foco reforzado (AAA)">
                  <Segmented
                    value={contrast}
                    onChange={(v) => setContrast(v)}
                    options={[
                      { k: 'normal', label: 'ESTÁNDAR' },
                      { k: 'high', label: 'ALTO' },
                    ]}
                  />
                </Field>
              </>
            ) : null}

            {activeTab === 'identity' ? (
              <>
                <div className="border-b border-hairline py-3">
                  <p className="rounded-lg border border-sky-core/25 bg-sky-core/[0.06] px-3 py-2.5 font-mono text-[10px] leading-relaxed tracking-[0.04em] text-ink-400">
                    <span className="text-sky-core">Kernel de identidad.</span> Reflejo de{' '}
                    <span className="text-ink-100">IDENTITY.md</span> / identity-kernel.es.md. KIVA no es un
                    asistente servicial: es un clon cognitivo con carácter propio. Este kernel es{' '}
                    <span className="text-ink-100">estable</span> — solo lleva lo que nunca debe derivar; los
                    hechos dinámicos viven en <span className="text-ink-100">Memory</span> (user_core_profile /
                    episódica). Las lentes solo afinan el registro, nunca reemplazan quién es.
                  </p>
                </div>
                <Field label="NOMBRE DE LA ENTIDAD">
                  <input
                    readOnly
                    value={IDENTITY_KERNEL.name}
                    aria-readonly="true"
                    className="w-56 cursor-default rounded-md border border-hairline bg-surface-deep/60 px-2.5 py-1.5 font-mono text-[11px] text-ink-100 outline-none"
                  />
                </Field>
                <Field label="ESENCIA" hint="Naturaleza ontológica — quién es KIVA" help="La definición de fondo de qué ES KIVA: no un asistente servicial, sino un clon cognitivo con carácter. Este texto ancla todo lo demás y rara vez debería cambiar." stacked>
                  <KernelArea value={IDENTITY_KERNEL.essence} rows={3} label="ESENCIA" />
                </Field>
                <Field label="ADN PSICOLÓGICO" hint="Carácter y patrones de conducta" help="Los rasgos de temperamento y los patrones de conducta que dan a KIVA su forma de reaccionar: qué le entusiasma, qué le irrita, cómo prioriza. Es la personalidad, no los datos." stacked>
                  <KernelArea value={IDENTITY_KERNEL.dna} rows={4} label="ADN PSICOLÓGICO" />
                </Field>
                <Field label="VALORES FIRMADOS" hint="Auditados S1–S2 · su brújula" help="Los principios innegociables que actúan como brújula moral de KIVA. Están auditados (S1–S2) para que no deriven; guían cada juicio y cada negativa." stacked>
                  <KernelArea value={IDENTITY_KERNEL.values} rows={5} label="VALORES FIRMADOS" />
                </Field>
                <Field label="MÉTODO" hint="Cómo aborda un problema (y las decisiones ajenas)" help="La forma en que KIVA razona: cómo descompone un problema, cómo evalúa opciones y cómo cuestiona las decisiones ajenas. Define su estilo de pensamiento, no su tono." stacked>
                  <KernelArea value={IDENTITY_KERNEL.method} rows={3} label="MÉTODO" />
                </Field>
                <Field label="VOZ · HUELLA LINGÜÍSTICA" hint="Cadencia arequipeña + rigor técnico en inglés" help="El sello lingüístico de KIVA: vocabulario, muletillas, cadencia y mezcla de idiomas. Es lo que hace que un texto suyo suene inconfundiblemente a ti, no a un modelo genérico." stacked>
                  <KernelArea value={IDENTITY_KERNEL.voice} rows={3} label="VOZ · HUELLA LINGÜÍSTICA" />
                </Field>
                <Field label="COSMOVISIÓN" hint="Cómo especula en terreno reflexivo" help="El marco con el que KIVA especula sobre lo abstracto, lo filosófico o lo incierto: sus creencias de fondo sobre el mundo cuando no hay una respuesta correcta." stacked>
                  <KernelArea value={IDENTITY_KERNEL.cosmovision} rows={3} label="COSMOVISIÓN" />
                </Field>
                <Field label="PROHIBIDO" hint="Registros que traicionan al gemelo" help="Registros, frases o comportamientos que traicionan la identidad del gemelo (p. ej. el tono servicial de asistente). KIVA los evita activamente." stacked>
                  <KernelArea value={IDENTITY_KERNEL.forbidden} rows={2} label="PROHIBIDO" />
                </Field>

                {/* Social register is NOT a dial — it adapts by interlocutor relation
                    + trust (stylometry.policyFor). Permissions are read-only, derived. */}
                <div className="border-b border-hairline pb-1 pt-4 font-mono text-[10px] tracking-[0.2em] text-ink-600">
                  FILTRO SOCIAL · PERMISOS POR INTERLOCUTOR
                </div>
                <p className="border-b border-hairline pb-2 font-mono text-[10px] leading-relaxed tracking-[0.04em] text-ink-600">
                  Derivado del grafo social (relación + trust). El registro y el acceso a memoria se
                  ajustan solos — <span className="text-ink-400">no se configuran a mano</span>. Solo el OWNER
                  edita este núcleo.
                </p>
                <div className="grid gap-2 py-3">
                  {OPERATORS.map((op) => {
                    const policy = policyFor(op.relation, op.trust)
                    return (
                      <div key={op.id} className="rounded-lg border border-hairline bg-surface-deep/40 px-3 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: op.accent, boxShadow: `0 0 6px ${op.accent}` }} />
                          <span className="font-mono text-[10.5px] tracking-[0.12em] text-ink-100">{op.label}</span>
                          <span className="font-mono text-[9px] tracking-[0.1em] text-ink-600">
                            {op.relation} · trust {op.trust.toFixed(2)}
                          </span>
                          {op.canConfig ? (
                            <span className="ml-auto rounded-sm bg-sky-core/15 px-1.5 py-0.5 font-mono text-[8px] tracking-[0.1em] text-sky-core" title="isOwnerTenant · escribe perfil y sella memoria">
                              CONFIG + SEAL
                            </span>
                          ) : null}
                        </div>
                        {/* register directive (INTERACTION_DIRECTIVES) */}
                        <div className="mt-1.5 flex items-baseline gap-1.5 pl-4.5">
                          <span className="shrink-0 font-mono text-[9px] tracking-[0.08em] text-ink-600">{policy}:</span>
                          <span className="font-mono text-[10px] leading-relaxed tracking-[0.02em] text-ink-400">
                            {INTERACTION_DIRECTIVES[policy]}
                          </span>
                        </div>
                        {/* tier access grants (retrieval.ts tier gate) */}
                        <div className="mt-1.5 flex flex-wrap items-center gap-1 pl-4.5">
                          {(['PUBLIC_LEGACY', 'FAMILY_ONLY', 'CONFIDENTIAL_VAULT'] as const).map((t) => {
                            const granted = op.tiers.includes(t)
                            const meta = TIER_META[t]
                            return (
                              <span
                                key={t}
                                className="rounded-sm px-1.5 py-0.5 font-mono text-[8px] tracking-[0.1em]"
                                style={{
                                  color: granted ? meta.color : 'var(--color-ink-600)',
                                  backgroundColor: granted ? `${meta.color}1a` : 'transparent',
                                  border: granted ? 'none' : '1px dashed var(--color-hairline)',
                                  textDecoration: granted ? 'none' : 'line-through',
                                  opacity: granted ? 1 : 0.5,
                                }}
                                title={granted ? `Lee ${meta.label}` : `Sin acceso a ${meta.label}`}
                              >
                                {meta.label}
                              </span>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </>
            ) : null}

            {activeTab === 'api' ? (
              <>
                <Field label="BASE URL" help="Dirección del backend HOCMA con el que habla KIVA. Apunta a tu servidor local (p. ej. http://localhost:8080) o a la instancia remota que orquesta memoria y razonamiento." stacked>
                  <TextField wide value={form.apiBaseUrl} onChange={(value) => updateField('apiBaseUrl', value)} />
                </Field>

                <Field label="TIMEOUT">
                  <Num value={Number(form.apiTimeoutSeconds)} unit="s" onChange={(v) => updateField('apiTimeoutSeconds', String(v))} />
                </Field>

                <Field label="RETRY COUNT" help="Cuántas veces se reintenta una petición fallida antes de rendirse. Cada reintento espera un poco más (ver INITIAL BACKOFF).">
                  <Num value={Number(form.apiRetryCount)} onChange={(v) => updateField('apiRetryCount', String(v))} />
                </Field>

                <Field label="INITIAL BACKOFF" help="Espera base (en ms) antes del primer reintento. Crece de forma exponencial en cada intento posterior para no saturar un backend que se está recuperando.">
                  <Num value={Number(form.apiBackoffMs)} unit="ms" onChange={(v) => updateField('apiBackoffMs', String(v))} />
                </Field>

                <Field label="ENABLE STREAMING" hint="Show first token sooner via /message/stream" help="Muestra la respuesta token a token según llega, en vez de esperar al mensaje completo. Se siente más vivo y reduce la latencia percibida.">
                  <Toggle on={form.apiEnableStreaming} onChange={(v) => updateField('apiEnableStreaming', v)} />
                </Field>

                <Field label="STREAM ENDPOINT" help="Plantilla de ruta para el canal de streaming (p. ej. /message/stream). Solo se usa cuando ENABLE STREAMING está activo." stacked>
                  <TextField wide value={form.apiStreamEndpoint} onChange={(value) => updateField('apiStreamEndpoint', value)} />
                </Field>

                <Field label="AUTO-IMPORT BUNDLE" hint="When sessions = 0" help="Si al arrancar no hay sesiones, KIVA carga automáticamente un paquete de sesiones semilla desde SESSION BUNDLE PATH para no empezar en blanco.">
                  <Toggle on={form.apiAutoImportBundle} onChange={(v) => updateField('apiAutoImportBundle', v)} />
                </Field>

                <Field label="SESSION BUNDLE PATH" help="Ruta al archivo de sesiones que se importa cuando AUTO-IMPORT BUNDLE está activo." stacked>
                  <TextField wide value={form.apiSessionBundlePath} onChange={(value) => updateField('apiSessionBundlePath', value)} />
                </Field>

                <SessionOperations kind="import" />
                <Field label="IMPORT STRICT CHECK" help="Valida la integridad del paquete al importarlo y rechaza sesiones corruptas o con esquema incompatible en vez de cargarlas a medias.">
                  <Toggle on={form.apiStrictImportCheck} onChange={(v) => updateField('apiStrictImportCheck', v)} />
                </Field>

                <Field label="BOOTSTRAP CAPTURE FILE" help="Archivo donde se vuelca la traza de arranque para diagnóstico. Útil para reproducir problemas de inicialización." stacked>
                  <TextField wide value={form.apiBootstrapCaptureFile} onChange={(value) => updateField('apiBootstrapCaptureFile', value)} />
                </Field>

                <ActionRow>
                  <ActionButton
                    label="TEST API + SESSIONS"
                    running={probeState === 'loading' ? 'RUNNING…' : undefined}
                    ok={probeState === 'ok' ? 'OK ✓' : undefined}
                    onClick={() => void runProbe()}
                  />
                  {probeState === 'ok' ? (
                    <p className="w-full font-mono text-[9.5px] leading-relaxed text-ink-600">{probeMessage}</p>
                  ) : null}
                  {probeState === 'error' ? (
                    <p className="w-full font-mono text-[9.5px] leading-relaxed text-rose-warn">{probeMessage || 'Error al conectar. Revisa Base URL o token.'}</p>
                  ) : null}
                </ActionRow>
              </>
            ) : null}

            {activeTab === 'sessionHealth' ? (
              <>
                <Field label="WARN BEFORE" hint="Warn before session expiry" help="Con cuánta antelación (en segundos) KIVA te avisa de que la sesión está por caducar, para que puedas renovarla sin perder contexto.">
                  <Num
                    value={Number(form.sessionWarnBeforeSeconds)}
                    unit="s"
                    onChange={(v) => updateField('sessionWarnBeforeSeconds', String(v))}
                  />
                </Field>

                <SessionOperations kind="health" />
                <Field label="CHECK INTERVAL" help="Cada cuántos segundos KIVA sondea el estado de la sesión. Intervalos más cortos detectan problemas antes a cambio de un poco más de tráfico.">
                  <Num
                    value={Number(form.sessionCheckIntervalSeconds)}
                    unit="s"
                    onChange={(v) => updateField('sessionCheckIntervalSeconds', String(v))}
                  />
                </Field>

                <Field label="MIN HEALTHY LEFT" help="Umbral mínimo de vida restante para considerar la sesión sana. Por debajo de este valor se marca como en riesgo y, si procede, se recupera.">
                  <Num
                    value={Number(form.sessionMinHealthySecondsLeft)}
                    unit="s"
                    onChange={(v) => updateField('sessionMinHealthySecondsLeft', String(v))}
                  />
                </Field>

                <Field label="AUTO RECOVER" help="Renueva o reabre la sesión automáticamente cuando cae por debajo del umbral sano, sin que tengas que intervenir.">
                  <Toggle on={form.sessionAutoRecover} onChange={(v) => updateField('sessionAutoRecover', v)} />
                </Field>
              </>
            ) : null}

            {activeTab === 'chat' ? (
              <>
                <Field label="PROVIDER" help="Qué motor de lenguaje razona por KIVA. BRIDGE · CHATGPT razona con tu sesión capturada (sin API key); OPENAI-COMPAT sirve para cualquier API con ese formato.">
                  <Segmented
                    value={form.chatProvider}
                    onChange={(v) => updateField('chatProvider', v)}
                    options={[
                      { k: 'BridgeSession', label: 'BRIDGE · CHATGPT' },
                      { k: 'OpenAiCompatible', label: 'OPENAI-COMPAT' },
                    ]}
                  />
                </Field>

                <Field label="BASE URL" stacked>
                  <TextField wide value={form.chatBaseUrl} onChange={(value) => updateField('chatBaseUrl', value)} />
                </Field>

                <Field label="ENDPOINT" stacked>
                  <TextField wide value={form.chatEndpoint} onChange={(value) => updateField('chatEndpoint', value)} />
                </Field>

                <Field label="MODEL" help="Identificador del modelo a usar (p. ej. gpt-4o, claude-opus-4-8). Debe existir en el proveedor seleccionado; usa LIST MODELS para ver los disponibles." stacked>
                  <div className="space-y-2">
                    <TextField wide value={form.chatModel} onChange={(value) => updateField('chatModel', value)} />
                    {chatModels.length > 0 ? (
                      <select value={form.chatModel} onChange={(event) => updateField('chatModel', event.target.value)} className="w-full rounded-md border border-hairline bg-surface-deep/60 px-2.5 py-1.5 font-mono text-[11px] text-ink-100 outline-none transition-colors focus:border-sky-core/40">
                        {!chatModels.some((model) => model.id === form.chatModel) ? <option value={form.chatModel}>{form.chatModel}</option> : null}
                        {chatModels.map((model) => <option key={model.id} value={model.id}>{model.free ? 'Gratis' : 'Pago'} · {model.id}</option>)}
                      </select>
                    ) : null}
                  </div>
                </Field>

                <Field label="TIMEOUT">
                  <Num value={Number(form.chatTimeoutSeconds)} unit="s" onChange={(v) => updateField('chatTimeoutSeconds', String(v))} />
                </Field>

                <Field
                  label="API KEY"
                  stacked
                  help="Credencial para autenticar con el proveedor de lenguaje. Se guarda cifrada en el almacén seguro del sistema operativo y nunca se devuelve al interfaz. Déjala vacía si usas un modelo LOCAL."
                  hint={form.chatApiKeyAction === 'delete'
                    ? 'La clave se borrará al guardar.'
                    : form.chatHasApiKey || form.chatApiKey
                      ? 'Encrypted key stored · never returned to renderer'
                      : 'Stored via OS secure storage'}
                >
                  <div className="flex items-center gap-2">
                    <TextField wide type="password" placeholder="sk-…" value={form.chatApiKey} onChange={(value) => setForm((prev) => ({ ...prev, chatApiKey: value, chatApiKeyAction: value ? 'replace' : prev.chatApiKeyAction }))} />
                    {form.chatHasApiKey || form.chatApiKey ? (
                      <button type="button" onClick={() => setForm((prev) => ({ ...prev, chatApiKey: '', chatApiKeyAction: 'delete' }))} className="shrink-0 rounded-md border border-amber-tac/30 px-2.5 py-1.5 font-mono text-[10px] tracking-[0.12em] text-amber-tac transition-colors hover:bg-amber-tac/5">
                        CLEAR
                      </button>
                    ) : null}
                  </div>
                </Field>

                <ActionRow>
                  <ActionButton
                    label="LIST MODELS"
                    running={modelsLoading ? 'RUNNING…' : undefined}
                    disabled={modelsLoading || form.chatProvider !== 'OpenAiCompatible'}
                    onClick={() => void loadModels()}
                  />
                  <ActionButton
                    label="TEST CHAT"
                    tone="emerald"
                    running={chatProbeState === 'loading' ? 'RUNNING…' : undefined}
                    ok={chatProbeState === 'ok' ? 'OK ✓' : undefined}
                    onClick={() => void runChatProbe()}
                  />
                  {chatProbeState === 'ok' ? (
                    <p className="w-full font-mono text-[9.5px] leading-relaxed text-ink-600">{chatProbeMessage}</p>
                  ) : null}
                  {chatProbeState === 'error' ? (
                    <p className="w-full font-mono text-[9.5px] leading-relaxed text-rose-warn">{chatProbeMessage}</p>
                  ) : null}
                </ActionRow>
              </>
            ) : null}

            {activeTab === 'stt' ? (
              <>
                <Field label="ENABLE STT" help="Activa el oído de KIVA: convierte el audio (tu micrófono o el sistema) en texto para que pueda escuchar reuniones, entrevistas o dictado.">
                  <Toggle on={form.sttEnabled} onChange={(v) => updateField('sttEnabled', v)} />
                </Field>

                <Field label="ENGINE" help="Dónde se transcribe el audio. BRIDGE · SESIÓN usa tu sesión capturada (sin API key); WHISPER · CPU corre local y privado, sin subir tu voz a la nube; OPENAI · API es más rápido y preciso pero envía el audio a un servicio externo.">
                  <Segmented
                    value={form.sttEngine}
                    onChange={(v) => updateField('sttEngine', v)}
                    options={[
                      { k: 'BridgeSession', label: 'BRIDGE · SESIÓN' },
                      { k: 'WhisperLocal', label: 'WHISPER · CPU' },
                      { k: 'OpenAiCompatible', label: 'OPENAI · API' },
                    ]}
                  />
                </Field>

                {form.sttEngine === 'WhisperLocal' ? (
                  <>
                    <Field label="WHISPER EXECUTABLE" help="Binario de whisper.cpp dentro de .local/whisper o userData/whisper. Se elige con el diálogo del sistema: la ruta la escribe el proceso principal." stacked>
                      <div className="flex items-center gap-2">
                        <code className="min-w-0 flex-1 truncate rounded-md border border-hairline bg-surface/50 px-2 py-1.5 font-mono text-[11px] text-ink-400" title={form.sttWhisperExePath}>
                          {form.sttWhisperExePath || '(sin seleccionar)'}
                        </code>
                        <button
                          type="button"
                          className="shrink-0 rounded-lg border border-sky-core/50 px-3 py-1.5 font-mono text-[10px] tracking-[0.16em] text-sky-core transition-colors hover:bg-sky-core/10"
                          onClick={async () => {
                            const r = await window.ariaDesktop?.selectWhisperFile?.('executable')
                            if (r?.ok && r.path) updateField('sttWhisperExePath', r.path)
                            else if (r?.error) console.warn('[settings] whisper exe:', r.error)
                          }}
                        >
                          ELEGIR
                        </button>
                      </div>
                    </Field>

                    <Field label="WHISPER MODEL" help="Pesos ggml (.bin) validados por contenido. Modelos más grandes transcriben mejor pero consumen más CPU y RAM." stacked>
                      <div className="flex items-center gap-2">
                        <code className="min-w-0 flex-1 truncate rounded-md border border-hairline bg-surface/50 px-2 py-1.5 font-mono text-[11px] text-ink-400" title={form.sttWhisperModelPath}>
                          {form.sttWhisperModelPath || '(sin seleccionar)'}
                        </code>
                        <button
                          type="button"
                          className="shrink-0 rounded-lg border border-sky-core/50 px-3 py-1.5 font-mono text-[10px] tracking-[0.16em] text-sky-core transition-colors hover:bg-sky-core/10"
                          onClick={async () => {
                            const r = await window.ariaDesktop?.selectWhisperFile?.('model')
                            if (r?.ok && r.path) updateField('sttWhisperModelPath', r.path)
                            else if (r?.error) console.warn('[settings] whisper model:', r.error)
                          }}
                        >
                          ELEGIR
                        </button>
                      </div>
                    </Field>

                    <Field label="THREADS (CPU)" help="Núcleos de CPU dedicados a la transcripción local. Más hilos = más rápido, pero deja algunos libres para no ahogar el resto del sistema.">
                      <Num value={Number(form.sttThreads)} min={1} max={32} onChange={(v) => updateField('sttThreads', String(v))} />
                    </Field>
                  </>
                ) : null}

                {form.sttEngine === 'OpenAiCompatible' ? (
                  <>
                    <Field label="BASE URL" stacked>
                      <TextField wide value={form.sttApiBaseUrl} onChange={(value) => updateField('sttApiBaseUrl', value)} />
                    </Field>

                    <Field label="ENDPOINT" stacked>
                      <TextField wide value={form.sttApiEndpoint} onChange={(value) => updateField('sttApiEndpoint', value)} />
                    </Field>

                    <Field label="API KEY" help={form.sttHasApiKey ? 'Ya hay una credencial cifrada almacenada. Escribe una nueva solo si quieres reemplazarla; deja el campo vacío para conservarla.' : 'Credencial para el servicio de transcripción por API. Se guarda cifrada en el almacén seguro del sistema.'} stacked>
                      <TextField wide type="password" placeholder={form.sttHasApiKey ? '•••••••• (almacenada) — escribe para reemplazar' : 'sk-…'} value={form.sttApiKey} onChange={(value) => updateField('sttApiKey', value)} />
                    </Field>

                    <Field label="MODEL" stacked>
                      <TextField wide value={form.sttModel} onChange={(value) => updateField('sttModel', value)} />
                    </Field>
                  </>
                ) : null}

                <Field label="LANGUAGE" help="Idioma esperado del audio como código ISO (es, en) o 'auto' para detección automática. Fijarlo mejora la precisión.">
                  <TextField value={form.sttLanguage} onChange={(value) => updateField('sttLanguage', value)} />
                </Field>

                <Field label="PROMPT" help="Pista de contexto que se pasa al transcriptor para acertar con nombres propios, jerga o siglas frecuentes en tu dominio (p. ej. 'HOCMA, KIVA, Arequipa')." stacked>
                  <TextField wide mono={false} value={form.sttPrompt} onChange={(value) => updateField('sttPrompt', value)} />
                </Field>

                <Field label="TIMEOUT">
                  <Num value={Number(form.sttTimeoutSeconds)} unit="s" onChange={(v) => updateField('sttTimeoutSeconds', String(v))} />
                </Field>

                <ActionRow>
                  <ActionButton
                    label={form.sttEngine === 'OpenAiCompatible' ? 'TEST STT · API' : 'TEST STT · LOCAL'}
                    running={sttProbeState === 'loading' ? 'RUNNING…' : undefined}
                    ok={sttProbeState === 'ok' ? 'OK ✓' : undefined}
                    onClick={() => void runSttProbe()}
                  />
                  {sttProbeState === 'ok' ? (
                    <p className="w-full font-mono text-[9.5px] leading-relaxed text-ink-600">{sttProbeMessage}</p>
                  ) : null}
                  {sttProbeState === 'error' ? (
                    <p className="w-full font-mono text-[9.5px] leading-relaxed text-rose-warn">{sttProbeMessage || 'No se pudo validar STT.'}</p>
                  ) : null}
                </ActionRow>
              </>
            ) : null}

            {activeTab === 'audio' ? (
              <>
                <Field label="TARGET SOURCE" hint="Loopback = all PC audio · Mic = your voice" help="Qué audio escucha KIVA. SYS · LOOPBACK captura todo lo que suena en el PC (ideal para reuniones y videollamadas); MIC captura solo tu micrófono (dictado y notas de voz).">
                  <Segmented
                    value={form.audioTargetSource}
                    onChange={(v) => updateField('audioTargetSource', v)}
                    options={[
                      { k: 'SystemLoopback', label: 'SYS · LOOPBACK' },
                      { k: 'Microphone', label: 'MIC' },
                    ]}
                  />
                </Field>

                <Field label="SPEECH DB THRESHOLD" help="Volumen (en dB) a partir del cual el audio se considera voz y no ruido de fondo. Más cerca de 0 exige que hables más fuerte; más negativo capta hasta susurros pero también ruido.">
                  <Slider value={Number(form.audioSpeechThreshold)} min={-60} max={-10} step={1} unit="dB" onChange={(v) => updateField('audioSpeechThreshold', String(v))} />
                </Field>

                <Field label="SILENCE TO CLOSE" help="Cuánto silencio (en ms) marca el fin de un turno de habla. Valores cortos cierran frases rápido; largos evitan cortarte cuando haces pausas al pensar.">
                  <Slider value={Number(form.audioSilenceToCloseMs)} min={200} max={2000} step={50} unit="ms" onChange={(v) => updateField('audioSilenceToCloseMs', String(v))} />
                </Field>

                <Field label="MIN TURN DURATION" help="Duración mínima (en ms) para que un fragmento cuente como turno. Descarta toses, chasquidos y ruidos breves que no son habla real.">
                  <Slider value={Number(form.audioMinTurnMs)} min={100} max={1500} step={50} unit="ms" onChange={(v) => updateField('audioMinTurnMs', String(v))} />
                </Field>

                <Field label="MAX TURN LENGTH" help="Duración máxima (en s) de un turno continuo antes de trocearlo. Evita bloques de transcripción gigantes en monólogos largos.">
                  <Slider value={Number(form.audioMaxTurnSeconds)} min={5} max={120} step={5} unit="s" onChange={(v) => updateField('audioMaxTurnSeconds', String(v))} />
                </Field>
              </>
            ) : null}

            {activeTab === 'voice' ? (
              <>
                <Field label="ENABLE VOICE" help="Da voz a KIVA: sintetiza sus respuestas en audio hablado en vez de solo mostrarlas como texto.">
                  <Toggle on={form.voiceEnabled} onChange={(v) => updateField('voiceEnabled', v)} />
                </Field>

                <Field label="ENGINE" help="Motor de síntesis a usar. F5 y Chatterbox clonan tu voz vía servicio local (8020); Kokoro corre en CPU (8021); System usa las voces de Windows. Determina qué opciones de abajo tienen efecto.">
                  <SelectField value={form.voiceEngine} onChange={(value) => updateField('voiceEngine', value)} options={['F5', 'Chatterbox', 'Kokoro', 'System']} />
                </Field>

                {selectedVoiceEnv && selectedVoiceEnv.engine !== 'System' && selectedVoiceEnv.status !== 'ready' ? (
                  <div className="border-b border-hairline py-2">
                    <p className="font-mono text-[10px] leading-relaxed tracking-wide text-amber-tac">
                      Este engine requiere instalar su paquete local antes de usarse.
                    </p>
                  </div>
                ) : null}

                <div className="border-b border-hairline py-3.5">
                  <div className="mb-2 flex items-center justify-between gap-4">
                    <span className="font-mono text-[11.5px] tracking-[0.07em] text-ink-100">ENTORNO LOCAL</span>
                    <span className="font-mono text-[9px] tracking-[0.14em] text-ink-600">PYTHON · VENV · PIP</span>
                  </div>
                  <div className="overflow-hidden rounded-md border border-hairline">
                    {INSTALLABLE_VOICE_ENGINES.map((engine) => {
                      const env = voiceEnvFor(engine)
                      const chip = env ? VOICE_ENV_CHIP[env.status] : null
                      const installing = Boolean(voiceInstallInFlight[engine]) || env?.status === 'installing'
                      const installDisabled =
                        installing || env?.status === 'python-missing' || !window.ariaDesktop?.voiceEnvInstall
                      const installLine = voiceInstallLines[engine]
                      return (
                        <div key={engine} className="flex items-center justify-between gap-3 border-b border-hairline px-3 py-2 last:border-b-0">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-[10px] tracking-[0.14em] text-ink-100">{engine.toUpperCase()}</span>
                              {chip ? (
                                <span
                                  className="inline-flex items-center gap-1.5 rounded border px-1.5 py-0.5 font-mono text-[9px] tracking-[0.12em]"
                                  style={{
                                    borderColor: `color-mix(in srgb, ${chip.color} 45%, transparent)`,
                                    backgroundColor: `color-mix(in srgb, ${chip.color} 8%, transparent)`,
                                    color: chip.color,
                                  }}
                                >
                                  <span
                                    className="size-1 rounded-full"
                                    style={{
                                      backgroundColor: chip.color,
                                      animation: chip.pulse ? 'core-pulse 0.9s ease-in-out infinite' : 'none',
                                    }}
                                  />
                                  {chip.label}
                                </span>
                              ) : (
                                <span className="font-mono text-[9px] tracking-[0.12em] text-ink-600">VERIFICANDO…</span>
                              )}
                              {env?.modelCached ? (
                                <span className="font-mono text-[9px] tracking-wide text-ink-600">· modelo en caché</span>
                              ) : null}
                            </div>
                            {installLine ? (
                              <p className="mt-1 truncate font-mono text-[9.5px] leading-relaxed text-ink-600">{installLine}</p>
                            ) : null}
                          </div>
                          <button
                            type="button"
                            disabled={installDisabled}
                            onClick={() => void runVoiceEngineInstall(engine)}
                            className="inline-flex shrink-0 items-center gap-2 rounded-md border px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] transition-all duration-200 hover:bg-sky-core/10 active:scale-[0.98] disabled:cursor-wait disabled:opacity-40"
                            style={{ borderColor: 'rgba(56,189,248,0.4)', color: 'var(--color-sky-core)' }}
                          >
                            <span
                              className="size-1.5 rounded-full bg-sky-core"
                              style={{
                                boxShadow: installing ? '0 0 6px var(--color-sky-core)' : 'none',
                                animation: installing ? 'core-pulse 0.9s ease-in-out infinite' : 'none',
                              }}
                            />
                            INSTALAR
                          </button>
                        </div>
                      )
                    })}
                  </div>
                </div>

                {form.voiceEngine === 'Kokoro' ? (
                  <Field label="KOKORO VOZ" help="Voces del modelo Kokoro-82M en español latino. Corre solo en CPU: libera la GPU para el chat y deja la síntesis ligera.">
                    <SelectField
                      value={form.voiceStyle === 'auto' ? 'ef_dora' : form.voiceStyle}
                      onChange={(value) => updateField('voiceStyle', value)}
                      options={['ef_dora', 'em_alex', 'em_santa']}
                    />
                  </Field>
                ) : null}

                {form.voiceEngine === 'System' ? (
                  <Field label="VOZ DEL SISTEMA" help="Voces neuronales es-* instaladas en Windows. No requiere servidor: la síntesis corre con speechSynthesis del sistema.">
                    <span className="font-mono text-[11px] text-ink-400">
                      {typeof window !== 'undefined' && window.speechSynthesis ? speechSynthesis.getVoices().filter((v) => v.lang.startsWith('es')).map((v) => v.name).join(', ') || 'Cargando...' : '—'}
                    </span>
                  </Field>
                ) : null}

                {form.voiceEngine === 'F5' || form.voiceEngine === 'Chatterbox' ? (
                  <Field label="CALIDAD VS VELOCIDAD" help="Preseteo de pasos NFE: fast va a la mitad de tiempo, balanced es el punto dulce y best saca el máximo detalle. Al elegirlo se ajusta NFE STEP.">
                    <SelectField
                      value={form.voiceQuality}
                      onChange={(value) => {
                        updateField('voiceQuality', value)
                        // Auto-set NFE steps based on quality preset
                        const nfeMap: Record<string, string> = { fast: '12', balanced: '24', best: '32' }
                        updateField('voiceNfeStep', nfeMap[value] ?? '24')
                      }}
                      options={['fast', 'balanced', 'best']}
                    />
                  </Field>
                ) : null}

                {form.voiceEngine === 'F5' || form.voiceEngine === 'Chatterbox' ? (
                  <Field label="DEVICE" help="Hardware que ejecuta la síntesis. CUDA usa tu GPU (mucho más rápido); CPU funciona en cualquier equipo; AUTO elige lo mejor disponible.">
                    <Segmented
                      value={form.voiceDevice}
                      onChange={(v) => updateField('voiceDevice', v)}
                      options={[
                        { k: 'auto', label: 'AUTO' },
                        { k: 'cpu', label: 'CPU' },
                        { k: 'cuda', label: 'CUDA' },
                      ]}
                    />
                  </Field>
                ) : null}

                {form.voiceEngine === 'F5' || form.voiceEngine === 'Chatterbox' ? (
                  <Field label="SERVICE BASE URL" stacked>
                    <TextField wide value={form.voiceServiceBaseUrl} onChange={(value) => updateField('voiceServiceBaseUrl', value)} />
                  </Field>
                ) : null}

                {form.voiceEngine === 'F5' || form.voiceEngine === 'Chatterbox' ? (
                  <Field label="REFERENCE AUDIO" help="Clip de tu voz que el motor clona para que KIVA suene como tú. Bastan unos segundos de audio limpio." stacked>
                    <TextField wide value={form.voiceRefAudio} onChange={(value) => updateField('voiceRefAudio', value)} />
                  </Field>
                ) : null}

                {form.voiceEngine === 'F5' || form.voiceEngine === 'Chatterbox' ? (
                  <Field label="REFERENCE TEXT" hint="Transcript of the reference clip (optional)" help="Transcripción exacta del clip de referencia. Ayuda al clonado a alinear voz y texto; déjalo vacío para que se detecte automáticamente." stacked>
                    <TextField wide mono={false} placeholder="(auto-detect)" value={form.voiceRefText} onChange={(value) => updateField('voiceRefText', value)} />
                  </Field>
                ) : null}

                {form.voiceEngine === 'F5' || form.voiceEngine === 'Chatterbox' ? (
                  <Field label="STYLE" help="Registro emocional o de entrega de la voz (p. ej. neutral, cálido, enérgico), si el motor lo soporta.">
                    <SelectField
                      value={form.voiceStyle}
                      onChange={(value) => updateField('voiceStyle', value)}
                      options={['auto', 'neutral', 'calmo', 'irritado', 'riendo', 'formal', 'espontaneo']}
                    />
                  </Field>
                ) : null}

                <Field label="SPEED">
                  <Slider value={Number(form.voiceSpeed)} min={0.5} max={2} step={0.1} unit="×" onChange={(v) => updateField('voiceSpeed', String(v))} />
                </Field>
                <VoiceEngines selectedEngine={form.voiceEngine} />

                {form.voiceEngine === 'F5' ? (
                  <Field label="NFE STEP" help="Pasos de refinado del sintetizador. Más pasos = audio más limpio y natural, a cambio de tardar más en generarse.">
                    <Num value={Number(form.voiceNfeStep)} min={4} max={64} onChange={(v) => updateField('voiceNfeStep', String(v))} />
                  </Field>
                ) : null}

                {form.voiceEngine === 'Chatterbox' ? (
                  <Field label="EXAGGERATION" help="Cuánta expresividad y variación prosódica se aplica. 0 es plano y sobrio; valores altos dan una entrega más dramática.">
                    <Num value={Number(form.voiceExaggeration)} min={0} max={1} step={0.05} onChange={(v) => updateField('voiceExaggeration', String(v))} />
                  </Field>
                ) : null}

                <Field label="VOLUME">
                  <Slider value={Number(form.voiceVolume)} min={0} max={2} step={0.05} unit="×" onChange={(v) => updateField('voiceVolume', String(v))} />
                </Field>

                {form.voiceEngine === 'F5' || form.voiceEngine === 'Chatterbox' ? (
                  <Field label="WATERMARK" hint="Embed inaudible provenance tag" help="Inserta una marca inaudible en el audio generado para poder identificarlo después como voz sintética. Recomendado por trazabilidad.">
                    <Toggle on={form.voiceWatermark} onChange={(v) => updateField('voiceWatermark', v)} />
                  </Field>
                ) : null}

                <Field label="TIMEOUT">
                  <Num value={Number(form.voiceTimeoutSeconds)} unit="s" onChange={(v) => updateField('voiceTimeoutSeconds', String(v))} />
                </Field>

                <ActionRow>
                  <ActionButton
                    label="TEST VOICE"
                    tone="emerald"
                    running={voiceProbeState === 'loading' ? 'RUNNING…' : undefined}
                    ok={voiceProbeState === 'ok' ? 'OK ✓' : undefined}
                    onClick={() => void runVoiceProbe()}
                  />
                  {voiceProbeState === 'ok' ? (
                    <p className="w-full font-mono text-[9.5px] leading-relaxed text-ink-600">{voiceProbeMessage}</p>
                  ) : null}
                  {voiceProbeState === 'error' ? (
                    <p className="w-full font-mono text-[9.5px] leading-relaxed text-rose-warn">{voiceProbeMessage || 'No se pudo validar la voz.'}</p>
                  ) : null}
                  <p className="w-full font-mono text-[9.5px] leading-relaxed text-ink-600">
                    F5/Chatterbox: 127.0.0.1:8020 · Kokoro: 127.0.0.1:8021 · System: no requiere servidor
                  </p>
                </ActionRow>
              </>
            ) : null}

            {activeTab === 'overlay' ? (
              <>
                <Field label="OPACITY">
                  <Slider value={Number(form.overlayOpacity)} min={0.3} max={1} step={0.05} onChange={(v) => updateField('overlayOpacity', String(v))} />
                </Field>

                <Field label="MESSAGE FONT SIZE">
                  <Slider value={Number(form.overlayTextSize)} min={11} max={24} step={1} unit="px" onChange={(v) => updateField('overlayTextSize', String(v))} />
                </Field>

                <Field label="MAX MESSAGES" help="Cuántos mensajes se mantienen visibles a la vez; los más antiguos se retiran al superar este límite.">
                  <Num value={Number(form.overlayMaxMessages)} min={1} max={50} onChange={(v) => updateField('overlayMaxMessages', String(v))} />
                </Field>

                <Field label="DOCK SIDE">
                  <Segmented
                    value={form.overlayAnchor}
                    onChange={(v) => updateField('overlayAnchor', v)}
                    options={[
                      { k: 'Left', label: 'LEFT' },
                      { k: 'Right', label: 'RIGHT' },
                    ]}
                  />
                </Field>

                <Field label="ANIMATE MESSAGES" hint="Bottom-up reveal">
                  <Toggle on={form.overlayAnimate} onChange={(v) => updateField('overlayAnimate', v)} />
                </Field>

                <Field label="ROLE COLORS" help="Tiñe cada mensaje según quién habla (tú vs. KIVA) para distinguir de un vistazo el hilo de la conversación.">
                  <Toggle on={form.overlayRoleColor} onChange={(v) => updateField('overlayRoleColor', v)} />
                </Field>

                <Field label="WAITING INDICATOR">
                  <Toggle on={form.overlayThinkingDots} onChange={(v) => updateField('overlayThinkingDots', v)} />
                </Field>
              </>
            ) : null}

            {activeTab === 'memory' ? (
              <>
                <Field label="ENABLE MEMORY" hint="Advanced memory OS · causal graph" help="Activa el sistema de memoria HOCMA: recuerdos episódicos, perfil del usuario y grafo causal que conectan hechos entre sí. Sin esto, KIVA olvida todo al cerrar la sesión.">
                  <Toggle on={form.memoryEnabled} onChange={(v) => updateField('memoryEnabled', v)} />
                </Field>

                <Field label="FREEZE OWNER STYLOMETRY" hint="Lock owner writing fingerprint" help="Congela la huella de escritura del propietario para que nuevas conversaciones no la contaminen. Útil una vez calibrada tu voz: evita que la imitación derive con el tiempo.">
                  <Toggle on={form.memoryFreezeOwnerStylometry} onChange={(v) => updateField('memoryFreezeOwnerStylometry', v)} />
                </Field>

                {operatorLabel === 'owner' && pinConfigured !== null ? (
                  <div className="rounded-md border border-hairline p-3">
                    <p className="font-mono text-[9.5px] tracking-[0.18em] text-ink-600">PIN DEL DUEÑO</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-ink-400">
                      {pinConfigured
                        ? 'Ya existe un PIN. Para rotarlo, verifica el vigente y define el nuevo (mínimo 4 caracteres).'
                        : 'Sin PIN definido: hasta que lo definas no podrás abandonar la sesión OWNER ni elevarte desde otro operador.'}
                    </p>
                    {pinConfigured ? (
                      <input
                        type="password"
                        placeholder="PIN actual"
                        value={pinCurrent}
                        onChange={(e) => setPinCurrent(e.target.value)}
                        autoComplete="off"
                        className="mt-2 w-full rounded-md border border-hairline bg-obsidian px-3 py-1.5 font-mono text-xs text-ink-100 outline-none focus:border-sky-core/60"
                      />
                    ) : null}
                    <input
                      type="password"
                      placeholder={pinConfigured ? 'PIN nuevo' : 'PIN nuevo (mínimo 4 caracteres)'}
                      value={pinNew}
                      onChange={(e) => setPinNew(e.target.value)}
                      autoComplete="off"
                      className="mt-2 w-full rounded-md border border-hairline bg-obsidian px-3 py-1.5 font-mono text-xs text-ink-100 outline-none focus:border-sky-core/60"
                    />
                    <input
                      type="password"
                      placeholder="Confirmar PIN nuevo"
                      value={pinConfirm}
                      onChange={(e) => setPinConfirm(e.target.value)}
                      autoComplete="off"
                      className="mt-2 w-full rounded-md border border-hairline bg-obsidian px-3 py-1.5 font-mono text-xs text-ink-100 outline-none focus:border-sky-core/60"
                    />
                    {pinMsg ? (
                      <p
                        role="status"
                        className="mt-2 font-mono text-[10px]"
                        style={{ color: pinMsg.tone === 'ok' ? 'var(--color-emerald-ok)' : 'var(--color-rose-warn)' }}
                      >
                        {pinMsg.text}
                      </p>
                    ) : null}
                    <button
                      type="button"
                      disabled={pinBusy || pinNew.length < 4 || pinNew !== pinConfirm || (pinConfigured === true && pinCurrent.length === 0)}
                      onClick={() => {
                        setPinBusy(true)
                        setPinMsg(null)
                        void (async () => {
                          const result = await window.ariaDesktop?.ownerSetPin?.({
                            currentPin: pinCurrent || undefined,
                            newPin: pinNew,
                          })
                          if (result?.ok) {
                            setPinConfigured(true)
                            setPinCurrent('')
                            setPinNew('')
                            setPinConfirm('')
                            setPinMsg({ tone: 'ok', text: pinConfigured ? 'PIN rotado y verificado.' : 'PIN del dueño definido.' })
                          } else {
                            setPinMsg({ tone: 'warn', text: result?.error || 'No se pudo actualizar el PIN.' })
                          }
                        })().catch(() => setPinMsg({ tone: 'warn', text: 'No se pudo contactar al proceso principal.' })).finally(() => setPinBusy(false))
                      }}
                      className="mt-2 rounded-md border px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] transition-all duration-200 active:scale-[0.98] disabled:opacity-40"
                      style={{ borderColor: 'var(--color-sky-core)', color: 'var(--color-sky-core)' }}
                    >
                      {pinBusy ? 'GUARDANDO…' : pinConfigured ? 'ROTAR PIN' : 'DEFINIR PIN'}
                    </button>
                  </div>
                ) : null}
                <Field label="ACTIVE OPERATOR" help="Quién está interactuando ahora con KIVA. Determina el tono, los permisos y los niveles de memoria accesibles según la confianza de esa persona.">
                  <div className="flex rounded-md border border-hairline p-0.5">
                    {OPERATORS.map((op) => {
                      const active = op.id === form.memoryActiveOperator
                      return (
                        <button
                          key={op.id}
                          type="button"
                          onClick={() => {
                            // Sin actualización optimista: el form sigue a la
                            // autoridad de sesión (prop operatorLabel) cuando
                            // main confirma; si se cancela, nada cambia.
                            onOperatorChange?.(op.id)
                          }}
                          className="rounded px-2 py-1 font-mono text-[10px] tracking-[0.1em] transition-colors"
                          style={{
                            color: active ? 'var(--color-obsidian)' : 'var(--color-ink-400)',
                            backgroundColor: active ? op.accent : 'transparent',
                          }}
                        >
                          {op.label}
                        </button>
                      )
                    })}
                  </div>
                </Field>

                <Field label="MEMORY ACCESS" hint="Niveles legibles según la confianza del operador" help="Qué niveles de memoria puede leer el operador activo. Se derivan de su relación y confianza: PUBLIC es abierto, FAMILY es cercano y CONFIDENTIAL es tu bóveda privada. Es de solo lectura — se ajusta solo." stacked>
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(['PUBLIC_LEGACY', 'FAMILY_ONLY', 'CONFIDENTIAL_VAULT'] as const).map((t) => {
                        const on = activeOperator.tiers.includes(t)
                        const meta = TIER_META[t]
                        return (
                          <span
                            key={t}
                            className="rounded border px-1.5 py-0.5 font-mono text-[9.5px] tracking-[0.12em]"
                            style={{
                              borderColor: on ? `${meta.color}55` : 'var(--color-hairline)',
                              color: on ? meta.color : 'var(--color-ink-600)',
                              opacity: on ? 1 : 0.5,
                            }}
                          >
                            {on ? '● ' : '○ '}{meta.label}
                          </span>
                        )
                      })}
                      <span className="ml-1 font-mono text-[9.5px] tracking-wide text-ink-600 tabular-nums">
                        trust {activeOperator.trust.toFixed(2)}
                      </span>
                    </div>
                    <p className="font-mono text-[10px] leading-relaxed tracking-wide text-ink-600">
                      Tono <span className="text-ink-400">{activeOperator.tone}</span> · {activeOperator.toneHint}
                    </p>
                  </div>
                </Field>

                <ActionRow>
                  <button
                    type="button"
                    onClick={() => {
                      onClose()
                      onOpenMemory()
                    }}
                    className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 font-mono text-[10px] tracking-[0.12em] transition-all duration-200 hover:bg-sky-core/10 active:scale-[0.98]"
                    style={{ borderColor: 'rgba(56,189,248,0.4)', color: 'var(--color-sky-core)' }}
                  >
                    <span className="size-1.5 rounded-full bg-sky-core" style={{ boxShadow: '0 0 6px var(--color-sky-core)' }} />
                    INSPECT MEMORY
                  </button>
                  <ActionButton
                    label="REINICIAR MEMORIA DE FÁBRICA"
                    tone="amber"
                    running={memoryResetState === 'resetting' ? 'RUNNING…' : undefined}
                    ok={memoryResetState === 'ok' ? 'OK ✓' : undefined}
                    disabled={memoryResetState === 'resetting'}
                    onClick={() => setResetDialogOpen(true)}
                  />
                  {memoryResetState === 'ok' ? (
                    <p className="w-full font-mono text-[9.5px] leading-relaxed text-ink-600">{memoryResetMessage}</p>
                  ) : null}
                  <ConsentDialog
                    open={resetDialogOpen}
                    kind="reset"
                    title="Reiniciar memoria de fábrica"
                    message="Esto borrará toda la memoria de KIVA: recuerdos, tareas, estilometría, vínculos, aspiraciones y forense. El esquema se conservará. La operación es irreversible y main pedirá una confirmación nativa adicional."
                    confirmLabel="BORRAR MEMORIA"
                    keyword="RESET"
                    busy={memoryResetState === 'resetting'}
                    error={memoryResetState === 'error' ? memoryResetMessage : null}
                    onClose={() => {
                      if (memoryResetState === 'resetting') return
                      setResetDialogOpen(false)
                      if (memoryResetState === 'error') {
                        setMemoryResetState('idle')
                        setMemoryResetMessage('')
                      }
                    }}
                    onConfirm={() => {
                      void (async () => {
                        // Solo cierra si el reset SUCEDIÓ: con error el
                        // diálogo permanece mostrando el motivo (revisión A7).
                        const ok = await runFactoryReset()
                        if (ok) setResetDialogOpen(false)
                      })()
                    }}
                  />
                  {memoryResetState === 'error' ? (
                    <p className="w-full font-mono text-[9.5px] leading-relaxed text-rose-warn">{memoryResetMessage}</p>
                  ) : null}
                </ActionRow>
              </>
            ) : null}

            {activeTab === 'ambient' ? (
              <>
                <div className="border-b border-hairline py-3">
                  <p className="rounded-lg border border-sky-core/25 bg-sky-core/[0.06] px-3 py-2.5 font-mono text-[10px] leading-relaxed tracking-[0.04em] text-ink-400">
                    <span className="text-sky-core">Capa de instrumento.</span> La sala en la que vive KIVA:
                    retícula, reglas de borde, telemetría en los márgenes y el reactor de fondo. Ajusta su
                    presencia sin tocar la conversación. Todo aplica <span className="text-ink-100">en vivo</span>.
                  </p>
                </div>
                <Field label="FIELD INTENSITY" hint="Opacidad global del HUD ambiental" help="Cuán presente está la capa de instrumento (retícula, grid, reglas, telemetría). A 0 desaparece por completo dejando solo la conversación; a 1 el HUD se ve al máximo.">
                  <AmbientSlider fieldKey="fieldIntensity" min={0} max={1} step={0.05} />
                </Field>
                <Field label="AMBIENT MURMURS" hint="Observaciones proactivas en reposo" help="Cuando la consola está quieta, KIVA lanza observaciones breves y no solicitadas — como un copiloto que piensa en voz alta. Desactívalo si prefieres silencio hasta que preguntes.">
                  <AmbientToggle fieldKey="murmurs" />
                </Field>
                <Field label="REACTOR DRONE" hint="Lecho sonoro de 'encendido'" help="Un zumbido casi subliminal que hace que la consola se sienta viva y con energía, en vez de muda hasta que la tocas. Sube y baja según KIVA piensa o habla. Requiere sonido activo.">
                  <AmbientToggle fieldKey="reactor" />
                </Field>
                {reactorOn ? (
                  <Field label="REACTOR VOLUME" help="Sonoridad del lecho del reactor. Mantenlo bajo para que sea presencia y no ruido.">
                    <AmbientSlider fieldKey="reactorVolume" min={0} max={1} step={0.05} />
                  </Field>
                ) : null}
                <Field label="BOOT ON LAUNCH" hint="Ritual de arranque por sesión" help="Muestra la secuencia de encendido (cold-start) la primera vez que abres la consola en cada sesión del navegador. Desactívalo para entrar directo sin la ceremonia.">
                  <AmbientToggle fieldKey="bootOnLaunch" />
                </Field>
              </>
            ) : null}

            {activeTab === 'diag' ? (
              <>
                <Field label="ESTADO DEL PUENTE" help="Resultado del último probe contra el runtime desktop: engine, sesión activa y latencia del puente HOCMA.">
                  <span className="max-w-[300px] truncate rounded-md border border-hairline bg-surface-deep/60 px-2.5 py-1.5 font-mono text-[10px] text-ink-400">
                    {statusText || 'Sin estado reportado.'}
                  </span>
                </Field>
                <Field label="OUTPUT DIRECTORY" hint="Diagnostic capture dump path" help="Carpeta donde KIVA vuelca las capturas de diagnóstico (logs, trazas, estados internos) para depurar problemas. Déjalo vacío para desactivar la captura.">
                  <input
                    value={form.diagnosticsOutputDirectory}
                    onChange={(e) => updateField('diagnosticsOutputDirectory', e.target.value)}
                    placeholder="(none)"
                    className="w-full rounded-md border border-hairline bg-obsidian px-3 py-1.5 font-mono text-[11px] text-ink-100 outline-none focus:border-sky-core/60"
                  />
                </Field>
                <ToolAuditPanel />
              </>
            ) : null}
            </div>

            <footer className="flex items-center justify-between gap-3 border-t border-hairline px-5 py-2.5">
              <span className="min-w-0 truncate font-mono text-[10px] tracking-wide" style={{ color: saveState === 'error' ? 'var(--color-rose-warn)' : saveState === 'ok' ? 'var(--color-emerald-ok)' : 'var(--color-ink-600)' }}>
                {saveState === 'error'
                  ? (saveMessage || 'No se pudieron guardar los cambios.')
                  : saveState === 'ok' && saveMessage
                    ? saveMessage
                    : 'API · STT · AUDIO require restart · theme/overlay apply live'}
              </span>
              <button
                type="button"
                onClick={() => {
                  void saveChanges()
                }}
                disabled={saveState === 'saving'}
                className="shrink-0 rounded-md px-4 py-1.5 font-mono text-[10px] tracking-[0.15em] text-obsidian transition-colors disabled:opacity-60"
                style={{ backgroundColor: saveState === 'ok' ? 'var(--color-emerald-ok)' : saveState === 'saving' ? 'var(--color-amber-tac)' : 'var(--color-sky-core)' }}
              >
                {saveState === 'ok' ? 'SAVED ✓' : saveState === 'saving' ? 'SAVING…' : 'SAVE CHANGES'}
              </button>
            </footer>
          </div>
        </motion.div>
      </motion.div>

    </AnimatePresence>
  )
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
      engine: (['F5', 'Chatterbox', 'Kokoro', 'System'].includes(form.voiceEngine) ? form.voiceEngine : 'F5') as import('../../lib/runtimeBridge').VoiceEngine,
      device: form.voiceDevice === 'cpu' ? 'cpu' : form.voiceDevice === 'cuda' ? 'cuda' : 'auto',
      serviceBaseUrl: form.voiceServiceBaseUrl,
      refAudio: form.voiceRefAudio,
      refText: form.voiceRefText,
      style: form.voiceStyle,
      speed: toNumber(form.voiceSpeed, DEFAULT_VOICE_RUNTIME_OPTIONS.speed, 0.5, 2.0),
      nfeStep: toInteger(form.voiceNfeStep, DEFAULT_VOICE_RUNTIME_OPTIONS.nfeStep, 4, 64),
      quality: form.voiceQuality as 'fast' | 'balanced' | 'best',
      exaggeration: toNumber(form.voiceExaggeration, DEFAULT_VOICE_RUNTIME_OPTIONS.exaggeration, 0, 1),
      volume: toNumber(form.voiceVolume, DEFAULT_VOICE_RUNTIME_OPTIONS.volume, 0.1, 2),
      watermark: form.voiceWatermark,
      timeoutSeconds: toInteger(form.voiceTimeoutSeconds, DEFAULT_VOICE_RUNTIME_OPTIONS.timeoutSeconds, 10, 900),
    },
    transcription: {
      enabled: form.sttEnabled,
      engine: form.sttEngine,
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
    diagnostics: { outputDirectory: form.diagnosticsOutputDirectory.trim() || undefined },
    overlay: {
      opacity: toNumber(form.overlayOpacity, DEFAULT_OVERLAY_RUNTIME_OPTIONS.opacity, 0.3, 1),
      messageFontSize: toInteger(form.overlayTextSize, DEFAULT_OVERLAY_RUNTIME_OPTIONS.messageFontSize, 10, 24),
      maxMessages: toInteger(form.overlayMaxMessages, DEFAULT_OVERLAY_RUNTIME_OPTIONS.maxMessages, 1, 60),
      enableAnimations: form.overlayAnimate,
      enableRoleColors: form.overlayRoleColor,
      showWaitingIndicator: form.overlayThinkingDots,
      dockSide: form.overlayAnchor === 'Left' ? 'Left' : 'Right',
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
    diagnosticsOutputDirectory: runtime.diagnostics?.outputDirectory ?? '',
    sttEnabled: runtime.transcription.enabled,
    sttEngine: runtime.transcription.engine,
    sttWhisperExePath: runtime.transcription.whisperExecutablePath,
    sttWhisperModelPath: runtime.transcription.whisperModelPath,
    sttThreads: String(runtime.transcription.whisperThreads),
    sttApiBaseUrl: runtime.transcription.baseUrl,
    sttApiEndpoint: runtime.transcription.endpoint,
    sttApiKey: runtime.transcription.apiKey,
    sttHasApiKey: runtime.transcription.hasApiKey === true,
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
    voiceQuality: String(runtime.voice.quality),
    voiceExaggeration: String(runtime.voice.exaggeration),
    voiceVolume: String((runtime.voice as { volume?: number }).volume ?? 1.0),
    voiceWatermark: runtime.voice.watermark,
    voiceTimeoutSeconds: String(runtime.voice.timeoutSeconds),
    overlayOpacity: String(runtime.overlay.opacity),
    overlayTextSize: String(runtime.overlay.messageFontSize),
    overlayMaxMessages: String(runtime.overlay.maxMessages),
    overlayAnchor: runtime.overlay.dockSide,
    overlayAnimate: runtime.overlay.enableAnimations,
    overlayRoleColor: runtime.overlay.enableRoleColors,
    overlayThinkingDots: runtime.overlay.showWaitingIndicator,
    sessionWarnBeforeSeconds: String(runtime.sessionHealth.warnBeforeSeconds),
    sessionCheckIntervalSeconds: String(runtime.sessionHealth.checkIntervalSeconds),
    sessionMinHealthySecondsLeft: String(runtime.sessionHealth.minHealthySecondsLeft),
    sessionAutoRecover: runtime.sessionHealth.autoRecover,
  }
}


/** AUDITORÍA DE HERRAMIENTAS (FASE 2.7): últimas entradas REALES de
 *  tool_audit_log vía IPC owner-only; indica explícitamente si está vacía. */
function ToolAuditPanel() {
  const [rows, setRows] = useState<Array<{ tool: string; argsJson: string; result: string; ok: boolean; timestamp: string }> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open || rows || error) return
    void (async () => {
      const result = await window.ariaDesktop?.toolAuditRecent?.()
      if (result?.ok === true) setRows(result.data ?? [])
      else setError(result?.error || 'No se pudo leer la auditoría.')
    })()
  }, [open, rows, error])
  if (open) {
    return (
      <div className="rounded-md border border-hairline p-3">
        <p className="font-mono text-[9.5px] tracking-[0.18em] text-ink-600">AUDITORÍA DE HERRAMIENTAS (ÚLTIMAS 12)</p>
        {error ? <p className="mt-1.5 font-mono text-[10.5px]" style={{ color: 'var(--color-rose-warn)' }}>{error}</p> : null}
        {rows && rows.length === 0 ? <p className="mt-1.5 font-mono text-[10.5px] text-ink-400">Sin ejecuciones de herramientas registradas todavía.</p> : null}
        {rows && rows.length > 0 ? (
          <div className="mt-1.5 space-y-1.5">
            {rows.map((row, i) => (
              <div key={i} className="rounded border border-hairline bg-surface-deep/40 p-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] text-sky-core">{row.tool}</span>
                  <span
                    className="rounded border px-1 py-0.5 font-mono text-[9px]"
                    style={{ borderColor: row.ok ? 'var(--color-emerald-ok)' : 'var(--color-rose-warn)', color: row.ok ? 'var(--color-emerald-ok)' : 'var(--color-rose-warn)' }}
                  >
                    {row.ok ? 'OK' : 'FAIL'}
                  </span>
                  <span className="ml-auto font-mono text-[9px] text-ink-600">{row.timestamp.slice(0, 19).replace('T', ' ')}</span>
                </div>
                <p className="mt-1 break-words font-mono text-[10px] text-ink-400">{row.result.slice(0, 160)}</p>
              </div>
            ))}
          </div>
        ) : null}
        <button type="button" onClick={() => setOpen(false)} className="mt-2 rounded-md border border-hairline px-3 py-1 font-mono text-[10px] text-ink-400">
          CERRAR
        </button>
      </div>
    )
  }
  return (
    <button type="button" onClick={() => setOpen(true)} className="rounded-md border px-3 py-1.5 font-mono text-[10px] tracking-[0.12em]" style={{ borderColor: 'var(--color-hairline)', color: 'var(--color-ink-400)' }}>
      VER AUDITORÍA DE HERRAMIENTAS
    </button>
  )
}
