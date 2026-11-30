import { useState } from 'react'
import type { RefObject } from 'react'
import CognitiveCore, { type CognitiveCoreState } from './CognitiveCore'
import MessageStreamItem, { type StreamMessage } from './MessageStreamItem'
import { LENS_META, SEED_PROMPTS, STATE_UI, FOCUS_AUTO, sourceListenCta } from '../lensMeta'

interface ConversationFeedProps {
  messages: StreamMessage[]
  onSeedPrompt?: (prompt: string) => void
  onStartListening?: () => void
  thinking?: boolean
  listening?: boolean
  speaking?: boolean
  amplitude?: number
  operatorLabel?: string
  focusId?: string
  /** lente efectivo detectado en AUTO (para acento y comportamiento de escucha) */
  effectiveModeId?: string
  /** el panel de copiloto en vivo está en pantalla → el core se ancla al header */
  copilotLive?: boolean
  sysAudio?: boolean
  micOn?: boolean
  lastConversation?: {
    id: string
    title: string
    updateTime?: string
    turns?: number
  } | null
  onOpenConversation?: (conversationId: string) => void
  endRef?: RefObject<HTMLDivElement | null>
}

const stateForFeed = ({ thinking, listening, speaking }: Pick<ConversationFeedProps, 'thinking' | 'listening' | 'speaking'>): CognitiveCoreState => {
  if (listening) return 'listening'
  if (speaking) return 'speaking'
  if (thinking) return 'thinking'
  return 'idle'
}

const formatConversationStamp = (value?: string) => {
  if (!value) return 'RECIENTE'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const now = new Date()
  const day = date.toDateString() === now.toDateString()
    ? 'HOY'
    : date.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit' })
  return `${day} · ${date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`
}

/* ── Custom vector glyphs (no icon library) ───────────────────────── */
const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

function ResumeGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" {...S} aria-hidden="true">
      <path d="M4 12a8 8 0 1 0 2.3-5.6" />
      <path d="M4 4v3h3" />
      <path d="M12 8v4l3 1.6" />
    </svg>
  )
}
function SparkGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" {...S} aria-hidden="true">
      <path d="M12 3l1.7 6.3L20 11l-6.3 1.7L12 21l-1.7-8.3L4 11l6.3-1.7L12 3Z" />
    </svg>
  )
}
function EarGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" {...S} aria-hidden="true">
      <path d="M6 10a6 6 0 1 1 12 0c0 3-2.5 3.6-3.5 5-1 1.3-.5 3.5-2.5 3.5A2.5 2.5 0 0 1 9.5 16" />
      <path d="M9.5 10a2.5 2.5 0 0 1 5 0" />
    </svg>
  )
}
function ArrowGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" {...S} aria-hidden="true">
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  )
}

/**
 * FloatingCore — un único core persistente que morfa entre el centro exacto de
 * la pantalla (reposo) y el slot del header táctico (activo) con una sola
 * transición. En el wrapper con zoom del app, el posicionamiento usa left/top
 * con % (el translate % sería relativo al propio elemento, no al viewport).
 */
function FloatingCore({
  active,
  state,
  amplitude,
}: {
  active: boolean
  state: CognitiveCoreState
  amplitude: number
}) {
  const halo = STATE_UI[state].glow
  const color = STATE_UI[state].color

  return (
    <>
      {/* State halo — la presencia respirando detrás del core, solo en reposo.
          Sin saltos: halo oculto en alturas cortas (FASE 4). */}
      <div
        className="pointer-events-none fixed z-30 size-[380px] rounded-full [@media(max-height:480px)]:hidden"
        style={{
          left: 'calc(50vw - 190px)',
          top: 'calc(var(--core-y, 42vh) - 190px)',
          background: `radial-gradient(circle, ${halo}, transparent 66%)`,
          transformOrigin: 'center',
          transition: 'opacity 600ms ease',
          opacity: active ? 0 : 1,
          animation: 'halo-pulse 3.6s ease-in-out infinite',
        }}
      />

      {/* Migración del core SOLO por transform (FASE 4): animar left/top
          repinta el layout en cada frame — translate+scale repinta nada. */}
      <div
        className={`pointer-events-none fixed top-0 left-0 z-40 ${active ? 'max-sm:hidden' : '[@media(max-height:480px)]:hidden'}`}
        style={{
          transformOrigin: 'top left',
          transition: 'transform 720ms cubic-bezier(0.22,1,0.36,1)',
          transform: active
            ? 'translate(48px, 2px) scale(0.175)'
            : 'translate(calc(50vw - 80px), calc(var(--core-y, 42vh) - 80px)) scale(1)',
        }}
      >
        <CognitiveCore size={160} state={state} amplitude={amplitude} />
      </div>

      {/* Rest-state identifier — se desvanece cuando el core migra al header.
          Oculto también en alturas cortas para no chocar con el composer. */}
      <div
        className="pointer-events-none fixed inset-x-0 z-40 text-center [@media(max-height:720px)]:hidden"
        style={{
          top: 'calc(var(--core-y, 42vh) + 96px)',
          opacity: active ? 0 : 1,
          transform: active ? 'translateY(8px)' : 'translateY(0)',
          transition: 'opacity 420ms ease, transform 420ms ease',
        }}
      >
        <div className="font-mono text-[11px] tracking-[0.35em] text-ink-400">
          KIVA <span className="text-ink-600">//</span> COGNITIVE TWIN v6
        </div>
        <div className="mt-2 font-mono text-[10px] tracking-[0.2em] text-ink-600">
          CORE OPERATIONAL · HOCMA v6 · ISOLATION dual-tenant
        </div>
        <div className="mt-3 flex items-center justify-center gap-2 font-mono text-[10px] tracking-[0.28em] uppercase">
          <span
            className="size-1.5 rounded-full"
            style={{ backgroundColor: color, boxShadow: `0 0 7px ${color}` }}
          />
          <span style={{ color }}>
            {state === 'idle' ? 'A la espera de directivas' : STATE_UI[state].label}
          </span>
        </div>
      </div>
    </>
  )
}

/**
 * Proactive empty state — una consola vacía no es un vacío. KIVA abre el turno:
 * ofrece retomar el último capítulo, propone prompts del lente activo e invita
 * a dejarlo escuchar. Todo está a un click de hacer trabajo real.
 */
function EmptyState({
  operator,
  lensAccent,
  lensLabel,
  focus,
  lastSession,
  onOpenSession,
  onSeed,
  onListen,
  sys,
  mic,
}: {
  operator: string
  lensAccent: string
  lensLabel: string
  focus: string
  lastSession: { id: string; title: string; updateTime?: string; turns?: number } | null
  onOpenSession?: (conversationId: string) => void
  onSeed?: (text: string) => void
  onListen?: () => void
  sys: boolean
  mic: boolean
}) {
  const seeds = SEED_PROMPTS[focus as keyof typeof SEED_PROMPTS] ?? SEED_PROMPTS.auto
  const cta = sourceListenCta(sys, mic)
  const canListen = !cta.disabled

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--composer-height,8rem)+1rem)] z-20 flex justify-center px-6">
      <div
        className="animate-rise pointer-events-auto w-full max-w-xl"
        style={{ animationDelay: '120ms' }}
      >
        {/* opening line — KIVA speaks first */}
        <div className="mb-3 text-center font-mono text-[10px] tracking-[0.22em] text-ink-600">
          <span style={{ color: lensAccent }}>●</span>{' '}
          {focus === 'auto' ? 'ENFOQUE ADAPTATIVO' : `LENTE · ${lensLabel.toUpperCase()}`}{' '}
          <span className="text-ink-700">·</span> ¿POR DÓNDE EMPEZAMOS, {operator.toUpperCase()}?
        </div>

        {/* resume last chapter */}
        {lastSession && (
          <button
            onClick={() => onOpenSession?.(lastSession.id)}
            className="group mb-2 flex w-full items-center gap-3 rounded-xl border border-hairline bg-surface/60 px-3.5 py-2.5 text-left backdrop-blur-xl transition-all duration-200 hover:translate-y-[-1px] hover:border-hairline-strong hover:bg-surface/80"
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-hairline text-ink-500 transition-colors duration-200 group-hover:border-sky-core/40 group-hover:text-sky-core">
              <ResumeGlyph />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] text-ink-100">Retomar «{lastSession.title || 'sesión reciente'}»</span>
              <span className="mt-0.5 block font-mono text-[10px] tracking-[0.1em] text-ink-600">
                {formatConversationStamp(lastSession.updateTime)} · {typeof lastSession.turns === 'number' ? `${lastSession.turns} TURNOS` : 'CONVERSACIÓN'} · [HOCMA]
              </span>
            </span>
            <span className="shrink-0 text-ink-600 transition-all duration-200 group-hover:translate-x-0.5 group-hover:text-sky-core">
              <ArrowGlyph />
            </span>
          </button>
        )}

        {/* seed prompts for the active lens */}
        <div className="grid gap-2 sm:grid-cols-3">
          {seeds.map((s, i) => (
            <button
              key={s}
              onClick={() => onSeed?.(s)}
              className="group flex items-start gap-2 rounded-xl border border-hairline bg-surface/50 px-3 py-2.5 text-left backdrop-blur-xl transition-all duration-200 hover:translate-y-[-1px] hover:border-hairline-strong hover:bg-surface/80"
              style={{ animation: `rise-in 0.4s cubic-bezier(0.22,1,0.36,1) ${180 + i * 60}ms both` }}
            >
              <span className="mt-0.5 shrink-0 opacity-50 transition-opacity group-hover:opacity-100" style={{ color: lensAccent }}>
                <SparkGlyph />
              </span>
              <span className="text-[12.5px] leading-snug text-ink-300 transition-colors group-hover:text-ink-100">{s}</span>
            </button>
          ))}
        </div>

        {/* let KIVA listen */}
        {canListen && (
          <button
            onClick={onListen}
            className="group mx-auto mt-3 flex items-center gap-2 rounded-full border border-hairline px-3.5 py-1.5 font-mono text-[10px] tracking-[0.16em] text-ink-400 transition-all duration-200 hover:border-emerald-ok/40 hover:text-emerald-ok active:scale-95"
          >
            <span className="text-emerald-ok"><EarGlyph /></span>
            {cta.idle.toUpperCase()}
          </button>
        )}
      </div>
    </div>
  )
}

export default function ConversationFeed({
  messages,
  onSeedPrompt,
  onStartListening,
  thinking = false,
  listening = false,
  speaking = false,
  amplitude = 0,
  operatorLabel = 'owner',
  focusId = 'auto',
  effectiveModeId = 'general',
  copilotLive = false,
  sysAudio = true,
  micOn = true,
  lastConversation = null,
  onOpenConversation,
  endRef,
}: ConversationFeedProps) {
  const coreState = stateForFeed({ thinking, listening, speaking })
  const active = messages.length > 0
  const lensKey = (focusId !== 'auto' ? focusId : effectiveModeId) as keyof typeof LENS_META
  const lens = LENS_META[lensKey] ?? LENS_META.general
  const lensAccent = focusId === 'auto' ? FOCUS_AUTO.accent : lens.accent
  const lensListen = lens.listen
  // El panel de copiloto (LiveAssist) sube desde abajo y chocaría con el core
  // centrado: al materializarse, el core se ancla y el identificador se apaga.
  const coreDocked = active || copilotLive || (listening && lensListen === 'dictate')

  // Stagger solo para los turnos presentes en el primer pintado — la cascada al
  // cargar se lee como la sesión materializándose; los turnos en vivo entran ya.
  const [initialCount] = useState(messages.length)

  return (
    <div className="relative z-10 h-full overflow-y-auto">
      <FloatingCore active={coreDocked} state={coreState} amplitude={amplitude} />

      {!active && !listening ? (
        <EmptyState
          operator={operatorLabel}
          lensAccent={lensAccent}
          lensLabel={lens.label}
          focus={focusId}
          lastSession={lastConversation}
          onOpenSession={onOpenConversation}
          onSeed={onSeedPrompt}
          onListen={onStartListening}
          sys={sysAudio}
          mic={micOn}
        />
      ) : null}

      <div className="mx-auto min-h-full w-full max-w-3xl px-6 pb-[calc(var(--composer-height,8rem)+3rem)] pt-16">
        <div>
          {messages.map((message, index) => (
            <MessageStreamItem
              key={message.id}
              message={message}
              operatorLabel={operatorLabel}
              entranceDelay={index < initialCount ? `${Math.min(index, 6) * 40}ms` : '0ms'}
            />
          ))}
        </div>
        <div ref={endRef} />
      </div>
    </div>
  )
}
